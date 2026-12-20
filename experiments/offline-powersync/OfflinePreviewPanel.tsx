import { useEffect } from 'react';
import { runPreviewProtectedStorageProbe } from './protected-storage-device-probe';

// Preserve the existing test entry point, with no visual panel or alternate UI.
export function OfflinePreviewPanel() {
  useEffect(() => { void runPreviewProtectedStorageProbe(); }, []);
  return null;
}
