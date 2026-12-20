import { protectedStorageRouter } from './local-storage';
import { createNativeProtectedStorageSession } from '../../../experiments/offline-powersync/protected-storage-session.native';

// Do not instantiate a second router, use a different storage backend, or
// switch adapters after any repository has started to read or write.
export const protectedSessionRuntime = protectedStorageRouter
  ? createNativeProtectedStorageSession(protectedStorageRouter)
  : null;
