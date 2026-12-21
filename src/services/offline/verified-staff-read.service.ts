import { supabase } from '../../lib/supabase';
import { getCurrentSession } from '../auth.service';
import type { AppRole } from '../../types/app.types';
import { staffResourceRoles, type StaffResource } from './local-storage-keys';
import { readCompleteSnapshot } from '../../utils/complete-snapshot.utils';

/** Pin every remote page to the verified actor, including during account changes. */
export async function verifiedStaffRead<T>(scope: string, role: AppRole, resource: StaffResource, load: (token: string) => Promise<T>): Promise<T> {
  const denied = () => Object.assign(new Error('Staff account or role changed.'), { status: 403 });
  const initial = await getCurrentSession();
  if (initial.error) throw initial.error;
  const token = initial.data.session?.access_token;
  if (!scope || initial.data.session?.user.id !== scope || !token || !staffResourceRoles[resource].includes(role)) throw denied();
  async function verify() {
    const current = await getCurrentSession();
    if (current.error) throw current.error;
    if (current.data.session?.user.id !== scope) throw denied();
    const result = await supabase.from('profiles').select('user_id,role').eq('user_id', scope).setHeader('Authorization', 'Bearer ' + token).maybeSingle();
    if (result.error) throw result.error;
    if (result.data?.user_id !== scope || result.data.role !== role) throw denied();
  }
  await verify();
  const data = await load(token);
  await verify();
  return data;
}

type Page<T> = { data: T[] | null; error: unknown; count: number | null };
/** RPC result sets may not have an `id` column. Use their real stable key. */
export async function completeStaffRows<T>(fetchPage: (from: number, to: number) => PromiseLike<Page<T>>, key: (row: T) => string): Promise<T[]> {
  const rows = await readCompleteSnapshot(async (from, to) => {
    const result = await fetchPage(from, to);
    return { ...result, data: result.data?.map(row => ({ id: key(row), row })) ?? null };
  });
  return rows.map(item => item.row);
}
