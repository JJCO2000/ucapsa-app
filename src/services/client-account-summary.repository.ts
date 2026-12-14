// Local projections of existing account resources. No auth, networking or
// credentials here: only the verified restricted shell may consume them.
import {
  clientReadKeys, getClientCacheGeneration, readClientResource, subscribeClientResourceSnapshot,
  type CachedResource, type MembershipOfflineSummary, type PaymentOfflineSummary,
} from './client-read-cache.service';

const membershipStatuses = ['none','pending','active','expired','rejected','cancelled'];
const paymentStatuses = ['none','pending','paid','not_required','overdue'];
const nullableText = (value: unknown) => value === null || typeof value === 'string';
const amount = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0;

function validMembership(data: MembershipOfflineSummary): boolean {
  return Boolean(data && (data.status === null || membershipStatuses.includes(data.status))
    && (data.current_payment_status === null || (typeof data.current_payment_status === 'string' && paymentStatuses.includes(data.current_payment_status)))
    && nullableText(data.member_number) && nullableText(data.start_date) && nullableText(data.end_date)
    && nullableText(data.last_payment_at) && nullableText(data.updated_at));
}

function validPayment(data: PaymentOfflineSummary): boolean {
  return Boolean(data && amount(data.outstanding_total) && amount(data.attention_total)
    && amount(data.future_total) && Number.isSafeInteger(data.overdue_count) && data.overdue_count >= 0
    && typeof data.legacy_membership_pending === 'boolean');
}

function localResource<T>(resource: string, valid: (data: T) => boolean) {
  function accepted(userId: string, snapshot: CachedResource<T> | null, generation: number) {
    return snapshot && snapshot.scope === userId && snapshot.resource === resource
      && Number.isFinite(Date.parse(snapshot.saved_at))
      && getClientCacheGeneration(userId) === generation && valid(snapshot.data) ? snapshot : null;
  }
  return {
    async read(userId: string) {
      const generation = getClientCacheGeneration(userId);
      return accepted(userId, await readClientResource<T>(userId, resource), generation);
    },
    subscribe(userId: string, listener: (snapshot: CachedResource<T>) => void) {
      const generation = getClientCacheGeneration(userId);
      return subscribeClientResourceSnapshot<T>(userId, resource, value => {
        const snapshot = accepted(userId, value, generation);
        if (snapshot) listener(snapshot);
      });
    },
  };
}
const membership = localResource(clientReadKeys.membership, validMembership);
const payments = localResource(clientReadKeys.paymentSummary, validPayment);
export const readClientMembershipSummary = membership.read;
export const subscribeClientMembershipSummary = membership.subscribe;
export const readClientPaymentSummary = payments.read;
export const subscribeClientPaymentSummary = payments.subscribe;
