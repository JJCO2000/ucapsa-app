// Process-local diagnostic only. Never persist a PASS here: the native probe
// must execute in each process, using its separate durable completion marker.
const failureCodes = [
  'PROBE_LEDGER_LOST','PROBE_RECEIPT_MISSING','PROBE_PENDING_RESURRECTED',
  'PROBE_LEGACY_REIMPORTED','PROBE_PENDING_INVALID','PROBE_LEDGER_INVALID',
  'PROBE_RANDOM_INVALID','PROBE_WRONG_KEY_ACCEPTED','PROBE_WRONG_KEY_UNCONFIRMED','PROBE_REOPEN_LOST_RECEIPT',
  'PROBE_REOPEN_RESURRECTED','PROBE_STALE_LEASE_ACCEPTED','PROBE_FOREIGN_SCOPE_ACCEPTED',
  'PROBE_LEGACY_WRITE','RANDOM_UNAVAILABLE','CIPHER_UNAVAILABLE','NATIVE_OR_STORAGE_FAILURE',
] as const;
type FailureCode = typeof failureCodes[number];
export type ProbeStatus = 'NOT_STARTED' | 'RUNNING' | 'PASS_FIRST_RUN' | 'PASS_PROCESS_REOPEN' | `FAIL ${FailureCode}`;
let status: ProbeStatus = 'NOT_STARTED';
const listeners = new Set<() => void>();

export const readProbeStatus = () => status;
export function subscribeProbeStatus(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function publishProbeStatus(next: ProbeStatus) {
  if (status === next) return;
  status = next;
  for (const listener of listeners) listener();
}
export function safeProbeFailure(error: unknown): `FAIL ${FailureCode}` {
  const message = error instanceof Error ? error.message : '';
  const recognized = failureCodes.find(code => message === code);
  const code = recognized ?? (message === 'Native secure random unavailable.' ? 'RANDOM_UNAVAILABLE'
    : message === 'Native SQLCipher required.' ? 'CIPHER_UNAVAILABLE' : 'NATIVE_OR_STORAGE_FAILURE');
  return `FAIL ${code}`;
}

