import { FunctionsHttpError } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import type { TableRow } from '../types/database.helpers';

export type AccountDeletionRequest = TableRow<'account_deletion_requests'>;
export type AccountDeletionRequestEvent = TableRow<'account_deletion_request_events'>;
export type AccountDeletionStatus = 'pending' | 'in_review' | 'blocked' | 'rejected' | 'completed';

const OPEN_STATUSES: AccountDeletionStatus[] = ['pending', 'in_review', 'blocked'];

export function isAccountDeletionOpen(request: Pick<AccountDeletionRequest, 'status'> | null | undefined) {
  return Boolean(request && OPEN_STATUSES.includes(request.status as AccountDeletionStatus));
}

export function getAccountDeletionStatusLabel(status: string | null | undefined) {
  switch (status) {
    case 'pending':
      return 'Pendiente de revisión';
    case 'in_review':
      return 'En revisión';
    case 'blocked':
      return 'Datos bloqueados';
    case 'rejected':
      return 'No procedente';
    case 'completed':
      return 'Atendida';
    default:
      return 'Sin solicitud';
  }
}

export async function getMyAccountDeletionRequest(expectedUserId?: string): Promise<AccountDeletionRequest | null> {
  const auth = expectedUserId === undefined ? null : await supabase.auth.getSession();
  if (expectedUserId !== undefined && (auth?.error || auth?.data.session?.user.id !== expectedUserId || !auth.data.session.access_token)) throw Error('Account changed.');
  const token = auth?.data.session?.access_token;
  const { data: authData, error: authError } = await supabase.auth.getUser(token);
  if (authError) throw authError;
  const userId = authData.user?.id;
  if (expectedUserId !== undefined && userId !== expectedUserId) throw Error('Account changed.');
  if (!userId) return null;

  const query = supabase
    .from('account_deletion_requests')
    .select('*')
    .eq('user_id', userId)
    .order('requested_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  const { data, error } = await (token ? query.setHeader('Authorization', 'Bearer ' + token) : query);
  if (error) throw error;
  if (data && data.user_id !== userId) throw Error('Account changed.');
  return data;
}

export async function requestMyAccountDeletion(reason?: string): Promise<AccountDeletionRequest> {
  const { data, error } = await supabase.rpc('request_my_account_deletion', {
    p_reason: reason?.trim() || undefined,
  });
  if (error) throw error;
  if (!data) throw new Error('Supabase no devolvió la solicitud de eliminación.');
  return data;
}

export type AccountDeletionReceipt = { auditRecorded: boolean };

/**
 * Only a positive response from the server confirms Auth deletion. A 409
 * means the request is registered but the account still requires review.
 */
export async function deleteMyAccount(): Promise<AccountDeletionReceipt> {
  const { data, error } = await supabase.functions.invoke('delete-account', {
    body: {},
  });

  if (error) {
    if (error instanceof FunctionsHttpError) {
      // supabase-js uses a generic HTTP message for non-2xx responses.
      // The Edge handler supplies a safe, actionable message for 409.
      let responseBody: unknown;
      try {
        responseBody = await error.context.json();
      } catch {
        // An unparsable HTTP response cannot replace the transport diagnosis.
        throw error;
      }
      if (responseBody && typeof responseBody === 'object'
        && !Array.isArray(responseBody)
        && typeof (responseBody as { error?: unknown }).error === 'string') {
        throw new Error((responseBody as { error: string }).error);
      }
    }
    throw error;
  }

  if (!data?.deleted) {
    throw new Error(typeof data?.error === 'string'
      ? data.error : 'No se pudo completar la eliminación de la cuenta.');
  }

  // Old deployed versions only send { deleted: true }.
  return { auditRecorded: data.auditRecorded !== false };
}

export async function getOpenAccountDeletionRequests(): Promise<AccountDeletionRequest[]> {
  const { data, error } = await supabase
    .from('account_deletion_requests')
    .select('*')
    .in('status', OPEN_STATUSES)
    .order('requested_at', { ascending: true });

  if (error) throw error;
  return data ?? [];
}

export async function updateAccountDeletionRequest(input: {
  requestId: string;
  status: 'in_review' | 'blocked' | 'rejected';
  resolutionNote?: string | null;
  retentionUntil?: string | null;
}): Promise<AccountDeletionRequest> {
  const { data, error } = await supabase.rpc('admin_update_account_deletion_request', {
    p_request_id: input.requestId,
    p_status: input.status,
    p_resolution_note: input.resolutionNote?.trim() || undefined,
    p_retention_until: input.retentionUntil || undefined,
  });

  if (error) throw error;
  if (!data) throw new Error('Supabase no devolvió la solicitud actualizada.');
  return data;
}
export async function completeAccountDeletionRequest(input: {
  requestId: string;
  resolutionNote: string;
  notificationMethod: string;
  notificationReference: string;
}): Promise<AccountDeletionRequest> {
  const { data, error } = await supabase.rpc('admin_complete_account_deletion_request', {
    p_request_id: input.requestId,
    p_resolution_note: input.resolutionNote.trim(),
    p_notification_method: input.notificationMethod.trim(),
    p_notification_reference: input.notificationReference.trim(),
  });

  if (error) throw error;
  if (!data) throw new Error('Supabase no devolvió la solicitud cerrada.');
  return data;
}

export async function getAccountDeletionRequestEvents(requestId: string): Promise<AccountDeletionRequestEvent[]> {
  const { data, error } = await supabase
    .from('account_deletion_request_events')
    .select('*')
    .eq('request_id', requestId)
    .order('created_at', { ascending: true });

  if (error) throw error;
  return data ?? [];
}
