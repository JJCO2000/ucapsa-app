import { AppState } from 'react-native';
import { devWarn } from '../lib/client-diagnostics';
import { subscribeToNetworkRecovery } from './network-recovery.service';

// Shared focus-scoped reader trigger. Connectivity is a hint only; the
// existing repository validates and commits the remote result before display.
// No polling, no background work and no duplicate data source.
export function subscribeToForegroundReadRecovery(refresh: () => Promise<void>): () => void {
  let active = true;
  let previous = AppState.currentState;
  const request = () => {
    if (!active || AppState.currentState !== 'active') return;
    void refresh().catch(error => devWarn('Could not refresh focused local reader.', error));
  };
  const lifecycle = AppState.addEventListener('change', state => {
    const resumed = previous !== 'active' && state === 'active';
    previous = state;
    if (resumed) request();
  });
  const unsubscribeNetwork = subscribeToNetworkRecovery(request);
  return () => {
    active = false;
    lifecycle.remove();
    unsubscribeNetwork();
  };
}
