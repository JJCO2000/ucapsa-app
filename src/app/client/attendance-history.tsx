import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { Redirect, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';

import { KeyboardAwareScreen } from '../../components/ui/KeyboardAwareScreen';
import { OfflineDataNotice } from '../../components/ui/OfflineDataNotice';
import { resolveUcapsaFormat } from '../../constants/ucapsaFormats';
import { ucapsaBrand, withAlpha } from '../../constants/brand';
import { useSession } from '../../hooks/useSession';
import {
  getProgramCodeLabel,
  getProgramEnrollmentDogName,
  getProgramLevelDisplayLabel,
} from '../../services/programs.service';
import { readClientPrograms, refreshClientPrograms, subscribeClientPrograms } from '../../services/client-programs.repository';
import { isOfflineDataStale } from '../../utils/offline-freshness';
import { friendlyReadError } from '../../utils/async.utils';
import type { ProgramAttendance, ProgramEnrollmentWithDetails } from '../../types/app.types';

const monthNames = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

function dateLabel(value: string) {
  const date = new Date(`${value.slice(0, 10)}T12:00:00`);
  if (Number.isNaN(date.getTime())) return value;
  return `${String(date.getDate()).padStart(2, '0')} ${monthNames[date.getMonth()]} ${date.getFullYear()}`;
}

function programContext(item: ProgramEnrollmentWithDetails) {
  const level = getProgramLevelDisplayLabel(item.program.code, item.enrollment.program_level);
  const program = level ? `${item.program.name} ${level}` : item.program.name;
  const dog = getProgramEnrollmentDogName(item);
  return `${program} · ${dog}`;
}

type AttendanceEntry = {
  attendance: ProgramAttendance;
  item: ProgramEnrollmentWithDetails;
};

export default function AttendanceHistoryScreen() {
  const { enrollmentId } = useLocalSearchParams<{ enrollmentId?: string }>();
  const { user, role, isAdmin } = useSession();
  const [storedRows, setRows] = useState<ProgramEnrollmentWithDetails[]>([]);
  const [loadedForUserId, setLoadedForUserId] = useState<string | null>(null);
  const loadRunRef = useRef(0);
  const activeUserIdRef = useRef(user?.id ?? null);
  activeUserIdRef.current = user?.id ?? null;
  // Hide even cached rows synchronously when the signed-in account changes.
  const rows = loadedForUserId === user?.id ? storedRows : [];
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);

  const item = useMemo(
    () => enrollmentId ? rows.find((row) => row.enrollment.id === enrollmentId) ?? null : null,
    [enrollmentId, rows],
  );
  const hasActivePrograms = rows.some((row) => row.enrollment.status === 'active');
  const format = useMemo(
    () => resolveUcapsaFormat({ user, role, isAdmin, hasActivePrograms }),
    [hasActivePrograms, isAdmin, role, user],
  );
  const premium = format.key === 'member';

  const load = useCallback(async () => {
    const runId = ++loadRunRef.current;
    const userId = user?.id;
    if (!userId || isAdmin) return;
    const isCurrentRun = () => loadRunRef.current === runId
      && activeUserIdRef.current === userId;
    setError(null);
    setLoading(true);

    const cached = await readClientPrograms(userId);
    if (!isCurrentRun()) return;
    if (cached) {
      setRows(cached.data);
      setLoadedForUserId(userId);
      setSavedAt(cached.saved_at);
      setLoading(false);
    }

    try {
      const snapshot = await refreshClientPrograms(userId);
      if (!isCurrentRun()) return;
      setRows(snapshot.data);
      setLoadedForUserId(userId);
      setSavedAt(snapshot.saved_at);
    } catch {
      if (!isCurrentRun()) return;
      if (!cached) setError(friendlyReadError('No se pudieron cargar tus asistencias.'));
    } finally {
      if (isCurrentRun()) setLoading(false);
    }
  }, [isAdmin, user?.id]);

  useFocusEffect(useCallback(() => {
    const userId = user?.id;
    if (!userId || isAdmin) return;
    let active = true;
    const stop = subscribeClientPrograms(userId, snapshot => {
      if (!active || activeUserIdRef.current !== userId) return;
      loadRunRef.current += 1; // committed publication wins over older local reads
      setRows(snapshot.data);
      setLoadedForUserId(userId);
      setSavedAt(snapshot.saved_at);
      setLoading(false);
      setError(null);
    });
    void load();
    return () => { active = false; loadRunRef.current += 1; stop(); };
  }, [load, isAdmin, user?.id]));

  const attendances = useMemo<AttendanceEntry[]>(() => {
    const sourceRows = enrollmentId ? (item ? [item] : []) : rows;
    return sourceRows
      .flatMap((row) => row.attendances.map((attendance) => ({ attendance, item: row })))
      .sort((a, b) => b.attendance.attendance_date.localeCompare(a.attendance.attendance_date));
  }, [enrollmentId, item, rows]);

  async function refresh() {
    setRefreshing(true);
    try { await load(); } finally { setRefreshing(false); }
  }

  if (!user) return <Redirect href="/auth/login" />;
  if (isAdmin) return <Redirect href="/admin-classes" />;

  const aggregate = !enrollmentId;

  return (
    <KeyboardAwareScreen
      backgroundColor={format.background}
      style={{ backgroundColor: format.background }}
      contentContainerStyle={premium ? styles.premiumContent : undefined}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={format.accent} />}
    >
      {loadedForUserId === user.id && isOfflineDataStale(savedAt) ? <OfflineDataNotice savedAt={savedAt} onRetry={() => void refresh()} premium={premium} label="Asistencias sin actualizar durante 72 horas o más" /> : null}
      {loading && loadedForUserId !== user.id ? <View style={styles.loading}><ActivityIndicator color={format.accent} /><Text style={[styles.muted, { color: format.muted }]}>Cargando...</Text></View> : null}
      {error && loadedForUserId !== user.id ? <View style={[styles.errorBox, { borderColor: premium ? withAlpha(ucapsaBrand.colors.gold, 0.35) : ucapsaBrand.colors.dangerBorder, backgroundColor: premium ? ucapsaBrand.colors.premiumSurface : ucapsaBrand.colors.dangerSoft }]}><Text style={[styles.errorTitle, { color: premium ? ucapsaBrand.colors.premiumAction : ucapsaBrand.colors.danger }]}>No se pudo cargar</Text><Text style={[styles.muted, { color: format.muted }]}>{error}</Text><Pressable style={[styles.retryButton, { borderColor: format.cardBorder, backgroundColor: format.secondaryButton }]} onPress={() => void refresh()}><Text style={[styles.retryText, { color: format.secondaryButtonText }]}>Reintentar</Text></Pressable></View> : null}

      {loadedForUserId === user.id && enrollmentId && !item ? <View style={styles.empty}><Text style={[styles.title, { color: format.text }]}>Clase no encontrada</Text></View> : null}

      {loadedForUserId === user.id && (aggregate || item) ? (
        <>
          <Text style={[styles.kicker, { color: premium ? ucapsaBrand.colors.premiumAction : format.accentDark }]}>{aggregate ? 'TU UCAPSA' : getProgramCodeLabel(item?.program.code ?? 'puppy')}</Text>
          <Text style={[styles.title, { color: format.text }]}>{aggregate ? 'Historial de asistencias' : 'Asistencias'}</Text>
          <Text style={[styles.subtitle, { color: format.muted }]}>{attendances.length} {attendances.length === 1 ? 'asistencia registrada' : 'asistencias registradas'} en UCAPSA.</Text>

          <View style={[styles.list, { borderColor: format.cardBorder, backgroundColor: format.cardBackground }]}>
            {attendances.length === 0 ? (
              <Text style={[styles.muted, { color: format.muted }]}>Todavía no hay asistencias registradas.</Text>
            ) : attendances.map(({ attendance, item: attendanceItem }) => (
              <View key={attendance.id} style={[styles.row, premium && styles.rowPremium]}>
                <MaterialIcons name="check-circle" size={20} color={premium ? ucapsaBrand.colors.gold : ucapsaBrand.colors.success} />
                <View style={{ flex: 1 }}>
                  <Text style={[styles.date, { color: format.cardText }]}>{dateLabel(attendance.attendance_date)}</Text>
                  {aggregate ? <Text style={[styles.context, { color: format.cardText }]}>{programContext(attendanceItem)}</Text> : null}
                  <Text style={[styles.muted, { color: format.muted }]}>{attendance.source === 'qr_client' ? 'Registrada con QR' : 'Registro UCAPSA'}</Text>
                  {attendance.notes ? <Text style={[styles.note, { color: format.cardText }]}>{attendance.notes}</Text> : null}
                </View>
              </View>
            ))}
          </View>
        </>
      ) : null}
    </KeyboardAwareScreen>
  );
}

