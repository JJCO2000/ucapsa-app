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
import { readAttendanceOutboxStrict } from '../services/attendance-outbox.service';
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
    if (loading || startupError || isOfflineFallback || !user || isStaff || usingCachedProfile || localReadOnly || warmedUserRef.current === user.id) return;
    warmedUserRef.current = user.id;

    void warmClientOfflineData(user.id).catch((error) => {
      devWarn('Could not warm UCAPSA offline data.', error);
    });
  }, [isOfflineFallback, isStaff, loading, startupError, user, usingCachedProfile, localReadOnly]);

  useEffect(() => {
    if (loading || startupError || isOfflineFallback || !user || isStaff || usingCachedProfile || localReadOnly) return;

    const subscription = AppState.addEventListener('change', (nextState) => {
      const previousState = appStateRef.current;
      appStateRef.current = nextState;
      if (nextState !== 'active' || previousState === 'active') return;

      void Promise.allSettled([
        flushPendingAttendanceOperations(user.id).then(async result => { if (result.synced > 0) await refreshAttendanceReads(user.id); }),
        flushPendingPracticeSessions(user.id),
        flushPendingValueExposures(user.id),
      ]).then((results) => {
        if (results.some((result) => result.status === 'rejected')) {
          devWarn('Could not retry one or more UCAPSA offline queues.');
        }
      });
    });

    let active = true;
    let running = false;
    const timer = setInterval(() => {
      if (!active || running || AppState.currentState !== 'active') return;
      running = true;
      void readAttendanceOutboxStrict(user.id).then(async items => {
        if (!active || !items.some(item => item.state === 'pending')) return;
        const result = await flushPendingAttendanceOperations(user.id);
        if (active && result.synced > 0) await refreshAttendanceReads(user.id);
      }).catch(error => devWarn('Could not retry pending attendance.', error)).finally(() => { running = false; });
    }, 60_000);
    return () => { active = false; subscription.remove(); clearInterval(timer); };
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
