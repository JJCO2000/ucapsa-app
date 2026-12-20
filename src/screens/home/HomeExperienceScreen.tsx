import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { Redirect, router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Image, Pressable, RefreshControl, Text, View } from 'react-native';

import { UcapsaAmbientBackground } from '../../components/layout/UcapsaAmbientBackground';
import { KeyboardAwareScreen } from '../../components/ui/KeyboardAwareScreen';
import { ContextualHelpTip } from '../../components/ui/ContextualHelpTip';
import { UcapsaDetailModal } from '../../components/ui/UcapsaDetailModal';
import { ucapsaBrand } from '../../constants/brand';
import { resolveUcapsaFormat } from '../../constants/ucapsaFormats';
import { useSession } from '../../hooks/useSession';
import { useMemberAppearance } from '../../hooks/useMemberAppearance';
import { getClientCacheGeneration } from '../../services/client-read-cache.service';
import { devWarn } from '../../lib/client-diagnostics';
import { readClientDogs, subscribeClientDogs, syncClientDogRows } from '../../services/client-dogs.repository';
import { readClientAnnouncements, subscribeClientAnnouncements, syncClientAnnouncements } from '../../services/client-announcements.repository';
import { OfflineDataNotice } from '../../components/ui/OfflineDataNotice';
import { isOfflineDataStale } from '../../utils/offline-freshness';
import { readPublicAnnouncements, refreshPublicAnnouncements } from '../../services/offline/public-announcement-repository';
import { subscribeToForegroundReadRecovery } from '../../services/foreground-read-recovery.service';
import { useClientClassRsvp } from '../../hooks/useClientClassRsvp';
import { tomorrowDateKey, type ClassRsvpResponse } from '../../services/class-rsvp.service';
import { readCustomerValueSnapshotCache, writeCustomerValueSnapshotCache } from '../../services/customer-value-cache.service';
import { mergeCustomerValueSnapshotWithCache } from '../../services/customer-value-merge.service';
import {
  getCustomerValuePrimaryNextAction,
  getMyCustomerValueSnapshot,
  type CustomerValuePrimaryNextAction,
  type CustomerValueSnapshot,
} from '../../services/customer-value.service';
import {
  getPracticeGoalProgress,
  getPracticeTargetDays,
  DEFAULT_PRACTICE_TARGET_DAYS,
  type PracticeTargetDay,
} from '../../services/practice-goal-preference.service';
import { getCachedMyPracticeActivity, getMyPracticeActivity, type PracticeActivitySnapshot } from '../../services/practice.service';
import type { Announcement } from '../../types/app.types';
import { DEFAULT_READ_TIMEOUT_MS, withOperationTimeout } from '../../utils/async.utils';
import { ActivityCard, ClassRsvpPrompt, ContextNotice, ContextStrip, NextActionCard, ProgramCard } from './HomeCards';
import {
  firstName,
  formatDate,
  isImportantNotice,
  newestRecentAchievement,
  openGuestWhatsApp,
} from './homePresentation';
import { styles } from './homeStyles';

const mark = require('../../../assets/images/brand/ucapsa-mark.png');

type SnapshotState = 'idle' | 'hydrated' | 'fresh' | 'cached' | 'partial' | 'error';