const styles = StyleSheet.create({
  premiumContent: { backgroundColor: ucapsaBrand.colors.premiumBackground },
  loading: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 20 },
  kicker: { fontSize: 12, fontWeight: '900', textTransform: 'uppercase' },
  title: { fontSize: 28, fontWeight: '900' },
  subtitle: { fontSize: 13, fontWeight: '700', marginBottom: 16 },
  muted: { fontSize: 13, lineHeight: 19, fontWeight: '700' },
  empty: { paddingVertical: 24 },
  errorBox: { gap: 7, borderRadius: 18, borderWidth: 1, padding: 15 },
  errorTitle: { fontSize: 16, fontWeight: '900' },
  retryButton: { alignSelf: 'flex-start', borderRadius: 14, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 10 },
  retryText: { fontSize: 12, fontWeight: '900' },
  list: { borderRadius: 20, borderWidth: 1, padding: 15 },
  row: { flexDirection: 'row', gap: 10, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: ucapsaBrand.colors.premiumMuted },
  rowPremium: { borderBottomColor: withAlpha(ucapsaBrand.colors.gold, 0.16) },
  date: { fontSize: 14, fontWeight: '900' },
  context: { fontSize: 13, lineHeight: 18, fontWeight: '800', marginTop: 2 },
  note: { fontSize: 12, lineHeight: 18, marginTop: 4 },
});
