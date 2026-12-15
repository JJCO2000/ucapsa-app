import { useEffect, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import { ucapsaBrand } from '../../../src/constants/brand';
import { readHomeCache, type HomeReadCache } from '../../../src/services/home-cache.service';
import { readAttendanceOutboxStrict, subscribeAttendanceOutbox, type PendingAttendanceOperation } from '../../../src/services/attendance-outbox.service';
import { Screen } from '../../../src/components/ui/Screen';
import { LocalCustomerReadSections, type RestrictedSection } from './LocalCustomerReadSections';
import { readClientPrograms, subscribeClientPrograms } from '../../../src/services/client-programs.repository';
import { getCachedMyMemberVisits, subscribeMyMemberVisits } from '../../../src/services/client-activity.service';
import { isOfflineDataStale, OFFLINE_STALE_AFTER_MS } from '../../../src/utils/offline-freshness';

// Restricted account shell: local-only read sections and dedicated deferred attendance capture.
export function LocalCustomerReadShell({ userId, onRetry, onSignOut, onAttendance }: {
  userId: string; onRetry: () => void; onSignOut: () => Promise<void>; onAttendance?: () => void;
}) {
  const [cache, setCache] = useState<HomeReadCache | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState(false);
  const [now, setNow] = useState(Date.now);
  const [outbox, setOutbox] = useState<PendingAttendanceOperation[] | null>(null);
  const [outboxError, setOutboxError] = useState(false);
  const [programSnapshot, setProgramSnapshot] = useState<Awaited<ReturnType<typeof readClientPrograms>>>(null);
  const [visitSnapshot, setVisitSnapshot] = useState<Awaited<ReturnType<typeof getCachedMyMemberVisits>>>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [section,setSection] = useState<RestrictedSection>('account');
  useEffect(() => {
    let active = true;
    void readHomeCache(userId).then(record => { if (active) setCache(record?.scope === userId ? record : null); });
    let programsPublished = false, visitsPublished = false, outboxPublished = false;
    const stopPrograms = subscribeClientPrograms(userId, snapshot => { if (active) { programsPublished = true; setProgramSnapshot(snapshot); } });
    const stopVisits = subscribeMyMemberVisits(userId, snapshot => { if (active) { visitsPublished = true; setVisitSnapshot(snapshot); } });
    const stopOutbox = subscribeAttendanceOutbox(userId, items => { if (active) { outboxPublished = true; setOutbox(items); setOutboxError(false); } });
    void readClientPrograms(userId).then(snapshot => { if (active && !programsPublished) setProgramSnapshot(snapshot); });
    void getCachedMyMemberVisits(userId).then(snapshot => { if (active && !visitsPublished) setVisitSnapshot(snapshot); });
    void readAttendanceOutboxStrict(userId).then(items => { if (active && !outboxPublished) setOutbox(items); }).catch(() => { if (active && !outboxPublished) setOutboxError(true); });
    return () => { active = false; stopPrograms(); stopVisits(); stopOutbox(); };
  }, [userId]);
  const localPrograms = programSnapshot?.scope === userId ? programSnapshot : null;
  const localVisits = visitSnapshot?.scope === userId ? visitSnapshot : null;
  const programs = localPrograms ? localPrograms.data.map(row => ({
    enrollment_id: row.enrollment.id, program_code: row.program.code,
    attendances_count: row.attendances.length, required_attendances: row.program.required_attendances,
  })) : cache?.scope === userId && Array.isArray(cache.programs?.data)
    ? cache.programs.data.filter(program => program && (program.program_code === 'puppy' || program.program_code === 'comandos')) : null;
  const savedAt = localPrograms?.saved_at ?? (programs !== null ? cache?.programs?.saved_at : undefined);
  const attendanceRows = localPrograms?.data.flatMap(row => row.attendances.map(attendance => ({
    id: attendance.id, date: attendance.attendance_date, program: row.program.name, dog: row.enrollment.dog_name,
  }))).sort((a,b) => b.date.localeCompare(a.date));
  const stale = isOfflineDataStale(savedAt, now);
  useEffect(() => {
    // Refresh the advisory on foreground, and at the threshold even if the
    // screen remains open. Never clear the cache or change access state.
    const refreshClock = () => setNow(Date.now());
    refreshClock();
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') refreshClock();
    });
    const timers = [savedAt, localVisits?.saved_at].map(value => Date.parse(value ?? '') + OFFLINE_STALE_AFTER_MS - Date.now())
      .filter(remaining => Number.isFinite(remaining) && remaining > 0 && remaining <= OFFLINE_STALE_AFTER_MS)
      .map(remaining => setTimeout(refreshClock, remaining + 1));
    return () => { subscription.remove(); timers.forEach(clearTimeout); };
  }, [savedAt, localVisits?.saved_at]);
  return <Screen contentContainerStyle={styles.content}>
    <Text style={styles.title}>Mi cuenta UCAPSA</Text>
    <Text style={styles.notice}>Información guardada en este dispositivo.</Text>
    <View style={styles.tabs}>{([ ['account','Mi cuenta'],['calendar','Calendario'],['announcements','Avisos'],['dogs','Mis perros'],['membership','Membresía'],['payments','Pagos'],['practice','Prácticas'] ] as const).map(([key,label])=><Pressable key={key} accessibilityRole="tab" accessibilityState={{selected:section===key}} onPress={()=>setSection(key)} style={[styles.tab,section===key&&styles.activeTab]}><Text style={[styles.tabText,section===key&&styles.activeTabText]}>{label}</Text></Pressable>)}</View>
    {onAttendance ? <Pressable style={styles.button} accessibilityRole="button" onPress={onAttendance}><Text style={styles.buttonText}>Registrar asistencia</Text></Pressable> : null}
    {section==='account' ? <>
    {stale ? <View style={styles.warning} accessibilityLiveRegion="polite">
      <Text style={styles.warningText}>Tus clases no se han actualizado en 72 horas. Conéctate a Internet para actualizarlas.</Text>
    </View> : null}
    {outboxError ? <Text style={styles.notice}>No se pudieron consultar los registros pendientes. No se borraron.</Text> : null}
    {outbox?.some(item => item.state === 'pending') ? <Text style={styles.notice} accessibilityLiveRegion="polite">{outbox.filter(item => item.state === 'pending').length} registro(s) guardado(s), pendiente(s) de confirmación.</Text> : null}
    {outbox?.some(item => item.state !== 'pending') ? <Text style={styles.notice}>Hay registros que necesitan revisión. Abre Registrar asistencia para consultarlos.</Text> : null}
    <Text style={styles.heading}>Mis clases</Text>
    {programs === null ? <Text style={styles.notice}>Todavía no hay información de clases guardada en este dispositivo.</Text> :
      programs.length === 0 ? <Text style={styles.notice}>Sin clases en la última copia guardada.</Text> :
      programs.map((program, index) => <View style={styles.card} key={program.enrollment_id ?? String(index)}>
        <Text style={styles.heading}>{program.program_code === 'puppy' ? 'Puppy' : 'Comandos'}</Text>
        <Text style={styles.notice}>{Number.isFinite(program.attendances_count) ? program.attendances_count : '—'} asistencias registradas{Number.isFinite(program.required_attendances) ? ` de ${program.required_attendances}` : ''}</Text>
      </View>)}
    <Pressable style={styles.button} accessibilityRole="button" accessibilityState={{ expanded: historyOpen }} onPress={() => setHistoryOpen(value => !value)}>
      <Text style={styles.buttonText}>{historyOpen ? 'Ocultar historial' : 'Consultar historial guardado'}</Text>
    </Pressable>
    {historyOpen ? <View style={styles.card}>
      <Text style={styles.heading}>Asistencias confirmadas</Text>
      {attendanceRows === undefined ? <Text style={styles.notice}>No hay historial de asistencias descargado.</Text> :
        attendanceRows.length === 0 ? <Text style={styles.notice}>Sin asistencias en la última copia guardada.</Text> :
        attendanceRows.map(row => <Text key={row.id} style={styles.notice}>{row.date} · {row.program}{row.dog ? ` · ${row.dog}` : ''}</Text>)}
      <Text style={styles.heading}>Visitas de socio confirmadas</Text>
      {localVisits && isOfflineDataStale(localVisits.saved_at, now) ? <Text style={styles.warningText}>Visitas sin actualizar durante 72 horas o más.</Text> : null}
      {localVisits === null ? <Text style={styles.notice}>No hay historial de visitas descargado.</Text> :
        localVisits.data.length === 0 ? <Text style={styles.notice}>Sin visitas en la última copia guardada.</Text> :
        localVisits.data.map(visit => <Text key={visit.id} style={styles.notice}>{visit.visit_date}</Text>)}
    </View> : null}
    </> : <LocalCustomerReadSections userId={userId} section={section}/>}
    <Pressable style={styles.button} accessibilityRole="button" onPress={onRetry}><Text style={styles.buttonText}>Actualizar sesión</Text></Pressable>
    <Pressable accessibilityRole="button" disabled={signingOut} onPress={() => {
      setSigningOut(true); setError(false);
      void onSignOut().catch(() => setError(true)).finally(() => setSigningOut(false));
    }}><Text style={styles.signOut}>{signingOut ? 'Cerrando sesión…' : 'Cerrar sesión'}</Text></Pressable>
    {error ? <Text style={styles.notice}>No se pudo cerrar la sesión. Intenta de nuevo.</Text> : null}
  </Screen>;
}
const styles = StyleSheet.create({
  content:{ gap:14,paddingTop:28 },
  tabs:{flexDirection:'row',flexWrap:'wrap',gap:6},
  tab:{minHeight:44,paddingHorizontal:12,justifyContent:'center',borderRadius:10,borderWidth:1,borderColor:ucapsaBrand.colors.border},
  activeTab:{backgroundColor:ucapsaBrand.colors.red,borderColor:ucapsaBrand.colors.red},
  tabText:{fontSize:14,fontWeight:'700',color:ucapsaBrand.colors.text},
  activeTabText:{color:ucapsaBrand.colors.surface},
  title:{ fontSize:28,fontWeight:'900',color:ucapsaBrand.colors.text },
  heading:{ fontSize:18,fontWeight:'800',color:ucapsaBrand.colors.text },
  notice:{ fontSize:15,lineHeight:22,color:ucapsaBrand.colors.muted },
  warning:{ padding:14,borderRadius:14,backgroundColor:ucapsaBrand.colors.warningSoft,borderWidth:1,borderColor:ucapsaBrand.colors.warningBorder },
  warningText:{ fontSize:14,lineHeight:20,color:ucapsaBrand.colors.warningDark },
  card:{ padding:14,borderWidth:1,borderColor:ucapsaBrand.colors.border,borderRadius:16,gap:6 },
  button:{ minHeight:48,backgroundColor:ucapsaBrand.colors.red,borderRadius:14,alignItems:'center',justifyContent:'center' },
  buttonText:{ color:ucapsaBrand.colors.surface,fontWeight:'800' },
  signOut:{ minHeight:48,textAlign:'center',color:ucapsaBrand.colors.redDark,fontWeight:'800',padding:12 },
});