export default function HomeExperienceScreen() {
  const { user, profile, role, isAdmin, isTrainer, isStaff, preregistrationSyncVersion, localReadOnly, isOfflineFallback, usingCachedProfile } = useSession();
  const { memberTheme } = useMemberAppearance();
  const [storedSnapshot, setSnapshot] = useState<CustomerValueSnapshot | null>(null);
  const [storedSnapshotState, setSnapshotState] = useState<SnapshotState>('idle');
  const [storedPractice, setPractice] = useState<PracticeActivitySnapshot | null>(null);
  const [storedTargetDays, setTargetDays] = useState<PracticeTargetDay[]>(DEFAULT_PRACTICE_TARGET_DAYS);
  const [announcementSnapshot, setAnnouncementSnapshot] = useState<{ scope:string; rows:Announcement[]; savedAt:string } | null>(null);
  const announcements = announcementSnapshot?.scope === (user?.id ?? 'public') && !isStaff ? announcementSnapshot.rows : [];
  const announcementSavedAt = announcementSnapshot?.scope === (user?.id ?? 'public') && !isStaff ? announcementSnapshot.savedAt : null;
  const announcementPublication = useRef(0);
  const [selectedAnnouncement, setSelectedAnnouncement] = useState<Announcement | null>(null);
  const [dogCountSnapshot, setDogCountSnapshot] = useState<{ userId: string; count: number } | null>(null);
  const dogCount = dogCountSnapshot?.userId === user?.id ? dogCountSnapshot?.count ?? null : null;
  const [storedLoading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const cacheScopeRef = useRef<string | null>(null);
  const loadRunRef = useRef(0);
  const [loadedForScope, setLoadedForScope] = useState<string | null>(null);
  const [summarySavedAt, setSummarySavedAt] = useState<string | null>(null);
  const scope = user?.id ?? 'public';
  const activeScope = useRef(scope);
  activeScope.current = scope;
  const scopeReady = loadedForScope === scope && !isStaff;
  const snapshot = scopeReady && storedSnapshot?.userId === user?.id ? storedSnapshot : null;
  const snapshotState = scopeReady ? storedSnapshotState : 'idle';
  const practice = scopeReady ? storedPractice : null;
  const targetDays = scopeReady ? storedTargetDays : DEFAULT_PRACTICE_TARGET_DAYS;
  const loading = !scopeReady || storedLoading;
  const canSync = !localReadOnly && !isOfflineFallback && !usingCachedProfile;


  const load = useCallback(async () => {
    const runId = loadRunRef.current + 1;
    loadRunRef.current = runId;
    const scope = user?.id ?? 'public';
    const generation = getClientCacheGeneration(scope);
    const isCurrentRun = () => loadRunRef.current === runId && activeScope.current === scope
      && getClientCacheGeneration(scope) === generation;

    if (isStaff) {
      if (isCurrentRun()) setLoading(false);
      return;
    }

    if (cacheScopeRef.current !== scope) {
      cacheScopeRef.current = scope;
      setLoading(true);
      setSnapshot(null);
      setSummarySavedAt(null);
      setLoadedForScope(null);
      setSnapshotState('idle');
      setPractice(null);
      setTargetDays(DEFAULT_PRACTICE_TARGET_DAYS);
      setAnnouncementSnapshot(null);
      setSelectedAnnouncement(null);
    }

    const revision = announcementPublication.current;
    const cachedAnnouncements = user ? await readClientAnnouncements(scope,'home') : await readPublicAnnouncements('home');
    if (!isCurrentRun()) return;
    if (announcementPublication.current === revision && cachedAnnouncements) {
      setAnnouncementSnapshot({scope,rows:cachedAnnouncements.data,savedAt:cachedAnnouncements.saved_at});
    }

    let cachedSnapshot: Awaited<ReturnType<typeof readCustomerValueSnapshotCache>> = null;
    if (user) {
      const [savedSnapshot, savedPractice, savedTargetDays] = await Promise.all([
        readCustomerValueSnapshotCache(user.id),
        getCachedMyPracticeActivity(user.id),
        getPracticeTargetDays(user.id),
      ]);
      if (!isCurrentRun()) return;

      cachedSnapshot = savedSnapshot;
      if (savedSnapshot) {
        setSnapshot(savedSnapshot.snapshot);
        setSummarySavedAt(savedSnapshot.savedAt);
        // La caché hidratada es una vista inmediata, no una prueba de que estemos offline.
        // El aviso sólo aparece después si el refresh remoto realmente falla.
        setSnapshotState('hydrated');
        setLoading(false);
      }
      if (savedPractice) setPractice(savedPractice);
      setTargetDays(savedTargetDays);
    } else {
      setLoading(false);
    }

    // First usable frame is decided entirely from local storage, even if no
    // snapshot has ever been downloaded. Remote work cannot block navigation.
    setLoadedForScope(scope);
    setLoading(false);
    if (user && !cachedSnapshot) setSnapshotState(previous => previous === 'idle' ? 'error' : previous);
    if (user && !canSync) return;

    const [announcementResult, snapshotResult, practiceResult, targetDaysResult] = await Promise.allSettled([
      user ? syncClientAnnouncements(scope,'home') : refreshPublicAnnouncements('home'),
      user
        ? withOperationTimeout(getMyCustomerValueSnapshot(), DEFAULT_READ_TIMEOUT_MS, 'home-customer-value')
        : Promise.resolve(null),
      user
        ? withOperationTimeout(getMyPracticeActivity(user.id), DEFAULT_READ_TIMEOUT_MS, 'home-practice')
        : Promise.resolve(null),
      user ? getPracticeTargetDays(user.id) : Promise.resolve(DEFAULT_PRACTICE_TARGET_DAYS),
    ]);
    if (!isCurrentRun()) return;

    if (announcementResult.status === 'fulfilled' && !user) {
      setAnnouncementSnapshot({scope,rows:announcementResult.value.data,savedAt:announcementResult.value.saved_at});
    }

    if (targetDaysResult.status === 'fulfilled') setTargetDays(targetDaysResult.value);
    if (practiceResult.status === 'fulfilled' && practiceResult.value) setPractice(practiceResult.value);

    if (user) {
      const announcementsFresh = announcementResult.status === 'fulfilled';
      const practiceFresh = practiceResult.status === 'fulfilled' && practiceResult.value?.source === 'remote';

      if (snapshotResult.status === 'fulfilled' && snapshotResult.value?.userId === user.id) {
        const remoteSnapshot = snapshotResult.value;
        const hasSourceErrors = Object.values(remoteSnapshot.sourceStatus).some((status) => status === 'error');
        if (hasSourceErrors && !cachedSnapshot) {
          // On the first download, failed sources have no known values. Do
          // not promote default zeros in the aggregate to official history.
          setSnapshotState('error');
          return;
        }
        const mergedSnapshot = mergeCustomerValueSnapshotWithCache(remoteSnapshot, cachedSnapshot?.snapshot);
        const committed = await writeCustomerValueSnapshotCache(mergedSnapshot, generation,
          hasSourceErrors ? cachedSnapshot?.savedAt : undefined);
        if (!isCurrentRun()) return;
        if (committed) {
          setSnapshot(committed.snapshot);
          setSummarySavedAt(committed.savedAt);
          setSnapshotState(hasSourceErrors || !announcementsFresh || !practiceFresh ? 'partial' : 'fresh');
        } else {
          setSnapshotState(cachedSnapshot ? 'cached' : 'error');
        }
      } else if (cachedSnapshot) {
        setSnapshot(cachedSnapshot.snapshot);
        setSnapshotState('cached');
      } else {
        setSnapshot(null);
        setSnapshotState('error');
      }
    }

    setLoading(false);
  }, [isStaff, user, canSync]);

  useEffect(() => {
    if (!user?.id || isStaff) return;
    const id = user.id;
    return subscribeClientAnnouncements(id, snapshot => {
      announcementPublication.current += 1;
      setAnnouncementSnapshot({scope:id,rows:snapshot.data,savedAt:snapshot.saved_at});
    },'home');
  }, [user?.id,isStaff]);

  useFocusEffect(useCallback(() => {
    void load();
    const unsubscribe = !user ? subscribeToForegroundReadRecovery(load) : undefined;
    return () => {
      unsubscribe?.();
      loadRunRef.current += 1;
    };
  }, [load, preregistrationSyncVersion, user]));

  useFocusEffect(useCallback(() => {
    let active = true;
    if (!user || isStaff) {
      setDogCountSnapshot(null);
      return () => { active = false; };
    }
    const id = user.id;
    let published = false;
    const apply = (count: number) => { if (active) setDogCountSnapshot({ userId: id, count }); };
    const unsubscribe = subscribeClientDogs(id, snapshot => {
      published = true;
      apply(snapshot.data.length);
    });
    void readClientDogs(id).then(snapshot => {
      if (!published && snapshot) apply(snapshot.data.length);
    });
    if (canSync) void syncClientDogRows(id).catch(cause => {
      devWarn('home: dog list synchronization failed; keeping local information.', cause);
    });
    return () => { active = false; unsubscribe(); };
  }, [isStaff, user, preregistrationSyncVersion, canSync]));

  async function refresh() {
    setRefreshing(true);
    try {
      await Promise.all([load(),rsvp.refresh()]);
    } finally {
      setRefreshing(false);
    }
  }

  const nextClass = snapshot?.whatIsNext.nextClass ?? null;
  const mainProgram = nextClass
    ? snapshot?.whatIHave.programs.find((program) => program.enrollmentId === nextClass.enrollmentId) ?? snapshot?.whatIHave.programs[0] ?? null
    : snapshot?.whatIHave.programs[0] ?? null;
  const membershipStatus = snapshot?.whatIHave.membership?.status ?? null;
  const hasActivePrograms = Boolean(mainProgram);
  const format = useMemo(
    () => resolveUcapsaFormat({ user, role, isAdmin, membershipStatus, hasActivePrograms, memberTheme }),
    [hasActivePrograms, isAdmin, membershipStatus, memberTheme, role, user],
  );
  const premium = format.key === 'member';
  const displayName = profile?.full_name || snapshot?.identity.displayName || profile?.email || user?.email || 'Visitante';
  const identityDetail = user
    ? 'Tu próxima clase · clases tomadas · logros · siguiente paso'
    : 'Todo el recorrido de tu perro en un solo lugar';
  const profileComplete = Boolean((profile?.full_name ?? '').trim() && (profile?.phone ?? '').trim());
  const nextAction = snapshot ? getCustomerValuePrimaryNextAction(snapshot) : null;
  const rsvpClass = snapshot?.whatIsNext.nextClass ?? null;
  const nextClassEnrollmentId = rsvpClass?.enrollmentId ?? null;
  const nextClassDate = rsvpClass?.dateKey ?? null;
  const classIsTomorrow = Boolean(nextClassDate && nextClassDate === tomorrowDateKey());
  const recentAchievement = newestRecentAchievement(snapshot);
  const homeNotice = announcements[0] ?? null;
  const activeSelectedAnnouncement = selectedAnnouncement ? announcements.find(row => row.id === selectedAnnouncement.id) ?? null : null;
  const practiceGoal = getPracticeGoalProgress((practice?.entries ?? []).map((entry) => entry.completedAt), targetDays);
  const contextKind = isImportantNotice(homeNotice)
    ? 'notice'
    : user && !profileComplete
      ? 'profile'
      : recentAchievement
        ? 'achievement'
        : homeNotice
          ? 'notice'
          : null;

  const rsvp = useClientClassRsvp(user && !isStaff && classIsTomorrow ? user.id : null,nextClassEnrollmentId,nextClassDate,canSync);
  const classRsvp = rsvp.snapshot?.data?.response ?? null;
  const classRsvpSaving = rsvp.saving;

  async function handleClassRsvp(response: ClassRsvpResponse) {
    try {
      const result = await rsvp.save(response);
      if (result === 'reconcile') Alert.alert('Respuesta guardada en UCAPSA','La copia local está pendiente de actualizar. No necesitas repetir la acción.');
    } catch (cause) {
      Alert.alert('No se pudo confirmar',cause instanceof Error ? cause.message : 'Intenta de nuevo.');
    }
  }

  function openNext(action: Exclude<CustomerValuePrimaryNextAction, null>) {
    if (action.kind === 'payment') {
      router.push('/payments' as never);
      return;
    }
    if (action.kind === 'class') {
      router.push(`/client/class-detail?enrollmentId=${encodeURIComponent(action.enrollmentId)}` as never);
      return;
    }
    if (action.kind === 'event') {
      router.push('/calendar' as never);
      return;
    }
    router.push('/client/membership' as never);
  }

  if (isAdmin) return <Redirect href="/admin-home" />;
  if (isTrainer) return <Redirect href="/trainer-home" />;

  return (
    <KeyboardAwareScreen
      backgroundColor={format.background}
      style={{ backgroundColor: format.background }}
      contentContainerStyle={styles.screenContent}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={format.accent} />}
    >
      <UcapsaAmbientBackground format={format} variant="home" />

      <View style={styles.header}>
        <View style={styles.identityRow}>
          <View style={[styles.markWrap, premium && styles.markWrapPremium]}>
            <Image source={mark} style={styles.mark} resizeMode="contain" />
            {premium ? (
              <View style={styles.crownBadge}>
                <MaterialCommunityIcons name="crown" size={12} color={format.accentDark} />
              </View>
            ) : null}
          </View>
          <View style={styles.identityCopy}>
            <Text style={[styles.headerEyebrow, { color: format.accentDark }]}>
              {user ? 'HOLA' : 'UCAPSA'}
            </Text>
            <Text numberOfLines={1} style={[styles.headerTitle, { color: premium ? format.heroText : format.text }]}>
              {user ? firstName(displayName) : 'Mejora la convivencia con tu perro'}
            </Text>
            <Text numberOfLines={1} style={[styles.headerDetail, { color: premium ? format.heroMuted : format.muted }]}>
              {identityDetail}
            </Text>
          </View>
        </View>
        <View style={styles.headerActions}>
          {user ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Abrir ranking"
              onPress={() => router.push('/client/competition' as never)}
              style={[
                styles.headerQuickAction,
                {
                  borderColor: premium ? format.cardBorder : ucapsaBrand.colors.purple,
                  backgroundColor: premium ? format.accentSoft : ucapsaBrand.colors.purpleSoft,
                },
              ]}
            >
              <MaterialIcons name="leaderboard" size={18} color={premium ? format.accentDark : ucapsaBrand.colors.purpleDark} />
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Consultar menú del restaurante UCAPSA"
            onPress={() => router.push('/restaurant' as never)}
            style={[
              styles.headerQuickAction,
              {
                borderColor: format.cardBorder,
                backgroundColor: format.accentSoft,
              },
            ]}
          >
            <MaterialIcons name="restaurant-menu" size={19}
              color={format.accentDark} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={user ? 'Abrir ajustes de cuenta' : 'Iniciar sesión'}
            onPress={() => router.push((user ? '/account-settings' : '/auth/login') as never)}
            style={[
              styles.accountButton,
              {
                borderColor: format.cardBorder,
                backgroundColor: format.accentSoft,
              },
            ]}
          >
            <MaterialIcons name={user ? 'person' : 'login'} size={20} color={format.accentDark} />
          </Pressable>
        </View>
      </View>

      {user && !isStaff ? <ContextualHelpTip tab="home" userId={user.id} format={format} /> : null}

      {user && !isStaff && (dogCount === 0 || (!profileComplete && dogCount !== null)) ? (
        <Pressable accessibilityRole="button"
          accessibilityLabel={dogCount === 0 ? 'Agregar mi perro' : 'Completar datos de contacto'}
          onPress={() => router.push((dogCount === 0 ? '/dog' : '/account-settings?section=profile') as never)}
          style={[styles.guestCard, { borderColor: format.cardBorder, backgroundColor: format.cardBackground, minHeight: 92 }]}
        >
          <View style={[styles.guestIcon, { backgroundColor: format.accentSoft }]}>
            <MaterialIcons name={dogCount === 0 ? 'pets' : 'person'} size={24} color={format.accentDark} />
          </View>
          <View style={styles.guestBody}>
            <Text style={[styles.guestTitle, { color: format.cardText }]}>Completa tu cuenta</Text>
            <Text style={[styles.guestText, { color: format.muted }]}>
              {dogCount === 0 ? 'Primero agrega a tu perro para solicitar Puppy o Comandos.' : 'Agrega tus datos de contacto para que UCAPSA pueda comunicarse contigo.'}
            </Text>
            <Text style={{ color: format.accentDark, fontSize: 14, fontWeight: '900', marginTop: 4 }}>
              {dogCount === 0 ? 'Agregar mi perro →' : 'Completar contacto →'}
            </Text>
          </View>
        </Pressable>
      ) : null}

      {!user ? (
        <View style={[styles.guestCard, { borderColor: format.cardBorder, backgroundColor: format.cardBackground }]}>
          <View style={[styles.guestIcon, { backgroundColor: format.accentSoft }]}>
            <MaterialIcons name="pets" size={25} color={format.accentDark} />
          </View>
          <View style={styles.guestBody}>
            <Text style={[styles.guestTitle, { color: format.cardText }]}>Sabe qué toca y cómo va tu perro</Text>
            <Text style={[styles.guestText, { color: format.muted }]}>Después de inscribirte, consulta en segundos tu próxima clase, clases tomadas, logros y siguiente paso.</Text>
            <View style={styles.guestActions}>
              <Pressable style={[styles.primaryButton, { backgroundColor: format.primaryButton }]} onPress={() => void openGuestWhatsApp()}>
                <MaterialIcons name="chat" size={18} color={format.primaryButtonText} />
                <Text style={[styles.primaryButtonText, { color: format.primaryButtonText }]}>Quiero orientación</Text>
              </Pressable>
              <Pressable
                style={[styles.secondaryButton, { borderColor: format.cardBorder, backgroundColor: format.secondaryButton }]}
                onPress={() => router.push('/services' as never)}
              >
                <Text style={[styles.secondaryButtonText, { color: format.secondaryButtonText }]}>Ver servicios</Text>
              </Pressable>
            </View>
          </View>
        </View>
      ) : null}

      {loading ? (
        <View style={styles.loadingRow}>
          <ActivityIndicator color={format.accent} />
          <Text style={[styles.loadingText, { color: format.muted }]}>Preparando tu resumen...</Text>
        </View>
      ) : null}

      {!loading && user && (snapshotState === 'error' || ((snapshotState === 'cached' || snapshotState === 'partial') && !snapshot)) ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Sin conexión o datos parciales. Reintentar sincronización."
          onPress={() => void refresh()}
          style={[styles.offlineOnly, { borderColor: format.cardBorder, backgroundColor: format.surfaceAlt }]}
        >
          <MaterialIcons name="cloud-off" size={20} color={format.accentDark} />
        </Pressable>
      ) : null}

      {snapshot && isOfflineDataStale(summarySavedAt) ? <OfflineDataNotice savedAt={summarySavedAt} label="Tu resumen lleva más de 72 horas sin sincronizar" onRetry={() => void refresh()} /> : null}
      {isOfflineDataStale(rsvp.snapshot?.saved_at) ? <OfflineDataNotice savedAt={rsvp.snapshot?.saved_at} label="Actualiza tu confirmación: lleva más de 72 horas sin sincronizar" onRetry={() => void rsvp.refresh()} /> : null}
      {!loading && user && snapshot && nextAction ? (
        <NextActionCard
          snapshot={snapshot}
          action={nextAction}
          format={format}
          onPress={() => openNext(nextAction)}
          onAttendance={() => router.push('/attendance' as never)}
          rsvpResponse={classRsvp}
          rsvpSaving={classRsvpSaving}
          rsvpKnown={Boolean(rsvp.snapshot)}
          rsvpEnabled={rsvp.verified}
          onRsvp={nextAction.kind === 'class' && nextAction.enrollmentId === nextClassEnrollmentId && classIsTomorrow ? (response) => void handleClassRsvp(response) : undefined}
        />
      ) : null}

      {!loading && user && snapshot && rsvpClass && classIsTomorrow && (nextAction?.kind !== 'class' || nextAction.enrollmentId !== nextClassEnrollmentId) ? (
        <ClassRsvpPrompt
          title={`${rsvpClass.programName} · ${rsvpClass.dogName}`}
          detail={`${rsvpClass.startTime} · ${rsvpClass.scheduleName}`}
          format={format}
          rsvpResponse={classRsvp}
          rsvpSaving={classRsvpSaving}
          rsvpKnown={Boolean(rsvp.snapshot)}
          rsvpEnabled={rsvp.verified}
          onOpen={() => router.push(`/client/class-detail?enrollmentId=${encodeURIComponent(rsvpClass.enrollmentId)}` as never)}
          onRsvp={(response) => void handleClassRsvp(response)}
        />
      ) : null}

      {!loading && user && snapshot ? (
        <ProgramCard
          snapshot={snapshot}
          practice={practice}
          practiceGoal={practiceGoal}
          format={format}
          onPress={() => router.push((mainProgram ? '/classes' : '/client/program-interest') as never)}
          onPractice={() => router.push('/client/practice-activity' as never)}
          onAchievements={() => router.push((mainProgram?.dogId ? `/client/dog-achievements?dogId=${encodeURIComponent(mainProgram.dogId)}` : '/achievements') as never)}
        />
      ) : null}

      {!loading && user && snapshot ? (
        <ActivityCard
          snapshot={snapshot}
          practice={practice}
          format={format}
          onClasses={() => router.push('/client/attendance-history' as never)}
          onVisits={premium ? () => router.push('/client/member-visits' as never) : undefined}
          onPractices={() => router.push('/client/practice-activity' as never)}
          onQr={() => router.push('/attendance' as never)}
        />
      ) : null}

      {isOfflineDataStale(announcementSavedAt) ? <OfflineDataNotice savedAt={announcementSavedAt} label="Actualiza los avisos: llevan más de 72 horas sin sincronizar" onRetry={() => void refresh()} /> : null}
      {contextKind === 'notice' && homeNotice ? (
        <ContextNotice
          announcement={homeNotice}
          format={format}
          onOpen={() => setSelectedAnnouncement(homeNotice)}
          onOpenAll={() => router.push('/announcements' as never)}
        />
      ) : null}

      {!loading && user ? (
        <Pressable style={styles.noticeLinkOnly} onPress={() => router.push('/announcements' as never)}>
          <MaterialIcons name="campaign" size={17} color={format.accentDark} />
          <Text style={[styles.noticeLinkOnlyText, { color: format.accentDark }]}>Ver avisos UCAPSA</Text>
        </Pressable>
      ) : null}

      {!loading && contextKind === 'profile' ? (
        <ContextStrip
          format={format}
          icon="person"
          eyebrow="COMPLETA TU CUENTA"
          title="Añade tus datos básicos"
          detail="Tener tu perfil completo ayuda a que UCAPSA te identifique correctamente."
          onPress={() => router.push('/account-settings?section=profile' as never)}
        />
      ) : null}

      {!loading && contextKind === 'achievement' && recentAchievement ? (
        <ContextStrip
          format={format}
          icon="emoji-events"
          eyebrow="LOGRO UCAPSA"
          title={recentAchievement.unlockedTitle || recentAchievement.title}
          detail={[recentAchievement.dogName, formatDate(recentAchievement.awardedAt)].filter(Boolean).join(' · ')}
          onPress={() => router.push((recentAchievement.dogId ? `/client/dog-achievements?dogId=${encodeURIComponent(recentAchievement.dogId)}` : '/achievements') as never)}
          accent="gold"
        />
      ) : null}

      <UcapsaDetailModal
        visible={Boolean(activeSelectedAnnouncement)}
        type="announcement"
        title={activeSelectedAnnouncement?.title ?? ''}
        body={activeSelectedAnnouncement?.content}
        dateLabel={activeSelectedAnnouncement?.announcement_date ? formatDate(activeSelectedAnnouncement.announcement_date, true) : null}
        onClose={() => setSelectedAnnouncement(null)}
      />
    </KeyboardAwareScreen>
  );
}
