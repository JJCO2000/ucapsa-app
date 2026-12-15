import { storageKeys } from '../services/offline/local-storage-keys';

/** Marcador por cuenta; no almacena datos personales ni registros de cursos. */
export function quickHelpSeenKey(userId: string) {
  return storageKeys.quickHelp(userId);
}

