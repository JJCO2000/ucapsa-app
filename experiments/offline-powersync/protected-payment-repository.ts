import type { MyPaymentOverview, Payment, PaymentObligationWithBalance } from '../../src/types/app.types';
import { storageKeys } from '../../src/services/offline/local-storage-keys';
import { createKeyedMutationSerializer } from '../../src/utils/keyed-async.utils';
import type { createProtectedStorageRouter } from './protected-storage-router';

// Fields consumed by the existing history, charge and detail views. Never
// store bank settings, admin IDs, void reasons or unrelated server fields.
type PaymentView = Pick<Payment, 'id'|'user_id'|'amount'|'concept'|'status'|'payment_method'|'paid_at'|'period_label'|'notes'>;
type ChargeView = Pick<PaymentObligationWithBalance, 'id'|'user_id'|'concept'|'period_start'|'period_end'|'due_date'|'amount'|'currency'|'paid_amount'|'remaining_amount'|'display_status'|'notes'>;
export type ProtectedPaymentOverview = Omit<MyPaymentOverview,'obligations'|'payments'> & { payments: PaymentView[]; obligations: ChargeView[] };
type Snapshot = { version: 1; scope: string; saved_at: string; data: ProtectedPaymentOverview };
type Router = Pick<ReturnType<typeof createProtectedStorageRouter>,'acquireProtectedAccount'>;
const text = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;
const nullable = (v: unknown): v is string|null => v === null || typeof v === 'string';
const amount = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const close = (a: number,b: number) => Math.abs(a-b) < 0.011;

export function projectProtectedPaymentOverview(scope: string, input: ProtectedPaymentOverview): ProtectedPaymentOverview {
  if (!input || !Array.isArray(input.payments) || !Array.isArray(input.obligations)) throw Error('Invalid payment overview.');
  const paymentIds = new Set<string>(), chargeIds = new Set<string>();
  const payments = input.payments.map(row => {
    if (!row || row.user_id !== scope || !text(row.id) || paymentIds.has(row.id) || !text(row.concept) ||
      row.status !== 'paid' || !amount(row.amount) || !nullable(row.payment_method) || !nullable(row.paid_at) ||
      !nullable(row.period_label ?? null) || !nullable(row.notes ?? null)) throw Error('Invalid protected payment.');
    paymentIds.add(row.id);
    const { id,user_id,amount: value,concept,status,payment_method,paid_at,period_label,notes } = row;
    return { id,user_id,amount:value,concept,status,payment_method,paid_at,period_label:period_label ?? null,notes:notes ?? null };
  });
  const obligations = input.obligations.map(row => {
    if (!row || row.user_id !== scope || !text(row.id) || chargeIds.has(row.id) || !text(row.concept) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(row.due_date) || !text(row.currency) ||
      !amount(row.amount) || !amount(row.paid_amount) || !amount(row.remaining_amount) || row.remaining_amount <= 0.005 ||
      !close(row.remaining_amount,Math.max(0,row.amount-row.paid_amount)) ||
      !['pending','partial','overdue','future'].includes(row.display_status) ||
      !nullable(row.period_start) || !nullable(row.period_end) || !nullable(row.notes)) throw Error('Invalid protected charge.');
    chargeIds.add(row.id);
    const { id,user_id,concept,period_start,period_end,due_date,amount: value,currency,paid_amount,remaining_amount,display_status,notes } = row;
    return { id,user_id,concept,period_start,period_end,due_date,amount:value,currency,paid_amount,remaining_amount,display_status,notes };
  });
  const total=obligations.reduce((sum,row)=>sum+row.remaining_amount,0);
  const future=obligations.filter(row=>row.display_status==='future').reduce((sum,row)=>sum+row.remaining_amount,0);
  const attention=obligations.filter(row=>row.display_status!=='future').reduce((sum,row)=>sum+row.remaining_amount,0);
  const overdue=obligations.filter(row=>row.display_status==='overdue').length;
  if (!amount(input.outstanding_total) || !amount(input.attention_total) || !amount(input.future_total) ||
      !close(input.outstanding_total,total) || !close(input.attention_total,attention) || !close(input.future_total,future) ||
      input.overdue_count !== overdue || typeof input.legacy_membership_pending !== 'boolean' ||
      (input.legacy_membership_pending && obligations.length!==0)) throw Error('Inconsistent payment totals.');
  return { payments,obligations,outstanding_total:total,attention_total:attention,future_total:future,overdue_count:overdue,legacy_membership_pending:input.legacy_membership_pending };
}

/** Candidate only: requires a protected account lease. No ordinary cache
 * adapter or fallback. One durable version feeds all four read-only screens.
 * Transfer stays online and must freshly verify banking details and balance.
 */
export function createProtectedPaymentRepository(
  router: Router,
  fetchOverview: (scope: string) => Promise<MyPaymentOverview>,
  requireRemoteAccount: (scope: string) => Promise<void>,
) {
  const serialize = createKeyedMutationSerializer();
  return {
    async read(scope: string): Promise<Snapshot|null> {
      const lease = router.acquireProtectedAccount(scope);
      const raw = await lease.getItem(storageKeys.protectedPaymentOverview(scope));
      lease.assertCurrent();
      if (raw === null) return null;
      const snapshot = JSON.parse(raw) as Snapshot;
      if (snapshot?.version !== 1 || snapshot.scope !== scope || !text(snapshot.saved_at) ||
        !Number.isFinite(Date.parse(snapshot.saved_at))) throw Error('Invalid protected payment envelope.');
      return { version:1,scope,saved_at:snapshot.saved_at,data:projectProtectedPaymentOverview(scope,snapshot.data) };
    },
    async refresh(scope: string): Promise<Snapshot> {
      const lease = router.acquireProtectedAccount(scope);
      return serialize(scope, async () => {
        lease.assertCurrent();
        await requireRemoteAccount(scope);
        lease.assertCurrent();
        const data = projectProtectedPaymentOverview(scope,await fetchOverview(scope));
        await requireRemoteAccount(scope);
        lease.assertCurrent();
        const snapshot: Snapshot = {version:1,scope,saved_at:new Date().toISOString(),data};
        await lease.setItem(storageKeys.protectedPaymentOverview(scope),JSON.stringify(snapshot));
        lease.assertCurrent();
        return snapshot;
      });
    },
  };
}
