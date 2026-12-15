import { refreshClientProgramRows } from '../../services/client-programs.repository';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { Redirect, router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, StyleSheet, Text, TextInput, View } from 'react-native';

import { PracticeHistoryRow } from '../../components/domain/PracticeHistoryRow';
import { UcapsaAmbientBackground } from '../../components/layout/UcapsaAmbientBackground';
import { KeyboardAwareModal } from '../../components/ui/KeyboardAwareModal';
import { KeyboardAwareScreen } from '../../components/ui/KeyboardAwareScreen';
import { OfflineDataNotice } from '../../components/ui/OfflineDataNotice';
import { ucapsaBrand } from '../../constants/brand';
import { resolveUcapsaFormat } from '../../constants/ucapsaFormats';
import { useSession } from '../../hooks/useSession';
import { devWarn } from '../../lib/client-diagnostics';
import { clientReadKeys, readClientResource } from '../../services/client-read-cache.service';
import { getCachedMyPracticeActivity, getMyPracticeActivity, saveMyPracticeSession, type PracticeActivitySnapshot } from '../../services/practice.service';
import { DEFAULT_PRACTICE_TARGET_DAYS, getPracticeGoalProgress, getPracticeTargetDays, togglePracticeTargetDay, type PracticeTargetDay } from '../../services/practice-goal-preference.service';
import { beginOfflinePractice, queueOfflinePractice, type OfflinePracticeSubmission } from '../../services/practice-capture.service';
import { getProgramEnrollmentDogName } from '../../services/programs.service';
import type { PracticeDifficulty, ProgramEnrollmentWithDetails } from '../../types/app.types';
import { DEFAULT_READ_TIMEOUT_MS, withOperationTimeout } from '../../utils/async.utils';
import { showPlatformDialog } from '../../utils/staff-dialog';

function localPracticeDateKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function currentWeekDays(completedAtValues: string[], now = new Date()) {
  const practiced = new Set(
    completedAtValues
      .map((value) => new Date(value))
      .filter((date) => !Number.isNaN(date.getTime()))
      .map(localPracticeDateKey),
  );
  const jsDay = now.getDay();
  const mondayOffset = jsDay === 0 ? -6 : 1 - jsDay;
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() + mondayOffset, 12, 0, 0, 0);
  const labels = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];
  const todayKey = localPracticeDateKey(now);
  return labels.map((label, index) => {
    const date = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + index, 12, 0, 0, 0);
    const dateKey = localPracticeDateKey(date);
    return {
      dateKey,
      label,
      weekday: date.getDay() as PracticeTargetDay,
      practiced: practiced.has(dateKey),
      isToday: dateKey === todayKey,
    };
  });
}

