import * as Network from 'expo-network';
import { devWarn } from '../lib/client-diagnostics';

// OS connectivity events, not HTTP probes. A connected network is a hint,
// not proof that Supabase is reachable or that the session is authorized.
export function subscribeToNetworkRecovery(onRecovery: () => void): () => void {
  let active = true;
  let observed = false;
  let previous: boolean | undefined;
  function observe(state: Network.NetworkState) {
    if (!active) return;
    const online = state.isConnected === false || state.isInternetReachable === false
      ? false
      : state.isConnected === true ? true : undefined;
    if (online === undefined) return;
    const recovered = previous === false && online;
    previous = online;
    if (recovered) onRecovery();
  }
  const subscription = Network.addNetworkStateListener(state => {
    observed = true;
    observe(state);
  });
  // Do not turn a late initial snapshot into a false disconnect/reconnect.
  void Network.getNetworkStateAsync().then(state => {
    if (!observed) observe(state);
  }).catch(error => devWarn('Could not read initial network state.', error));
  return () => {
    active = false;
    subscription.remove();
  };
}
