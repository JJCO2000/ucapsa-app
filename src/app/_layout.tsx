import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { OfflinePreviewPanel } from '../../experiments/offline-powersync/OfflinePreviewPanel';

import { PreregistrationLinkPrompt } from '../components/domain/PreregistrationLinkPrompt';
import { AttendanceScanner } from '../components/attendance/AttendanceScanner';
import { LocalCustomerReadShell } from '../components/layout/LocalCustomerReadShell';
import { PublicStartupShell } from '../components/layout/PublicStartupShell';
import { WebAppShell } from '../components/layout/WebAppShell';
import { LoadingScreen } from '../components/ui/LoadingScreen';
import { devWarn } from '../lib/client-diagnostics';
import { useNotificationNavigation } from '../hooks/useNotificationNavigation';
import { SessionProvider, useSession } from '../hooks/useSession';
import { MemberAppearanceProvider } from '../hooks/useMemberAppearance';
import { subscribeAttendanceOutbox } from '../services/attendance-outbox.service';
import * as Network from 'expo-network';
import { createForegroundSyncScheduler } from '../services/foreground-sync.service';
import { subscribeToNetworkRecovery } from '../services/network-recovery.service';
import { flushPendingClientWrites, warmClientOfflineData } from '../services/client-offline-sync.service';

function RootNavigator() {
  const { loading, startupError, retryStartup, user, isStaff, isTrainer, isOfflineFallback, localReadOnly, usingCachedProfile, signOut } = useSession();
  const [scannerAccount, setScannerAccount] = useState<string | null>(null);
  useEffect(() => { if (scannerAccount && (scannerAccount !== user?.id || isStaff)) setScannerAccount(null); }, [scannerAccount, user?.id, isStaff]);
  const appStateRef = useRef(AppState.currentState);
  useNotificationNavigation(!loading && !startupError && !isOfflineFallback && Boolean(user) && !usingCachedProfile && !localReadOnly && (!isStaff || isTrainer));

  useEffect(() => {
    if (loading || startupError || isOfflineFallback || !user || isStaff || usingCachedProfile || localReadOnly) return;

    let lastPendingIds = '';
    appStateRef.current = AppState.currentState;
    const scheduler = createForegroundSyncScheduler({
      isActive: () => AppState.currentState === 'active',
      isConnected: async () => {
        const network = await Network.getNetworkStateAsync();
        return network.isConnected === true && network.isInternetReachable !== false;
      },
      flush: async refreshReads => {
        if (!refreshReads) return flushPendingClientWrites(user.id);
        const result = await warmClientOfflineData(user.id);
        const { attendanceWork, attendanceOutbox, practiceOutbox, valueExposureOutbox, ...reads } = result;
        return { attendanceWork, practiceOutbox, valueExposureOutbox, retryReads: !Object.values(reads).every(Boolean) };
      },
      reportClientDiagnostic: error => devWarn('Could not retry UCAPSA offline queues.', error),
    });
    const retryPending = () => void scheduler.request(true);
    const subscription = AppState.addEventListener('change', (nextState) => {
      const previousState = appStateRef.current;
      appStateRef.current = nextState;
      if (nextState !== 'active') scheduler.pause();
      if (nextState === 'active' && previousState !== 'active') void retryPending();
    });
    const unsubscribeNetwork = subscribeToNetworkRecovery(() => void retryPending());
    const unsubscribeOutbox = subscribeAttendanceOutbox(user.id, items => {
      const ids = items.filter(item => item.state === 'pending').map(item => item.id).sort().join(',');
      // Metadata updates from failed attempts are not new work.
      if (ids === lastPendingIds) return;
      lastPendingIds = ids;
      void scheduler.request(false);
    });
    void retryPending();
    return () => { scheduler.stop(); subscription.remove(); unsubscribeNetwork(); unsubscribeOutbox(); };
  }, [isOfflineFallback, isStaff, loading, startupError, user, usingCachedProfile, localReadOnly]);

  // During local customer-only access or unverified profile, never mount
  // private routes, preregistration, payments or privileged UI.
  if (Platform.OS !== 'web' && user && !isStaff && scannerAccount === user.id && (localReadOnly || (!loading && !startupError && !usingCachedProfile && !isOfflineFallback))) {
    return <AttendanceScanner key={user.id} screenFocused onBack={() => setScannerAccount(null)} onRetry={retryStartup} />;
  }
  if (Platform.OS !== 'web' && localReadOnly && user) {
    return <LocalCustomerReadShell key={user.id} userId={user.id} onRetry={retryStartup} onSignOut={signOut} onAttendance={() => setScannerAccount(user.id)} />;
  }
  if (Platform.OS !== 'web' && user && (usingCachedProfile || isOfflineFallback)) {
    return <PublicStartupShell startupError="Confirma tu cuenta para continuar." onRetry={retryStartup} onSignOut={() => void signOut().catch(error => devWarn('Could not sign out.', error))} />;
  }

  // Native public content opens immediately; keep the actual router gated until
  // the identity is resolved. Browser staff authentication keeps its existing gate.
  if (Platform.OS !== 'web' && (loading || startupError)) {
    return <PublicStartupShell startupError={startupError} onRetry={retryStartup} />;
  }

  if (loading) {
    return <LoadingScreen message="Preparando UCAPSA..." />;
  }

  if (startupError) {
    return <LoadingScreen message={startupError} onRetry={retryStartup} />;
  }

  return (
    <WebAppShell>
      <Stack screenOptions={{ headerShown: false }} />
      <PreregistrationLinkPrompt />
    </WebAppShell>
  );
}

export default function RootLayout() {
  return (
    <SessionProvider>
      <MemberAppearanceProvider>
        {Platform.OS === 'android' && process.env.EXPO_PUBLIC_UCAPSA_OFFLINE_TEST === 'true' && <OfflinePreviewPanel />}
        <RootNavigator />
        <StatusBar style="auto" />
      </MemberAppearanceProvider>
    </SessionProvider>
  );
}