export default function PracticeActivityScreen() {
  const { user, role, isAdmin, localReadOnly } = useSession();
  const [storedActivity, setActivity] = useState<PracticeActivitySnapshot | null>(null);
  const [storedActiveProgram, setActiveProgram] = useState<ProgramEnrollmentWithDetails | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [storedError, setError] = useState<string | null>(null);
  const [storedUsingSavedData, setUsingSavedData] = useState(false);
  const [storedSavedAt, setSavedAt] = useState<string | null>(null);
  const [storedModalOpen, setModalOpen] = useState(false);
  const [startedAt, setStartedAt] = useState<string | null>(null);
  const [difficulty, setDifficulty] = useState<PracticeDifficulty | null>(null);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [storedTargetDays, setTargetDays] = useState<PracticeTargetDay[]>(DEFAULT_PRACTICE_TARGET_DAYS);
  const [savingTarget, setSavingTarget] = useState(false);
  const loadRunRef = useRef(0);
  const saveLock = useRef(false);
  const localSubmission = useRef<OfflinePracticeSubmission | null>(null);
  const userId = user?.id ?? '';
  const activeUserIdRef = useRef(userId);
  activeUserIdRef.current = userId;
  const [loadedForUserId, setLoadedForUserId] = useState<string | null>(null);
  // Render-time isolation: never expose old practice, goals, or modal on a new session.
  const currentUserReady = Boolean(userId && loadedForUserId === userId);
  const activity = currentUserReady ? storedActivity : null;
  const activeProgram = currentUserReady ? storedActiveProgram : null;
  const error = currentUserReady ? storedError : null;
  const usingSavedData = currentUserReady && storedUsingSavedData;
  const savedAt = currentUserReady ? storedSavedAt : null;
  const modalOpen = currentUserReady && storedModalOpen;
  const targetDays = currentUserReady ? storedTargetDays : DEFAULT_PRACTICE_TARGET_DAYS;
  const format = useMemo(() => resolveUcapsaFormat({ user, role, isAdmin, hasActivePrograms: Boolean(activeProgram) }), [activeProgram, isAdmin, role, user]);
  const premium = format.key === 'member';

  const load = useCallback(async () => {
    const runId = ++loadRunRef.current;
    const isCurrentRun = () => loadRunRef.current === runId
      && activeUserIdRef.current === userId;
    if (!userId || isAdmin) return;

    setLoadedForUserId(userId);
    setActivity(null);
    setActiveProgram(null);
    setTargetDays(DEFAULT_PRACTICE_TARGET_DAYS);
    setModalOpen(false);
    setLoading(true);
    setError(null);
    setUsingSavedData(false);
    setSavedAt(null);

    // A corrupt local cache must not prevent a fresh official read.
    const [cachedActivityResult, cachedProgramsResult, targetResult] = await Promise.allSettled([
      getCachedMyPracticeActivity(userId),
      readClientResource<ProgramEnrollmentWithDetails[]>(userId, clientReadKeys.programs),
      getPracticeTargetDays(userId),
    ]);
    if (!isCurrentRun()) return;
    if (cachedActivityResult.status === 'rejected') {
      devWarn('practice-activity: could not read local practice cache.', cachedActivityResult.reason);
    }
    if (cachedProgramsResult.status === 'rejected') {
      devWarn('practice-activity: could not read local program cache.', cachedProgramsResult.reason);
    }
    if (targetResult.status === 'rejected') {
      devWarn('practice-activity: could not read saved goal days.', targetResult.reason);
    }
    const cachedActivity = cachedActivityResult.status === 'fulfilled' ? cachedActivityResult.value : null;
    const cachedPrograms = cachedProgramsResult.status === 'fulfilled' ? cachedProgramsResult.value : null;

    if (cachedActivity) {
      setActivity(cachedActivity);
      setSavedAt(cachedActivity.savedAt);
      setLoading(false);
    }
    if (cachedPrograms) {
      setActiveProgram(cachedPrograms.data.find((item) => item.enrollment.status === 'active') ?? null);
    }
    setTargetDays(targetResult.status === 'fulfilled' ? targetResult.value : DEFAULT_PRACTICE_TARGET_DAYS);

    const [practiceResult, programsResult] = await Promise.allSettled([
      withOperationTimeout(getMyPracticeActivity(userId), DEFAULT_READ_TIMEOUT_MS, 'practice-activity'),
      refreshClientProgramRows(userId),
    ]);
    if (!isCurrentRun()) return;

    let staleFallback = false;
    let staleSavedAt: string | null = null;

    if (practiceResult.status === 'fulfilled') {
      setActivity(practiceResult.value);
      if (practiceResult.value.source !== 'remote') {
        staleFallback = true;
        staleSavedAt = practiceResult.value.savedAt ?? cachedActivity?.savedAt ?? null;
      }
    } else if (cachedActivity) {
      setActivity(cachedActivity);
      staleFallback = true;
      staleSavedAt = cachedActivity.savedAt;
    } else {
      setError('No pudimos cargar tu actividad de práctica.');
    }

    if (programsResult.status === 'fulfilled') {
      const remotePrograms = programsResult.value;
      setActiveProgram(remotePrograms.find((item) => item.enrollment.status === 'active') ?? null);
      if (!isCurrentRun()) return;
    } else if (cachedPrograms) {
      setActiveProgram(cachedPrograms.data.find((item) => item.enrollment.status === 'active') ?? null);
      staleFallback = true;
      staleSavedAt = staleSavedAt ?? cachedPrograms.saved_at;
    } else {
      setActiveProgram(null);
    }

    setUsingSavedData(staleFallback);
    if (staleFallback) setSavedAt(staleSavedAt);
    setLoading(false);
  }, [isAdmin, userId]);

  useFocusEffect(useCallback(() => {
    void load();
    return () => { loadRunRef.current += 1; };
  }, [load]));

  async function refresh() {
    setRefreshing(true);
    try { await load(); } finally { setRefreshing(false); }
  }

  async function toggleTarget(day: PracticeTargetDay) {
    if (!user || savingTarget || !currentUserReady || loading || error) return;
    setSavingTarget(true);
    try {
      const requestUserId = user.id;
      const next = await togglePracticeTargetDay(requestUserId, targetDays, day);
      if (activeUserIdRef.current !== requestUserId) return;
      setTargetDays(next);
    } catch (cause) {
      devWarn('practice-activity: could not save target days.', cause);
      if (activeUserIdRef.current === user.id) {
        showPlatformDialog('No pudimos actualizar tus días',
          'La meta no se guardó en este dispositivo. Intenta nuevamente.');
      }
    } finally {
      setSavingTarget(false);
    }
  }

  function openPractice() {
    if (!activeProgram || loading || error || !currentUserReady) return;
    localSubmission.current = null;
    setStartedAt(new Date().toISOString());
    setDifficulty(null);
    setNote('');
    setModalOpen(true);
  }

  async function savePractice() {
    if (!user || !currentUserReady || loading || error || !activeProgram || !startedAt || !difficulty || saveLock.current) return;
    saveLock.current = true;
    try {
      setSaving(true);
      const result = localReadOnly || localSubmission.current ? await (async () => {
        const existing = localSubmission.current;
        const submission = existing ?? { ...beginOfflinePractice(user.id, activeProgram.enrollment.id), startedAt, completedAt: new Date().toISOString(), difficulty, note };
        if (submission.userId !== user.id || submission.enrollmentId !== activeProgram.enrollment.id) throw new Error('La cuenta o inscripción cambió.');
        localSubmission.current = submission;
        await queueOfflinePractice(submission);
        return { syncStatus: 'pending' as const };
      })() : await saveMyPracticeSession({
        userId: user.id,
        enrollmentId: activeProgram.enrollment.id,
        dogId: activeProgram.enrollment.dog_id ?? null,
        dogName: getProgramEnrollmentDogName(activeProgram),
        startedAt,
        difficulty,
        note,
      });
      if (activeUserIdRef.current !== user.id) return;
      localSubmission.current = null;
      setModalOpen(false);
      await load();
      if (activeUserIdRef.current !== user.id) return;
      showPlatformDialog(
        result.syncStatus === 'synced' ? 'Práctica guardada' : 'Práctica guardada en el dispositivo',
        result.syncStatus === 'synced' ? 'Tu racha y actividad ya se actualizaron.' : 'Se sincronizará cuando vuelva la conexión.',
      );
    } catch (cause) {
      devWarn('practice-activity: could not save practice.', cause);
      if (activeUserIdRef.current === user.id) showPlatformDialog('No pudimos guardar', 'La práctica no se registró. Intenta de nuevo.');
    } finally {
      saveLock.current = false;
      setSaving(false);
    }
  }

  if (!user) return <Redirect href="/auth/login" />;
  if (isAdmin) return <Redirect href="/admin-home" />;

  const stats = activity?.stats;
  const dogName = activeProgram ? getProgramEnrollmentDogName(activeProgram) : 'tu perro';
  const completedAtValues = (activity?.entries ?? []).map((entry) => entry.completedAt);
  const goalProgress = getPracticeGoalProgress(completedAtValues, targetDays);
  const weekDays = currentWeekDays(completedAtValues);

  return (
    <KeyboardAwareScreen
      style={{ backgroundColor: format.background }}
      contentContainerStyle={premium ? styles.premiumContent : undefined}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={format.accent} />}
    >
      <UcapsaAmbientBackground format={format} variant="home" />

      {usingSavedData && activity ? (
        <OfflineDataNotice savedAt={savedAt ?? activity.savedAt} onRetry={() => void refresh()} premium={premium} label="Mostrando información guardada" />
      ) : null}

      {loading ? (
        <View style={styles.loading}>
          <ActivityIndicator color={format.accent} />
          <Text style={[styles.muted, { color: format.muted }]}>Cargando práctica...</Text>
        </View>
      ) : null}
      {error ? <View style={[styles.stateCard, { borderColor: format.cardBorder, backgroundColor: format.cardBackground }]}><Text style={[styles.stateTitle, { color: format.cardText }]}>{error}</Text></View> : null}

      {stats ? (
        <>
          <View style={[styles.heroCard, { borderColor: format.cardBorder, backgroundColor: format.cardBackground }]}>
            <View style={styles.heroTop}>
              <View style={[styles.fireSeal, { backgroundColor: format.accentSoft }]}><MaterialIcons name="local-fire-department" size={30} color={format.accentDark} /></View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.heroEyebrow, { color: format.accentDark }]}>RACHA ACTUAL</Text>
                <Text style={[styles.heroValue, { color: format.cardText }]}>{stats.currentStreak} día{stats.currentStreak === 1 ? '' : 's'}</Text>
                <Text style={[styles.heroMeta, { color: premium ? ucapsaBrand.colors.premiumMuted : format.muted }]}>Mejor racha: {stats.longestStreak} · {goalProgress.completedTargets}/{goalProgress.targetCount} objetivo semanal</Text>
              </View>
            </View>

            <View style={styles.goalHintRow}>
              <Text style={[styles.goalHint, { color: format.muted }]}>Toca los días que quieres practicar. El ✓ sólo aparece con una práctica real.</Text>
              <Text style={[styles.goalCount, { color: premium ? ucapsaBrand.colors.premiumActionText : format.accentDark }]}>{goalProgress.completedTargets}/{goalProgress.targetCount}</Text>
            </View>

            <View style={styles.weekRow}>
              {weekDays.map((day) => {
                const weekday = day.weekday;
                const planned = targetDays.includes(weekday);
                const selectedBorder = premium ? ucapsaBrand.colors.premiumAction : format.accent;
                const idleBackground = premium ? ucapsaBrand.colors.premiumSurface : format.secondaryButton;
                const plannedBackground = premium ? ucapsaBrand.colors.premiumSurfaceAlt : ucapsaBrand.colors.surface;
                const completedBackground = premium ? ucapsaBrand.colors.premiumAction : format.accent;
                return (
                  <Pressable
                    key={day.dateKey}
                    accessibilityRole="button"
                    accessibilityLabel={`${day.label}. ${planned ? 'Día objetivo' : 'No seleccionado'}. ${day.practiced ? 'Práctica registrada' : 'Sin práctica registrada'}`}
                    disabled={savingTarget}
                    onPress={() => void toggleTarget(weekday)}
                    style={styles.dayItem}
                  >
                    <View
                      style={[
                        styles.dayDot,
                        {
                          borderColor: day.practiced || planned ? selectedBorder : format.cardBorder,
                          backgroundColor: day.practiced ? completedBackground : planned ? plannedBackground : idleBackground,
                        },
                        day.isToday && styles.dayToday,
                      ]}
                    >
                      {day.practiced ? <MaterialIcons name="check" size={13} color={premium ? ucapsaBrand.colors.premiumActionText : format.primaryButtonText} /> : planned ? <View style={[styles.plannedDot, { backgroundColor: selectedBorder }]} /> : null}
                    </View>
                    <Text style={[styles.dayLabel, { color: planned || day.practiced ? (premium ? ucapsaBrand.colors.premiumActionText : format.accentDark) : format.muted }]}>{day.label}</Text>
                  </Pressable>
                );
              })}
            </View>

            <Pressable disabled={!activeProgram} style={[styles.practiceButton, { backgroundColor: activeProgram ? format.primaryButton : format.secondaryButton }]} onPress={openPractice}>
              <MaterialIcons name="play-arrow" size={21} color={activeProgram ? format.primaryButtonText : format.muted} />
              <Text style={[styles.practiceButtonText, { color: activeProgram ? format.primaryButtonText : format.muted }]}>{activeProgram ? `Practicar con ${dogName}` : 'Sin programa activo'}</Text>
            </Pressable>
          </View>

          <View style={styles.statsGrid}>
            <StatCard format={format} premium={premium} value={stats.thisMonthCount} label="prácticas este mes" />
            <StatCard format={format} premium={premium} value={stats.activeDaysThisMonth} label="días activos este mes" />
            <StatCard format={format} premium={premium} value={activity?.entries.length ?? 0} label="prácticas registradas" />
          </View>

          <View style={styles.historySection}>
            <View style={styles.sectionHeader}>
              <Text style={[styles.sectionTitle, { color: format.text }]}>Prácticas recientes</Text>
              {(activity?.entries.length ?? 0) > 3 ? (
                <Pressable accessibilityRole="button" accessibilityLabel="Ver todas las prácticas" onPress={() => router.push('/client/practice-history' as never)}>
                  <Text style={[styles.sectionAction, { color: premium ? ucapsaBrand.colors.premiumAction : format.accentDark }]}>Ver todas</Text>
                </Pressable>
              ) : null}
            </View>

            {(activity?.entries ?? []).slice(0, 3).map((entry) => (
              <PracticeHistoryRow
                key={entry.id}
                entry={entry}
                premium={premium}
                format={format}
                onPress={() => router.push(`/client/practice-detail?practiceId=${encodeURIComponent(entry.id)}` as never)}
              />
            ))}
            {activity?.entries.length === 0 ? <Text style={[styles.muted, { color: premium ? ucapsaBrand.colors.premiumMuted : format.muted }]}>Tu primera práctica aparecerá aquí.</Text> : null}
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Abrir insignias de actividad"
            style={[styles.badgesLink, { borderColor: format.cardBorder, backgroundColor: format.cardBackground }]}
            onPress={() => router.push('/client/activity-achievements' as never)}
          >
            <View style={[styles.badgesIcon, { backgroundColor: format.accentSoft }]}><MaterialIcons name="stars" size={21} color={format.accentDark} /></View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.badgesTitle, { color: format.cardText }]}>Insignias de actividad</Text>
              <Text style={[styles.badgesMeta, { color: premium ? ucapsaBrand.colors.premiumMuted : format.muted }]}>{premium ? 'Rachas, prácticas, asistencias y visitas de socio' : 'Rachas, prácticas y asistencias'}</Text>
            </View>
            <MaterialIcons name="chevron-right" size={22} color={format.accentDark} />
          </Pressable>
        </>
      ) : null}

      <KeyboardAwareModal visible={modalOpen} onClose={() => !saving && setModalOpen(false)}>
        <View style={styles.modal}>
          <Text style={styles.modalEyebrow}>Práctica con {dogName}</Text>
          <Text style={styles.modalTitle}>¿Cómo les fue?</Text>
          <View style={styles.difficultyRow}>
            {([['easy', 'Fácil'], ['good', 'Bien'], ['hard', 'Difícil']] as const).map(([value, label]) => (
              <Pressable key={value} style={[styles.difficultyButton, difficulty === value && styles.difficultyButtonActive]} onPress={() => setDifficulty(value)}><Text style={[styles.difficultyText, difficulty === value && styles.difficultyTextActive]}>{label}</Text></Pressable>
            ))}
          </View>
          <TextInput multiline maxLength={500} placeholder="Nota opcional" placeholderTextColor={ucapsaBrand.colors.muted} value={note} onChangeText={setNote} style={styles.noteInput} />
          <Pressable disabled={!difficulty || saving} style={[styles.saveButton, (!difficulty || saving) && styles.disabled]} onPress={() => void savePractice()}><Text style={styles.saveButtonText}>{saving ? 'Guardando...' : 'Guardar práctica'}</Text></Pressable>
        </View>
      </KeyboardAwareModal>
    </KeyboardAwareScreen>
  );
}

