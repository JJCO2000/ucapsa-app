import { useEffect } from 'react';
import { runPreviewProtectedStorageProbe } from './protected-storage-device-probe';

// One lifecycle hook. Native execution is itself package-gated and idempotent
// per process. The existing diagnostic may also mount it as a visible checkpoint.
export function usePreviewProtectedStorageProbe() {
  useEffect(() => { void runPreviewProtectedStorageProbe(); }, []);
}

// Preserve the existing entry point without a visual panel or alternate UI.
export function OfflinePreviewPanel() {
  usePreviewProtectedStorageProbe();
  return null;
}
