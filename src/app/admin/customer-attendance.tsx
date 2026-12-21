import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Calendar } from 'react-native-calendars';

import { KeyboardAwareModal } from '../../components/ui/KeyboardAwareModal';
import { AdminCustomerContextHeader, adminCustomerDisplayName } from '../../components/domain/AdminCustomerContextHeader';
import { KeyboardAwareScreen } from '../../components/ui/KeyboardAwareScreen';
import { ucapsaBrand } from '../../constants/brand';
import { showStaffDialog } from '../../utils/staff-dialog';
import { devWarn } from '../../lib/client-diagnostics';
import { useAdminCustomerDetail } from '../../hooks/useAdminCustomerDetail';
import { useVerifiedStaffRead } from '../../hooks/useVerifiedStaffRead';
import { useSession } from '../../hooks/useSession';
import { OfflineDataNotice } from '../../components/ui/OfflineDataNotice';
import { isOfflineDataStale } from '../../utils/offline-freshness';
import {
  correctProgramAttendance,
  deleteProgramAttendance,
  formatProgramScheduleDisplayLabel,
  getProgramLevelLabel,
  getProgramScheduleTimeline,
  getProgramSessionScheduleMap,
  getProgramSchedulesForDate,
  registerProgramAttendance,
} from '../../services/programs.service';
import type { ProgramAttendance, ProgramSchedule } from '../../types/app.types';

function todayKey() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function formatDate(value: string) {
  if (!value) return 'Sin fecha';
  const date = new Date(`${value.slice(0, 10)}T12:00:00`);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString('es-MX', { day: '2-digit', month: 'short', year: 'numeric' });
}

type EditState = {
  attendance: ProgramAttendance | null;
  enrollment: import('../../services/admin-customer.service').AdminCustomerReadRecord['enrollments'][number] | null;
  date: string;
  scheduleId: string;
  notes: string;
};

const emptyEdit: EditState = { attendance: null, enrollment: null, date: todayKey(), scheduleId: '', notes: '' };

