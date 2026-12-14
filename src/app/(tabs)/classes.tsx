import { isOfflineDataStale } from '../../utils/offline-freshness';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { Redirect, router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
import { Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';

import { TrainingAttendanceStamps } from '../../components/domain/TrainingAttendanceStamps';
import { UcapsaAmbientBackground } from '../../components/layout/UcapsaAmbientBackground';
import { KeyboardAwareScreen } from '../../components/ui/KeyboardAwareScreen';
import { ContextualHelpTip } from '../../components/ui/ContextualHelpTip';
import { OfflineDataNotice } from '../../components/ui/OfflineDataNotice';
import { resolveUcapsaFormat } from '../../constants/ucapsaFormats';
import { ucapsaBrand } from '../../constants/brand';
import { useSession } from '../../hooks/useSession';
import { useMemberAppearance } from '../../hooks/useMemberAppearance';
import {
  getProgramCodeLabel,
  getProgramEnrollmentDogName,
  getProgramLevelDisplayLabel,
  getProgramStatusLabel,
} from '../../services/programs.service';
import {
  getCanonicalNextProgramSessions,
  readLocalNextProgramSessions,
  type ProgramNextSession,
} from '../../services/program-next-session.service';
import { clientReadKeys, readClientResource } from '../../services/client-read-cache.service';
import { refreshClientPrograms } from '../../services/client-programs.repository';
import { DEFAULT_READ_TIMEOUT_MS, withOperationTimeout } from '../../utils/async.utils';
import type { ProgramEnrollmentWithDetails } from '../../types/app.types';

const dayNamesLong = ['domingos', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábados'];
const monthNames = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

function nextClassLabel(session: ProgramNextSession | null, unavailable: boolean) {
  if (unavailable) return 'Próxima sesión sin verificar';
  if (!session) return 'Próxima clase por confirmar';
  const [year, month, day] = session.dateKey.split('-').map(Number);
  const date = new Date(year, month - 1, day, 12, 0, 0, 0);
  if (Number.isNaN(date.getTime())) return session.dateKey;
  return `${String(date.getDate()).padStart(2, '0')} ${monthNames[date.getMonth()]}${session.startTime ? `, ${session.startTime}` : ''}`;
}

function scheduleLabel(item: ProgramEnrollmentWithDetails) {
  const time = String(item.schedule.start_time ?? '').slice(0, 5);
  const day = dayNamesLong[item.schedule.day_of_week] ?? 'día por confirmar';
  if (item.schedule.repeat_type === 'biweekly') {
    return `Horario habitual: ${day} ${time || '--:--'} · Cada 2 semanas`;
  }
  return `Horario habitual: ${day} ${time || '--:--'}`;
}

function visibleLevelLabel(item: ProgramEnrollmentWithDetails) {
  return getProgramLevelDisplayLabel(item.program.code, item.enrollment.program_level);
}

export default function ClassesTab() {
  const { user, role, isAdmin } = useSession();
  const [rows, setRows] = useState<ProgramEnrollmentWithDetails[]>([]);
  const [nextSessions, setNextSessions] = useState<Record<string, ProgramNextSession>>({});
  const [sessionWarning, setSessionWarning] = useState(false);
  const [scheduleStale, setScheduleStale] = useState(false);
  const [localReady, setLocalReady] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [usingSavedData, setUsingSavedData] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [offlineEmpty, setOfflineEmpty] = useState(false);
  const cacheScopeRef = useRef<string | null>(null);
  const loadRunRef = useRef(0);

  const load = useCallback(async () => {
    const runId = loadRunRef.current + 1;
    loadRunRef.current = runId;
    const isCurrentRun = () => loadRunRef.current === runId;
    const scope = user?.id ?? (isAdmin ? 'admin' : 'public');

    if (cacheScopeRef.current !== scope) {
      cacheScopeRef.current = scope;
      setRows([]);
      setNextSessions({});
      setScheduleStale(false);
      setSessionWarning(false);
      setLocalReady(false);
      setUsingSavedData(false);
      setSavedAt(null);
      setOfflineEmpty(false);
    }

    if (!user || isAdmin) return;
    if (!isCurrentRun()) return;
    setUsingSavedData(false);
    setOfflineEmpty(false);
    setSessionWarning(false);

    const cached = await readClientResource<ProgramEnrollmentWithDetails[]>(user.id, clientReadKeys.programs);
    if (!isCurrentRun()) return;
    let nextRows = cached?.data ?? [];
    if (cached) {
      setRows(nextRows);
      setSavedAt(cached.saved_at);
    }
    setLocalReady(true);
    const localSessions = await readLocalNextProgramSessions(user.id, nextRows);
    if (!isCurrentRun()) return;
    setNextSessions(localSessions?.sessions ?? {});
    setScheduleStale(isOfflineDataStale(localSessions?.savedAt));

    try {
      const stored = await refreshClientPrograms(user.id);
      const fresh = stored.data;
      if (!isCurrentRun()) return;
      nextRows = fresh;
      setRows(fresh);
      if (!isCurrentRun()) return;
      setSavedAt(stored.saved_at);
      setUsingSavedData(false);
      setOfflineEmpty(false);
      const latestLocal = await readLocalNextProgramSessions(user.id, fresh);
      if (!isCurrentRun()) return;
      setNextSessions(latestLocal?.sessions ?? {});
      setScheduleStale(isOfflineDataStale(latestLocal?.savedAt));
    } catch {
      if (!isCurrentRun()) return;
      if (cached) setUsingSavedData(true);
      else setOfflineEmpty(true);
    }

    try {
      const sessions = await withOperationTimeout(
        getCanonicalNextProgramSessions(nextRows, user.id),
        DEFAULT_READ_TIMEOUT_MS,
        'program-next-sessions',
      );
      if (!isCurrentRun()) return;
      setNextSessions(sessions);
      setScheduleStale(false);
      setSessionWarning(false);
    } catch {
      if (!isCurrentRun()) return;
      const latestLocal = await readLocalNextProgramSessions(user.id, nextRows);
      if (!isCurrentRun()) return;
      setNextSessions(latestLocal?.sessions ?? {});
      setScheduleStale(isOfflineDataStale(latestLocal?.savedAt));
      setSessionWarning(!latestLocal && nextRows.some((item) => item.enrollment.status === 'active'));
    }
  }, [isAdmin, user]);

  useFocusEffect(useCallback(() => {
    void load();
    return () => {
      loadRunRef.current += 1;
    };
  }, [load]));

  const active = useMemo(() => rows.filter((item) => item.enrollment.status === 'active'), [rows]);
  const previous = useMemo(() => rows.filter((item) => item.enrollment.status !== 'active'), [rows]);
  const { memberTheme } = useMemberAppearance();
  const format = useMemo(() => resolveUcapsaFormat({ user, role, isAdmin, memberTheme, hasActivePrograms: active.length > 0 }), [memberTheme, active.length, isAdmin, role, user]);
  const premium = format.key === 'member';

  async function refresh() {
    setRefreshing(true);
    try { await load(); } finally { setRefreshing(false); }
  }

  if (!user) return <Redirect href="/auth/login" />;
  if (isAdmin) return <Redirect href="/admin-classes" />;

  return (
    <KeyboardAwareScreen
      backgroundColor={format.background}
      style={{ backgroundColor: format.background }}
      contentContainerStyle={[styles.screenContent, premium && styles.premiumContent, { backgroundColor: format.background }]}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={format.accent} />}
    >
      <UcapsaAmbientBackground format={format} variant="classes" />
      <CompactClassesHeader premium={premium} format={format} />
      <ContextualHelpTip tab="classes" userId={user.id} format={format} />

      {scheduleStale ? <OfflineDataNotice label="Actualiza los horarios: llevan más de 72 horas sin sincronizar" onRetry={() => void refresh()} premium={premium} /> : null}
      {usingSavedData ? <OfflineDataNotice savedAt={savedAt} onRetry={() => void refresh()} premium={premium} label="Mostrando clases guardadas" /> : null}

      {localReady && rows.length === 0 ? (
        <View style={[styles.emptyCard, { borderColor: format.cardBorder, backgroundColor: format.cardBackground }]}>
          <MaterialIcons name={offlineEmpty ? 'cloud-off' : 'school'} size={30} color={offlineEmpty ? format.accentDark : format.accent} />
          <Text style={[styles.sectionTitle, { color: format.cardText }]}>{offlineEmpty ? 'Clases aún no guardadas' : 'Sin clases activas'}</Text>
          <Text style={[styles.muted, { color: format.muted }]}>{offlineEmpty ? 'Conéctate una vez para guardar tus clases y asistencias en este dispositivo.' : 'Aquí verás tus clases después de inscribirte. ¿Te interesa entrenar con UCAPSA?'}</Text>
          {!offlineEmpty ? (
            <View style={{ gap: 9, width: '100%' }}>
              <Pressable accessibilityRole="button" onPress={() => router.push('/client/program-interest?program=puppy' as never)}
                style={[styles.secondaryButton, { backgroundColor: format.primaryButton, borderColor: format.primaryButton, minHeight: 54 }]}>
                <Text style={[styles.secondaryButtonText, { color: format.primaryButtonText }]}>Me interesa Puppy School</Text>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={() => router.push('/client/program-interest?program=comandos' as never)}
                style={[styles.secondaryButton, { backgroundColor: format.secondaryButton, borderColor: format.cardBorder, minHeight: 54 }]}>
                <Text style={[styles.secondaryButtonText, { color: format.secondaryButtonText }]}>Me interesa Comandos</Text>
              </Pressable>
            </View>
          ) : null}
          <Pressable accessibilityRole="button" accessibilityLabel={offlineEmpty ? 'Reintentar sincronización de clases' : 'Ver servicios'} style={[styles.secondaryButton, { borderColor: format.cardBorder, backgroundColor: format.secondaryButton }]} onPress={offlineEmpty ? () => void refresh() : () => router.push('/services' as never)}>
            <Text style={[styles.secondaryButtonText, { color: format.secondaryButtonText }]}>{offlineEmpty ? 'Reintentar' : 'Ver servicios'}</Text>
          </Pressable>
        </View>
      ) : null}

      {active.map((item) => (
        <ClassCard
          key={item.enrollment.id}
          item={item}
          nextSession={nextSessions[item.enrollment.id] ?? null}
          sessionUnavailable={sessionWarning}
          premium={premium}
          format={format}
        />
      ))}

      {previous.length > 0 ? (
        <View style={styles.historySection}>
          <Text style={[styles.sectionTitle, { color: format.text }]}>Anteriores</Text>
          {previous.map((item) => <ClassCard key={item.enrollment.id} item={item} nextSession={null} sessionUnavailable={false} compact premium={premium} format={format} />)}
        </View>
      ) : null}
    </KeyboardAwareScreen>
  );
}

function CompactClassesHeader({ premium, format }: { premium: boolean; format: ReturnType<typeof resolveUcapsaFormat> }) {
  return (
    <View style={styles.header}>
      <View style={[styles.headerIcon, { backgroundColor: format.accentSoft, borderColor: format.border }]}>
        <MaterialIcons name="school" size={25} color={format.accentDark} />
      </View>
      <View style={styles.headerCopy}>
        <Text style={[styles.headerTitle, { color: format.text }]}>Clases</Text>
        <Text style={[styles.headerSubtitle, { color: format.muted }]}>Tu programa y próximas sesiones</Text>
      </View>
    </View>
  );
}

function ClassCard({
  item,
  nextSession,
  sessionUnavailable,
  compact = false,
  premium,
  format,
}: {
  item: ProgramEnrollmentWithDetails;
  nextSession: ProgramNextSession | null;
  sessionUnavailable: boolean;
  compact?: boolean;
  premium: boolean;
  format: ReturnType<typeof resolveUcapsaFormat>;
}) {
  const attendanceCount = item.attendances.length;
  const unlimited = item.enrollment.access_mode === 'membership';
  const required = item.program.required_attendances;
  const remaining = !unlimited && required > 0 ? Math.max(0, required - attendanceCount) : null;
  const levelLabel = visibleLevelLabel(item);
  const statusLabel = getProgramStatusLabel(item.enrollment.status);
  const dogName = getProgramEnrollmentDogName(item);
  const classLabel = `${getProgramCodeLabel(item.program.code)}${levelLabel ? ` ${levelLabel}` : ''} con ${dogName}`;
  const detailRoute = `/client/class-detail?enrollmentId=${encodeURIComponent(item.enrollment.id)}` as never;

  if (compact) {
    return (
      <Pressable accessibilityRole="button" accessibilityLabel={`Abrir ${classLabel}`} style={[styles.historyCard, { borderColor: format.cardBorder, backgroundColor: format.cardBackground }]} onPress={() => router.push(detailRoute)}>
        <View style={[styles.historyIcon, { backgroundColor: format.pillBackground }]}>
          <MaterialIcons name={item.enrollment.status === 'completed' ? 'check-circle' : 'history'} size={19} color={format.pillText} />
        </View>
        <View style={styles.historyCopy}>
          <Text style={[styles.historyTitle, { color: format.cardText }]}>{getProgramCodeLabel(item.program.code)}{levelLabel ? ` · ${levelLabel}` : ''}</Text>
          <Text style={[styles.cardMeta, { color: format.muted }]}>{dogName} · {statusLabel} · {attendanceCount} asistencias</Text>
        </View>
        <MaterialIcons name="chevron-right" size={22} color={format.accentDark} />
      </Pressable>
    );
  }

  return (
    <View style={[styles.currentCard, { borderColor: format.cardBorder, backgroundColor: format.cardBackground }]}>
      <View style={styles.currentCardTop}>
        <View style={[styles.programIconLarge, { backgroundColor: format.pillBackground }]}>
          <MaterialIcons name="school" size={24} color={format.pillText} />
        </View>
        <View style={styles.programCopy}>
          <Text style={[styles.currentProgram, { color: format.cardText }]}>{getProgramCodeLabel(item.program.code)}{levelLabel ? ` ${levelLabel}` : ''}</Text>
          <Text style={[styles.currentDog, { color: format.muted }]}>Con {dogName}</Text>
        </View>
        {!unlimited && remaining != null ? (
          <View style={[styles.remainingBadge, { backgroundColor: format.accentSoft, borderColor: format.border }]}>
            <Text style={[styles.remainingNumber, { color: format.accentDark }]}>{remaining}</Text>
            <Text style={[styles.remainingText, { color: format.muted }]}>restantes</Text>
          </View>
        ) : unlimited ? (
          <View style={[styles.memberMark, { backgroundColor: ucapsaBrand.colors.premiumSurfaceAlt, borderColor: ucapsaBrand.colors.premiumBorder }]}>
            <MaterialIcons name="workspace-premium" size={19} color={ucapsaBrand.colors.premiumAction} />
          </View>
        ) : null}
      </View>

      <View style={[styles.nextSession, { borderColor: format.border, backgroundColor: format.surfaceAlt }]}>
        <View style={[styles.nextSessionIcon, { backgroundColor: format.pillBackground }]}>
          <MaterialIcons name="event" size={19} color={format.pillText} />
        </View>
        <View style={styles.sessionCopy}>
          <Text style={[styles.nextSessionLabel, { color: format.accentDark }]}>PRÓXIMA SESIÓN</Text>
          <Text style={[styles.nextClass, { color: format.cardText }]}>{nextClassLabel(nextSession, sessionUnavailable)}</Text>
          <Text style={[styles.scheduleText, { color: format.muted }]}>{scheduleLabel(item)}</Text>
        </View>
      </View>

      {!unlimited && required > 0 && (item.program.code === 'puppy' || item.program.code === 'comandos') ? (
        <TrainingAttendanceStamps code={item.program.code} attended={attendanceCount} required={required} />
      ) : null}
      <View style={styles.usageRow}>
        <Text style={[styles.usageValue, { color: format.cardText }]}>{attendanceCount}</Text>
        <Text style={[styles.usageLabel, { color: format.muted }]}>
          {unlimited ? 'asistencias · acceso ilimitado' : 'asistencias registradas'}
        </Text>
      </View>

      <Pressable accessibilityRole="button" accessibilityLabel={`Ver detalle de ${classLabel}`} style={[styles.detailButton, { backgroundColor: format.secondaryButton, borderColor: format.cardBorder }]} onPress={() => router.push(detailRoute)}>
        <Text style={[styles.detailButtonText, { color: format.secondaryButtonText }]}>Ver detalle</Text>
        <MaterialIcons name="arrow-forward" size={18} color={format.secondaryButtonText} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  screenContent: { position: 'relative' },
  premiumContent: { backgroundColor: ucapsaBrand.colors.premiumBackground },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 16, paddingHorizontal: 2 },
  headerIcon: { width: 48, height: 48, borderRadius: 17, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  headerCopy: { flex: 1, minWidth: 0 },
  headerTitle: { fontSize: 29, lineHeight: 34, fontWeight: '900', letterSpacing: -0.45 },
  headerSubtitle: { marginTop: 1, fontSize: 13, lineHeight: 18, fontWeight: '700' },
  currentCard: { gap: 12, borderRadius: 24, borderWidth: 1, padding: 14, marginBottom: 14 },
  currentCardTop: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  programIconLarge: { width: 48, height: 48, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  programCopy: { flex: 1, minWidth: 0 },
  currentProgram: { fontSize: 20, lineHeight: 24, fontWeight: '900', letterSpacing: -0.22 },
  currentDog: { fontSize: 13, lineHeight: 18, fontWeight: '800', marginTop: 1 },
  remainingBadge: { minWidth: 58, borderRadius: 15, borderWidth: 1, paddingHorizontal: 9, paddingVertical: 6, alignItems: 'center', justifyContent: 'center' },
  remainingNumber: { fontSize: 17, lineHeight: 20, fontWeight: '900' },
  remainingText: { fontSize: 9, lineHeight: 12, fontWeight: '800' },
  memberMark: { width: 44, height: 44, borderRadius: 15, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  nextSession: { flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 18, borderWidth: 1, padding: 12 },
  nextSessionIcon: { width: 40, height: 40, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  sessionCopy: { flex: 1, minWidth: 0 },
  nextSessionLabel: { fontSize: 10, lineHeight: 14, fontWeight: '900', letterSpacing: 0.8 },
  nextClass: { marginTop: 1, fontSize: 17, lineHeight: 21, fontWeight: '900' },
  scheduleText: { fontSize: 11, lineHeight: 16, fontWeight: '700', marginTop: 2 },
  usageRow: { flexDirection: 'row', alignItems: 'baseline', gap: 7 },
  usageValue: { fontSize: 26, lineHeight: 29, fontWeight: '900' },
  usageLabel: { flex: 1, fontSize: 12, lineHeight: 17, fontWeight: '800' },
  detailButton: { minHeight: 46, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderRadius: 15, borderWidth: 1, paddingHorizontal: 11 },
  detailButtonText: { fontSize: 12, lineHeight: 16, fontWeight: '900' },
  historySection: { marginTop: 3 },
  sectionTitle: { fontSize: 22, lineHeight: 27, fontWeight: '900', marginBottom: 10 },
  historyCard: { minHeight: 70, flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 18, borderWidth: 1, padding: 12, marginBottom: 8 },
  historyIcon: { width: 39, height: 39, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  historyCopy: { flex: 1, minWidth: 0 },
  historyTitle: { fontSize: 15, lineHeight: 19, fontWeight: '900' },
  cardMeta: { fontSize: 11, lineHeight: 16, fontWeight: '800', marginTop: 1 },
  muted: { fontSize: 13, lineHeight: 19, fontWeight: '700' },
  emptyCard: { gap: 9, alignItems: 'flex-start', borderRadius: 20, borderWidth: 1, padding: 16 },
  secondaryButton: { minHeight: 46, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center', borderRadius: 15, borderWidth: 1, paddingVertical: 10, marginTop: 2 },
  secondaryButtonText: { fontSize: 13, lineHeight: 18, fontWeight: '900' },
});