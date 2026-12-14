// A foreground-only adaptation of WorkManager's unique one-shot retry.
// Durable intent is owned by each outbox, never by this timer.
export function createForegroundSyncScheduler(options: {
  isActive: () => boolean;
  isConnected: () => Promise<boolean>;
  flush: (refreshReads: boolean) => Promise<{ attendanceWork: 'success' | 'retry' | 'awaiting_account'; practiceOutbox: boolean; valueExposureOutbox: boolean; retryReads?: boolean }>;
  reportClientDiagnostic: (error: unknown) => void;
}) {
  let stopped = false;
  let running = false;
  let rerun = false;
  let rerunReads = false;
  let failures = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let scheduledReads = false;
  const cancelRetry = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    scheduledReads = false;
  };

  async function request(refreshReads: boolean, external = true) {
    if (stopped || !options.isActive()) return;
    if (external) { refreshReads ||= scheduledReads; cancelRetry(); failures = 0; }
    if (running) { rerun = true; rerunReads ||= refreshReads; return; }
    running = true;
    try {
      if (!await options.isConnected() || stopped || !options.isActive()) return;
      const result = await options.flush(refreshReads);
      if (result.attendanceWork !== 'awaiting_account' &&
          (result.attendanceWork === 'retry' || !result.practiceOutbox || !result.valueExposureOutbox || result.retryReads) && !stopped && options.isActive() && failures < 3) {
        const delay = 30_000 * 2 ** failures++;
        scheduledReads = Boolean(result.retryReads);
        timer = setTimeout(() => { timer = undefined; scheduledReads = false; void request(Boolean(result.retryReads), false); }, delay);
      }
    } catch (error) {
      options.reportClientDiagnostic(error);
    } finally {
      running = false;
      if (rerun) { const reads = rerunReads; rerun = false; rerunReads = false; void request(reads); }
    }
  }

  return {
    request: (refreshReads = true) => request(refreshReads),
    pause: cancelRetry,
    stop: () => { stopped = true; cancelRetry(); },
  };
}
