import LocalStorage, { storageKeys } from './offline/local-storage';
import { devWarn } from '../lib/client-diagnostics';
import { quickHelpSeenKey } from '../utils/quick-help.utils';

export async function hasSeenQuickHelp(userId: string): Promise<boolean> {
  try {
    return (await LocalStorage.getItem(quickHelpSeenKey(userId))) === '1';
  } catch (cause) {
    devWarn('quick-help: preference could not be read', cause);
    return true; // No mostrar recordatorios insistentes si no se puede verificar.
  }
}

export async function markQuickHelpSeen(userId: string): Promise<void> {
  try {
    await LocalStorage.setItem(quickHelpSeenKey(userId), '1');
  } catch (cause) {
    devWarn('quick-help: preference could not be saved', cause);
  }
}

import type { ClientHelpTab } from '../constants/clientHelp';

function tabHelpKey(userId: string, tab: ClientHelpTab) {
  return storageKeys.tabHelp(userId, tab);
}

// Las preferencias de lectura son locales y aisladas por cuenta.
export async function hasSeenTabHelp(userId: string, tab: ClientHelpTab): Promise<boolean> {
  try {
    return (await LocalStorage.getItem(tabHelpKey(userId, tab))) === '1';
  } catch (cause) {
    devWarn('tab-help: preference could not be read', cause);
    return true;
  }
}

export async function markTabHelpSeen(userId: string, tab: ClientHelpTab): Promise<void> {
  try {
    await LocalStorage.setItem(tabHelpKey(userId, tab), '1');
  } catch (cause) {
    devWarn('tab-help: preference could not be saved', cause);
  }
}

