import type { createProtectedStorageSession } from '../../../experiments/offline-powersync/protected-storage-session.core';

// The native variant consumes the router selected by the shared adapter.
export const protectedSessionRuntime: ReturnType<typeof createProtectedStorageSession> | null = null;
