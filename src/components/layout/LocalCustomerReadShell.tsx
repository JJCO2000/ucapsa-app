import { useEffect, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import { ucapsaBrand } from '../../constants/brand';
import { readHomeCache, type HomeReadCache } from '../../services/home-cache.service';
import { readAttendanceOutboxStrict, type PendingAttendanceOperation } from '../../services/attendance-outbox.service';
import { Screen } from '../ui/Screen';
import { isOfflineDataStale, OFFLINE_STALE_AFTER_MS } from '../../utils/offline-freshness';

// Restricted account shell; only the dedicated deferred attendance capture may open.
export function LocalCustomerReadShell({ userId, onRetry, onSignOut, onAttendance }: {
  userId: string; onRetry: () => void; onSignOut: () => Promise<void>; onAttendance?: () => void;
}) {
  const [cache, setCache] = useState<HomeReadCache | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState(false);
  const [now, setNow] = useState(Date.now);
  const [outbox, setOutbox] = useState<PendingAttendanceOperation[] | null>(null);
  const [outboxError, setOutboxError] = useState(false);
  useEffect(() => {
    let active = true;
    void readHomeCache(userId).then(record => { if (active) setCache(record?.scope === userId ? record : null); });
    void readAttendanceOutboxStrict(userId).then(items => { if (active) setOutbox(items); }).catch(() => { if (active) setOutboxError(true); });
    return () => { active = false; };
  }, [userId]);
  const programs = cache?.scope === userId && Array.isArray(cache.programs?.data) ? cache.programs.data.filter(program => program && (program.program_code === 'puppy' || program.program_code === 'comandos')) : null;
  const savedAt = programs !== null ? cache?.programs?.saved_at : undefined;
  const stale = isOfflineDataStale(savedAt, now);
  useEffect(() => {
    // Refresh the advisory on foreground, and at the threshold even if the
    // screen remains open. Never clear the cache or change access state.
    const refreshClock = () => setNow(Date.now());
    refreshClock();
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') refreshClock();
    });
    const remaining = Date.parse(savedAt ?? '') + OFFLINE_STALE_AFTER_MS - Date.now();
    const timer = Number.isFinite(remaining) && remaining > 0 && remaining <= OFFLINE_STALE_AFTER_MS
      ? setTimeout(refreshClock, remaining + 1) : undefined;
    return () => { subscription.remove(); if (timer !== undefined) clearTimeout(timer); };
  }, [savedAt]);
  return <Screen contentContainerStyle={styles.content}>
    <Text style={styles.title}>Mi cuenta UCAPSA</Text>
    <Text style={styles.notice}>Información guardada en este dispositivo.</Text>
    {stale ? <View style={styles.warning} accessibilityLiveRegion="polite">
      <Text style={styles.warningText}>Tus clases no se han actualizado en 72 horas. Conéctate a Internet para actualizarlas.</Text>
    </View> : null}
    {onAttendance ? <Pressable style={styles.button} accessibilityRole="button" onPress={onAttendance}><Text style={styles.buttonText}>Registrar asistencia</Text></Pressable> : null}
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