export default function CustomerAttendanceScreen() {
  const params = useLocalSearchParams<{ userId?: string; enrollmentId?: string }>();
  const userId = typeof params.userId === 'string' ? params.userId.trim() : '';
  const initialEnrollmentId = typeof params.enrollmentId === 'string' ? params.enrollmentId.trim() : '';
  const { user, role, isAdmin } = useSession();
  const dossier = useAdminCustomerDetail(userId);
  const record = dossier.record;
  const validEnrollment = !initialEnrollmentId || record?.enrollments.some(item => item.enrollment.id === initialEnrollmentId);
  const recordKey = JSON.stringify([user?.id, role, userId, initialEnrollmentId]);
  const activeRecordKeyRef = useRef(recordKey);
  activeRecordKeyRef.current = recordKey;
  const saveRunRef = useRef(0);
  const sessionIds = [...new Set(record?.enrollments.flatMap(item => item.attendances.map(row => row.session_id).filter(Boolean) as string[]) ?? [])].sort();
  const sessionKey = JSON.stringify(sessionIds);
  const fetchContext = useCallback(async (token: string) => {
    const [schedules, sessionScheduleById] = await Promise.all([
      getProgramScheduleTimeline(token), getProgramSessionScheduleMap(JSON.parse(sessionKey) as string[], token),
    ]);
    return { schedules, sessionScheduleById };
  }, [sessionKey]);
  const context = useVerifiedStaffRead('admin-customer-attendance-context', JSON.stringify([userId, sessionKey]), Boolean(isAdmin && record && validEnrollment), fetchContext);
  const schedules = context.data?.schedules ?? [];
  const sessionScheduleById = context.data?.sessionScheduleById ?? {};
  const loading = dossier.loading;
  const error = dossier.error || (!userId ? 'Falta seleccionar el cliente.' : record && !validEnrollment ? 'La inscripción no pertenece al cliente.' : '');
  const canWrite = dossier.canWrite && context.canWrite && Boolean(validEnrollment);
  const writeRef = useRef(canWrite);
  writeRef.current = canWrite;
  const load = dossier.refresh;
  const [selectedEnrollmentId, setSelectedEnrollmentId] = useState(initialEnrollmentId);
  const [edit, setEdit] = useState<EditState>(emptyEdit);
  const [modalOpen, setModalOpen] = useState(false);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [visibleCount, setVisibleCount] = useState(8);
  const [saving, setSaving] = useState(false);
  useFocusEffect(useCallback(() => {
    saveRunRef.current += 1;
    setSelectedEnrollmentId(initialEnrollmentId);
    setEdit(emptyEdit);
    setModalOpen(false);
    setCalendarOpen(false);
    return () => { saveRunRef.current += 1; };
  }, [recordKey, initialEnrollmentId]));
  useEffect(() => {
    if (!canWrite) setModalOpen(false);
  }, [canWrite]);

  const selectedEnrollment = useMemo(() => record?.enrollments.find(
    (item) => item.enrollment.id === selectedEnrollmentId,
  ) ?? (!initialEnrollmentId ? record?.enrollments[0] ?? null : null), [record, selectedEnrollmentId, initialEnrollmentId]);
  const attendanceRows = useMemo(() => selectedEnrollment ? [...selectedEnrollment.attendances].sort((a, b) => b.attendance_date.localeCompare(a.attendance_date)) : [], [selectedEnrollment]);

  const validSchedules = useMemo(() => {
    if (!edit.enrollment) return [] as ProgramSchedule[];
    const sameProgram = schedules
      .filter((schedule) => schedule.program_id === edit.enrollment?.program.id)
      .map((schedule) => ({ ...schedule, is_active: true }));
    return getProgramSchedulesForDate(sameProgram, edit.date);
  }, [edit.date, edit.enrollment, schedules]);

  useEffect(() => {
    if (!modalOpen) return;
    if (validSchedules.some((schedule) => schedule.id === edit.scheduleId)) return;
    const preferred = validSchedules.find((schedule) => schedule.id === edit.enrollment?.enrollment.schedule_id) ?? validSchedules[0];
    setEdit((current) => ({ ...current, scheduleId: preferred?.id ?? '' }));
  }, [edit.enrollment, edit.scheduleId, modalOpen, validSchedules]);

  function openNew() {
    if ((!writeRef.current || !context.isCurrentWrite()) || !selectedEnrollment || loading || saving || error || selectedEnrollment.enrollment.user_id !== userId) return;
    setEdit({ attendance: null, enrollment: selectedEnrollment, date: todayKey(), scheduleId: selectedEnrollment.enrollment.schedule_id, notes: '' });
    setCalendarOpen(false);
    setModalOpen(true);
  }

  function openCorrection(attendance: ProgramAttendance) {
    if ((!writeRef.current || !context.isCurrentWrite()) || !selectedEnrollment || loading || saving || error || selectedEnrollment.enrollment.user_id !== userId) return;
    setEdit({
      attendance,
      enrollment: selectedEnrollment,
      date: attendance.attendance_date.slice(0, 10),
      scheduleId: attendance.session_id ? sessionScheduleById[attendance.session_id] || selectedEnrollment.enrollment.schedule_id : selectedEnrollment.enrollment.schedule_id,
      notes: attendance.notes ?? '',
    });
    setCalendarOpen(false);
    setModalOpen(true);
  }

  async function saveAttendance() {
    if ((!writeRef.current || !context.isCurrentWrite()) || !record || loading || saving || error || !edit.enrollment
        || edit.enrollment.enrollment.user_id !== userId
        || !record.enrollments.some((item) => item.enrollment.id === edit.enrollment?.enrollment.id)) return;
    if (!edit.scheduleId || !validSchedules.some((schedule) => schedule.id === edit.scheduleId)) {
      showStaffDialog('Falta clase', 'Selecciona una fecha y horario reales.');
      return;
    }
    const boundRecordKey = recordKey;
    const saveRunId = ++saveRunRef.current;
    const isCurrentSave = () => saveRunRef.current === saveRunId && activeRecordKeyRef.current === boundRecordKey;
    try {
      setSaving(true);
      if (edit.attendance) {
        await correctProgramAttendance({ attendanceId: edit.attendance.id, attendanceDate: edit.date, scheduleId: edit.scheduleId, notes: edit.notes });
      } else {
        await registerProgramAttendance({ enrollmentId: edit.enrollment.enrollment.id, attendanceDate: edit.date, scheduleId: edit.scheduleId, notes: edit.notes });
      }
      if (!isCurrentSave()) return;
      setModalOpen(false);
      await load();
      if (isCurrentSave()) showStaffDialog(edit.attendance ? 'Asistencia corregida' : 'Asistencia registrada', 'El historial y el avance quedaron actualizados.');
    } catch (cause) {
      if (!isCurrentSave()) return;
      devWarn('admin-customer-attendance: operation failed', cause);
      showStaffDialog('No se pudo guardar', cause instanceof Error ? cause.message : 'Intenta de nuevo.');
    } finally {
      if (isCurrentSave()) setSaving(false);
    }
  }

  function removeAttendance(attendance: ProgramAttendance) {
    if ((!writeRef.current || !context.isCurrentWrite()) || !selectedEnrollment || loading || saving || error || selectedEnrollment.enrollment.user_id !== userId) return;
    if (!selectedEnrollment.attendances.some((item) => item.id === attendance.id)) return;
    const boundRecordKey = recordKey;
    const boundEnrollmentId = selectedEnrollment.enrollment.id;
    showStaffDialog('Eliminar asistencia', 'Se eliminara este registro real y el avance se recalculara.', [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Eliminar', style: 'destructive', onPress: async () => {
        if (activeRecordKeyRef.current !== boundRecordKey || (!writeRef.current || !context.isCurrentWrite())) return;
        const saveRunId = ++saveRunRef.current;
        const isCurrentSave = () => saveRunRef.current === saveRunId && activeRecordKeyRef.current === boundRecordKey;
        try {
          setSaving(true);
          await deleteProgramAttendance(attendance.id, boundEnrollmentId);
          if (!isCurrentSave()) return;
          await load();
        } catch (cause) {
          if (!isCurrentSave()) return;
          devWarn('admin-customer-attendance: operation failed', cause);
          showStaffDialog('No se pudo eliminar', cause instanceof Error ? cause.message : 'Intenta de nuevo.');
        } finally {
          if (isCurrentSave()) setSaving(false);
        }
      } },
    ]);
  }

  return (
    <KeyboardAwareScreen>
      <AdminCustomerContextHeader customerName={adminCustomerDisplayName(record?.profile)} section="Asistencias" subtitle="Registra, corrige o elimina asistencias reales sin tocar contadores." member={record?.membership?.status === 'active'} onBack={() => router.back()} />

      {dossier.cached ? <OfflineDataNotice label={isOfflineDataStale(dossier.savedAt) ? 'Asistencias guardadas hace más de 72 h' : 'Asistencias guardadas'} onRetry={() => void load()} /> : null}
      {record && !canWrite ? <Text style={styles.muted}>Consulta disponible. Actualiza con conexión para registrar o corregir asistencias.</Text> : null}
      {loading ? <View style={styles.loading}><ActivityIndicator color={ucapsaBrand.colors.red} /><Text style={styles.muted}>Cargando...</Text></View> : null}
      {error ? <View style={styles.empty}><Text accessibilityRole="alert" style={styles.muted}>{error}</Text><Pressable onPress={() => void load()}><Text style={styles.emptyTitle}>Reintentar</Text></Pressable></View> : null}

      {record && !loading && !error && record.enrollments.length > 1 ? (
        <View style={styles.programChooser}>
          {record.enrollments.map((item) => (
            <Pressable key={item.enrollment.id} style={[styles.programButton, selectedEnrollment?.enrollment.id === item.enrollment.id && styles.programButtonActive]} onPress={() => { setSelectedEnrollmentId(item.enrollment.id); setVisibleCount(8); }}>
              <Text style={[styles.programText, selectedEnrollment?.enrollment.id === item.enrollment.id && styles.programTextActive]}>{item.program.name}{item.program.code === 'comandos' ? ` ${getProgramLevelLabel(item.enrollment.program_level)}` : ''}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}

      {selectedEnrollment && !loading && !error ? (
        <View style={styles.summary}>
          <View><Text style={styles.summaryTitle}>{selectedEnrollment.program.name}</Text><Text style={styles.muted}>{selectedEnrollment.enrollment.access_mode === 'membership' ? `${selectedEnrollment.enrollment.attendances_count} asistencias · socio sin límite` : `${selectedEnrollment.enrollment.attendances_count} de ${selectedEnrollment.program.required_attendances} contabilizadas`}</Text>
            {selectedEnrollment.enrollment.attendances_count > attendanceRows.length ? (
              <Text style={styles.muted}>{selectedEnrollment.enrollment.attendances_count - attendanceRows.length} asistencias de historial sin fecha individual</Text>
            ) : null}</View>
          <Pressable disabled={!canWrite} style={styles.addButton} onPress={openNew}><MaterialIcons name="add" size={19} color={ucapsaBrand.colors.surface} /><Text style={styles.addText}>Registrar</Text></Pressable>
        </View>
      ) : null}

      {!loading && !error && !selectedEnrollment ? <View style={styles.empty}><Text style={styles.emptyTitle}>Sin clases</Text><Text style={styles.muted}>El cliente no tiene inscripciones.</Text></View> : null}

      {selectedEnrollment && !loading && !error && attendanceRows.length === 0 ? <View style={styles.empty}><Text style={styles.emptyTitle}>Sin asistencias con fecha</Text><Text style={styles.muted}>{selectedEnrollment.enrollment.attendances_count > 0 ? 'La inscripción tiene asistencias históricas reconocidas sin fecha individual.' : 'Usa Registrar para agregar la primera asistencia real.'}</Text></View> : null}

      {selectedEnrollment && !loading && !error ? (
        <View style={styles.list}>
          {attendanceRows.slice(0, visibleCount).map((attendance, index) => (
            <View key={attendance.id} style={[styles.row, index === Math.min(attendanceRows.length, visibleCount) - 1 && styles.rowLast]}>
              <View style={{ flex: 1 }}>
                <Text style={styles.rowTitle}>{formatDate(attendance.attendance_date)}</Text>
                <Text style={styles.rowMeta}>{attendance.source === 'qr_client' ? `QR cliente${attendance.outside_window ? ' - Fuera de horario' : ''}` : attendance.source === 'admin_manual' ? 'Manual admin' : 'Historico'}</Text>
                {attendance.notes ? <Text style={styles.rowMeta}>{attendance.notes}</Text> : null}
              </View>
              <View style={styles.rowActions}>
                <Pressable disabled={!canWrite} style={styles.smallButton} onPress={() => openCorrection(attendance)}><Text style={styles.smallButtonText}>Corregir</Text></Pressable>
                <Pressable disabled={!canWrite} style={styles.deleteButton} onPress={() => removeAttendance(attendance)}><Text style={styles.deleteText}>Eliminar</Text></Pressable>
              </View>
            </View>
          ))}
        </View>
      ) : null}

      {!loading && !error && attendanceRows.length > visibleCount ? <Pressable style={styles.moreButton} onPress={() => setVisibleCount((value) => value + 8)}><Text style={styles.moreText}>Ver 8 mas</Text></Pressable> : null}

      <KeyboardAwareModal visible={modalOpen && canWrite && !!record && !loading && !error} onClose={() => setModalOpen(false)}>
        <Text style={styles.modalCustomerName}>{adminCustomerDisplayName(record?.profile)}</Text>
        <Text style={styles.modalKicker}>Asistencia manual</Text>
        <Text style={styles.modalTitle}>{edit.attendance ? 'Corregir asistencia' : 'Registrar asistencia'}</Text>

        <Text style={styles.label}>Fecha de clase</Text>
        <Pressable style={styles.dateButton} onPress={() => setCalendarOpen((value) => !value)}><Text style={styles.dateText}>{formatDate(edit.date)}</Text><MaterialIcons name="event" size={20} color={ucapsaBrand.colors.redDark} /></Pressable>
        {calendarOpen ? <Calendar current={edit.date} markedDates={{ [edit.date]: { selected: true, selectedColor: ucapsaBrand.colors.red } }} onDayPress={(day) => { setEdit((current) => ({ ...current, date: day.dateString, scheduleId: '' })); setCalendarOpen(false); }} theme={{ todayTextColor: ucapsaBrand.colors.red, arrowColor: ucapsaBrand.colors.red }} /> : null}

        <Text style={styles.label}>Clase y horario real</Text>
        <View style={styles.scheduleList}>
          {validSchedules.map((schedule) => <Pressable key={schedule.id} style={[styles.scheduleButton, edit.scheduleId === schedule.id && styles.scheduleButtonActive]} onPress={() => setEdit((current) => ({ ...current, scheduleId: schedule.id }))}><Text style={[styles.scheduleText, edit.scheduleId === schedule.id && styles.scheduleTextActive]}>{formatProgramScheduleDisplayLabel(schedule, edit.enrollment?.program)}</Text></Pressable>)}
          {validSchedules.length === 0 ? <Text style={styles.muted}>No hay una clase real para esa fecha.</Text> : null}
        </View>

        <Text style={styles.label}>Nota</Text>
        <TextInput value={edit.notes} onChangeText={(notes) => setEdit((current) => ({ ...current, notes }))} placeholder="Nota opcional" multiline style={[styles.input, styles.textArea]} />

        <Pressable disabled={saving || !edit.scheduleId} style={[styles.primary, (!edit.scheduleId || saving) && styles.disabled]} onPress={saveAttendance}><Text style={styles.primaryText}>{saving ? 'Guardando...' : edit.attendance ? 'Guardar correccion' : 'Registrar asistencia'}</Text></Pressable>
        <Pressable disabled={saving} style={styles.secondary} onPress={() => setModalOpen(false)}><Text style={styles.secondaryText}>Cancelar</Text></Pressable>
      </KeyboardAwareModal>
    </KeyboardAwareScreen>
  );
}

const styles = StyleSheet.create({
  header: { marginBottom: 16 },
  kicker: { color: ucapsaBrand.colors.redDark, fontSize: 12, fontWeight: '900', textTransform: 'uppercase' },
  title: { color: ucapsaBrand.colors.text, fontSize: 28, fontWeight: '900' },
  subtitle: { color: ucapsaBrand.colors.muted, fontSize: 13, lineHeight: 19, marginTop: 4, fontWeight: '700' },
  loading: { flexDirection: 'row', gap: 10, alignItems: 'center', paddingVertical: 12 },
  muted: { color: ucapsaBrand.colors.muted, fontSize: 12, lineHeight: 18, fontWeight: '700' },
  programChooser: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  programButton: { borderRadius: 14, borderWidth: 1, borderColor: ucapsaBrand.colors.border, backgroundColor: ucapsaBrand.colors.surface, paddingHorizontal: 12, paddingVertical: 9 },
  programButtonActive: { backgroundColor: ucapsaBrand.colors.red, borderColor: ucapsaBrand.colors.red },
  programText: { color: ucapsaBrand.colors.text, fontSize: 12, fontWeight: '900' },
  programTextActive: { color: ucapsaBrand.colors.surface },
  summary: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 18, borderWidth: 1, borderColor: ucapsaBrand.colors.border, backgroundColor: ucapsaBrand.colors.surface, padding: 14, marginBottom: 12 },
  summaryTitle: { color: ucapsaBrand.colors.text, fontSize: 17, fontWeight: '900' },
  addButton: { marginLeft: 'auto', flexDirection: 'row', gap: 5, alignItems: 'center', borderRadius: 14, backgroundColor: ucapsaBrand.colors.red, paddingHorizontal: 12, paddingVertical: 10 },
  addText: { color: ucapsaBrand.colors.surface, fontSize: 12, fontWeight: '900' },
  empty: { alignItems: 'center', gap: 7, paddingVertical: 30 },
  emptyTitle: { color: ucapsaBrand.colors.text, fontSize: 18, fontWeight: '900' },
  list: { borderRadius: 18, borderWidth: 1, borderColor: ucapsaBrand.colors.border, backgroundColor: ucapsaBrand.colors.surface, overflow: 'hidden' },
  row: { flexDirection: 'row', gap: 10, alignItems: 'center', padding: 13, borderBottomWidth: 1, borderBottomColor: ucapsaBrand.colors.premiumMuted },
  rowLast: { borderBottomWidth: 0 },
  rowTitle: { color: ucapsaBrand.colors.text, fontSize: 14, fontWeight: '900' },
  rowMeta: { color: ucapsaBrand.colors.muted, fontSize: 11, lineHeight: 16, marginTop: 2 },
  rowActions: { gap: 6 },
  smallButton: { borderRadius: 11, backgroundColor: ucapsaBrand.colors.redSoft, paddingHorizontal: 10, paddingVertical: 7 },
  smallButtonText: { color: ucapsaBrand.colors.redDark, fontSize: 11, fontWeight: '900' },
  deleteButton: { borderRadius: 11, borderWidth: 1, borderColor: ucapsaBrand.colors.redBorder, paddingHorizontal: 10, paddingVertical: 7 },
  deleteText: { color: ucapsaBrand.colors.redDark, fontSize: 11, fontWeight: '900' },
  moreButton: { alignItems: 'center', paddingVertical: 12 },
  moreText: { color: ucapsaBrand.colors.redDark, fontSize: 13, fontWeight: '900' },
  modalKicker: { color: ucapsaBrand.colors.redDark, fontSize: 12, fontWeight: '900', textTransform: 'uppercase' },
  modalTitle: { color: ucapsaBrand.colors.text, fontSize: 24, fontWeight: '900', marginBottom: 12 },
  label: { color: ucapsaBrand.colors.text, fontSize: 12, fontWeight: '900', marginTop: 8, marginBottom: 5 },
  dateButton: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderRadius: 14, backgroundColor: ucapsaBrand.colors.surface, padding: 12 },
  dateText: { color: ucapsaBrand.colors.text, fontSize: 13, fontWeight: '900' },
  scheduleList: { gap: 7 },
  scheduleButton: { borderRadius: 13, backgroundColor: ucapsaBrand.colors.surface, borderWidth: 1, borderColor: ucapsaBrand.colors.redBorder, padding: 11 },
  scheduleButtonActive: { backgroundColor: ucapsaBrand.colors.redSoft, borderColor: ucapsaBrand.colors.red },
  scheduleText: { color: ucapsaBrand.colors.text, fontSize: 12, fontWeight: '800' },
  scheduleTextActive: { color: ucapsaBrand.colors.redDark },
  input: { borderRadius: 14, backgroundColor: ucapsaBrand.colors.surface, paddingHorizontal: 12, paddingVertical: 11, color: ucapsaBrand.colors.text },
  textArea: { minHeight: 84, textAlignVertical: 'top' },
  primary: { marginTop: 12, borderRadius: 14, backgroundColor: ucapsaBrand.colors.red, alignItems: 'center', paddingVertical: 13 },
  primaryText: { color: ucapsaBrand.colors.surface, fontSize: 13, fontWeight: '900' },
  secondary: { marginTop: 8, borderRadius: 14, borderWidth: 1, borderColor: ucapsaBrand.colors.redBorder, alignItems: 'center', paddingVertical: 12 },
  secondaryText: { color: ucapsaBrand.colors.redDark, fontSize: 13, fontWeight: '900' },
  disabled: { opacity: 0.5 },
  modalCustomerName: { color: ucapsaBrand.colors.redDark, fontSize: 13, fontWeight: '900', marginBottom: 6 },
});