function StatCard({ format, premium, value, label }: { format: ReturnType<typeof resolveUcapsaFormat>; premium: boolean; value: number; label: string }) {
  return <View style={[styles.statCard, { borderColor: format.cardBorder, backgroundColor: format.cardBackground }]}><Text style={[styles.statValue, { color: format.cardText }]}>{value}</Text><Text style={[styles.statLabel, { color: premium ? ucapsaBrand.colors.premiumMuted : format.muted }]}>{label}</Text></View>;
}

const styles = StyleSheet.create({
  premiumContent: { backgroundColor: ucapsaBrand.colors.premiumBackground },
  loading: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 16 },
  muted: { fontSize: 13, lineHeight: 19, fontWeight: '700' },
  stateCard: { borderWidth: 1, borderRadius: 22, padding: 18 },
  stateTitle: { fontSize: 17, fontWeight: '900' },
  heroCard: { gap: 16, borderWidth: 1, borderRadius: 28, padding: 17, marginBottom: 12 },
  heroTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  fireSeal: { width: 58, height: 58, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  heroEyebrow: { fontSize: 10, lineHeight: 13, fontWeight: '900', letterSpacing: 0.9 },
  heroValue: { marginTop: 2, fontSize: 29, lineHeight: 33, fontWeight: '900' },
  heroMeta: { marginTop: 3, fontSize: 11, lineHeight: 15, fontWeight: '800' },
  goalHintRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  goalHint: { flex: 1, fontSize: 10, lineHeight: 14, fontWeight: '700' },
  goalCount: { fontSize: 13, fontWeight: '900' },
  weekRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 5 },
  dayItem: { flex: 1, alignItems: 'center', gap: 4 },
  dayDot: { width: 31, height: 31, borderRadius: 16, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  dayToday: { borderWidth: 2 },
  plannedDot: { width: 6, height: 6, borderRadius: 3 },
  dayLabel: { fontSize: 10, fontWeight: '900' },
  practiceButton: { minHeight: 52, borderRadius: 17, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 14 },
  practiceButtonText: { fontSize: 14, fontWeight: '900' },
  statsGrid: { flexDirection: 'row', gap: 8, marginBottom: 14 },
  statCard: { flex: 1, minHeight: 104, borderWidth: 1, borderRadius: 20, padding: 13, justifyContent: 'center' },
  statValue: { fontSize: 27, lineHeight: 30, fontWeight: '900' },
  statLabel: { marginTop: 4, fontSize: 10, lineHeight: 14, fontWeight: '800' },
  historySection: { gap: 8, marginBottom: 16 },
  sectionHeader: { minHeight: 32, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  sectionTitle: { flex: 1, fontSize: 20, lineHeight: 24, fontWeight: '900' },
  sectionAction: { fontSize: 12, lineHeight: 17, fontWeight: '900' },
  badgesLink: { minHeight: 76, flexDirection: 'row', alignItems: 'center', gap: 11, borderWidth: 1, borderRadius: 20, padding: 13, marginBottom: 16 },
  badgesIcon: { width: 44, height: 44, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  badgesTitle: { fontSize: 15, lineHeight: 19, fontWeight: '900' },
  badgesMeta: { marginTop: 2, fontSize: 11, lineHeight: 15, fontWeight: '700' },
  modal: { gap: 12 },
  modalEyebrow: { color: ucapsaBrand.colors.redDark, fontSize: 11, fontWeight: '900', textTransform: 'uppercase', letterSpacing: 0.7 },
  modalTitle: { color: ucapsaBrand.colors.text, fontSize: 24, fontWeight: '900' },
  difficultyRow: { flexDirection: 'row', gap: 8 },
  difficultyButton: { flex: 1, alignItems: 'center', borderRadius: 15, borderWidth: 1, borderColor: ucapsaBrand.colors.border, paddingVertical: 12 },
  difficultyButtonActive: { backgroundColor: ucapsaBrand.colors.red, borderColor: ucapsaBrand.colors.red },
  difficultyText: { color: ucapsaBrand.colors.text, fontSize: 13, fontWeight: '900' },
  difficultyTextActive: { color: ucapsaBrand.colors.surface },
  noteInput: { minHeight: 92, borderRadius: 16, borderWidth: 1, borderColor: ucapsaBrand.colors.border, padding: 12, color: ucapsaBrand.colors.text, textAlignVertical: 'top' },
  saveButton: { alignItems: 'center', borderRadius: 17, backgroundColor: ucapsaBrand.colors.red, paddingVertical: 14 },
  saveButtonText: { color: ucapsaBrand.colors.surface, fontSize: 14, fontWeight: '900' },
  disabled: { opacity: 0.45 },
});
