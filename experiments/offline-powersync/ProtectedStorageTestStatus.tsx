import { useSyncExternalStore } from 'react';
import { Text } from 'react-native';
import { isPreviewProtectedStorageProbeEnabled } from './protected-storage-device-probe';
import { readProbeStatus, subscribeProbeStatus } from './protected-storage-probe-status';
import { usePreviewProtectedStorageProbe } from './OfflinePreviewProbe';

// Same Profile route in all connection states. Never render in production,
// web, iOS or an ordinary Android package. No alternate navigation.
export function ProtectedStorageTestStatus({ color }: { color: string }) {
  if (!isPreviewProtectedStorageProbeEnabled()) return null;
  return <StatusText color={color} />;
}
function StatusText({ color }: { color: string }) {
  usePreviewProtectedStorageProbe();
  const status = useSyncExternalStore(subscribeProbeStatus, readProbeStatus, readProbeStatus);
  return <Text selectable accessibilityLiveRegion="polite" testID="ucapsa-sqlcipher-probe-status"
    style={{ color, fontSize: 12, marginTop: 12 }}>UCAPSA TEST · SQLCipher v2{'\n'}{status}</Text>;
}

