import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';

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
import { flushPendingAttendanceOperations } from '../services/attendance-sync.service';
import { subscribeToNetworkRecovery } from '../services/network-recovery.service';
import { refreshAttendanceReads, warmClientOfflineData } from '../services/client-offline-sync.service';
import { flushPendingPracticeSessions } from '../services/practice.service';
import { flushPendingValueExposures } from '../services/value-exposure-outbox.service';

function RootNavigator() {
  const { loading, startupError, retryStartup, user, isStaff, isTrainer, isOfflineFallback, localReadOnly, usingCachedProfile, signOut } = useSession();
  const [scannerAccount, setScannerAccount] = useState<string | null>(null);
  useEffect(() => { if (scannerAccount && (scannerAccount !== user?.id || isStaff)) setScannerAccount(null); }, [scannerAccount, user?.id, isStaff]);
  const warmedUserRef = useRef<string | null>(null);
  const appStateRef = useRef(AppState.currentState);
  useNotificationNavigation(!loading && !startupError && !isOfflineFallback && Boolean(user) && !usingCachedProfile && !localReadOnly && (!isStaff || isTrainer));

  useEffect(() => {
    if (loading || startupError || isOfflineFallback || !user || isStaff || usingCachedProfile || localReadOnly) {
      warmedUserRef.current = null;
      return;
    }
    if (warmedUserRef.current === user.id) return;
    warmedUserRef.current = user.id;

    void warmClientOfflineData(user.id).catch((error) => {
      devWarn('Could not warm UCAPSA offline data.', error);
    });
  }, [isOfflineFallback, isStaff, loading, startupError, user, usingCachedProfile, localReadOnly]);

  useEffect(() => {
    if (loading || startupError || isOfflineFallback || !user || isStaff || usingCachedProfile || localReadOnly) return;

    let active = true;
    let running = false;
    let rerun = false;
    appStateRef.current = AppState.currentState;
    const retryPending = () => {
      if (!active || AppState.currentState !== 'active') return;
      if (running) { rerun = true; return; }
      running = true;
      void Promise.allSettled([
        flushPendingAttendanceOperations(user.id).then(async result => { if (active && result.synced > 0) await refreshAttendanceReads(user.id); }),
        flushPendingPracticeSessions(user.id),
        flushPendingValueExposures(user.id),
      ]).then((results) => {
        if (results.some((result) => result.status === 'rejected')) {
          devWarn('Could not retry one or more UCAPSA offline queues.');
        }
      }).finally(() => {
        running = false;
        if (rerun) { rerun = false; retryPending(); }
      });
    };
    const subscription = AppState.addEventListener('change', (nextState) => {
      const previousState = appStateRef.current;
      appStateRef.current = nextState;
      if (nextState === 'active' && previousState !== 'active') retryPending();
    });
    const unsubscribeNetwork = subscribeToNetworkRecovery(retryPending);
    return () => { active = false; subscription.remove(); unsubscribeNetwork(); };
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
        <RootNavigator />
        <StatusBar style="auto" />
      </MemberAppearanceProvider>
    </SessionProvider>
  );
}
