import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef } from 'react';
import { AppState, Platform } from 'react-native';
import { OfflinePreviewPanel } from '../../experiments/offline-powersync/OfflinePreviewPanel';

import { PreregistrationLinkPrompt } from '../components/domain/PreregistrationLinkPrompt';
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
  const { loading, localIdentityReady, startupError, retryStartup, user, role, protectedStorageRequired, isStaff, isTrainer, isOfflineFallback, localReadOnly, staffSessionContinuity, usingCachedProfile, signOut } = useSession();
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

  // A verified, account-bound local customer grant may render the same router.
  // This is presentation continuity, not remote authorization. Session recovery
  // and server-side authorization still control synchronization and privileged
  // operations. Unknown identities and unverified staff fail closed as before.
  const hasLocalCustomerAccess = Platform.OS !== 'web' && Boolean(user) && !isStaff && localReadOnly && !startupError;
  // SessionProvider authorizes staff continuity either from a live proof or
  // from a matching V3 grant and open protected database when the certified
  // runtime is selected. Both use this original Stack, not a second UI.
  // A local grant does not authorize remote operations.
  const hasStaffSessionContinuity = Platform.OS !== 'web' && Boolean(user) && isStaff && staffSessionContinuity && !startupError;
  if (!hasLocalCustomerAccess && !hasStaffSessionContinuity) {
    // Do not flash the public shell while the protected local identity is being
    // read from disk. This wait is local only, not a server/session refresh.
    if (Platform.OS !== 'web' && !localIdentityReady) return <LoadingScreen message="Preparando UCAPSA..." />;
    // Auth can exist before protected provisioning completes. With the new
    // adapter selected, a cached Auth user alone cannot access customer tabs
    // or deep links while the account database/role is still locked.
    if (protectedStorageRequired && user && !role && loading) return <LoadingScreen message="Preparando UCAPSA..." />;
    if (protectedStorageRequired && user && !role) {
      return <PublicStartupShell startupError="Confirma tu cuenta para continuar." onRetry={retryStartup} onSignOut={() => void signOut().catch(error => devWarn('Could not sign out.', error))} />;
    }
    if (Platform.OS !== 'web' && user && (usingCachedProfile || isOfflineFallback)) {
      return <PublicStartupShell startupError="Confirma tu cuenta para continuar." onRetry={retryStartup} onSignOut={() => void signOut().catch(error => devWarn('Could not sign out.', error))} />;
    }
    if (Platform.OS !== 'web' && user && (loading || startupError)) {
      return <PublicStartupShell startupError={startupError} onRetry={retryStartup} />;
    }
    if (Platform.OS === 'web' && loading) return <LoadingScreen message="Preparando UCAPSA..." />;
    if (Platform.OS === 'web' && startupError) return <LoadingScreen message={startupError} onRetry={retryStartup} />;
  }

  // After the disk-only identity check, an anonymous native visitor can use
  // the original public routes even while Auth is pending or unreachable.
  // Hidden tab links alone are not an access gate: deep links to account and
  // staff routes must also be excluded until an identity is allowed above.
  return (
    <WebAppShell>
      <Stack screenOptions={{ headerShown: false }}>
        {/* Keep the public entry first, including when auth changes the available screens. */}
        <Stack.Screen name="index" />
        <Stack.Protected guard={Platform.OS === 'web' || Boolean(user)}>
          <Stack.Screen name="account-settings" />
          <Stack.Screen name="achievements" />
          <Stack.Screen name="attendance" />
          <Stack.Screen name="client" />
          <Stack.Screen name="admin" />
          <Stack.Screen name="request-membership" />
          <Stack.Screen name="verify-phone" />
          <Stack.Screen name="staff/dog-notes" />
          <Stack.Screen name="staff/exam-attempt" />
          <Stack.Screen name="staff/exam-report" />
          <Stack.Screen name="staff/preregister-dog" />
          <Stack.Screen name="staff/training-report" />
        </Stack.Protected>
      </Stack>
      {Boolean(user) && !hasLocalCustomerAccess && !usingCachedProfile && !isOfflineFallback ? <PreregistrationLinkPrompt /> : null}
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
