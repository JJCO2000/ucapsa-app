import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { Redirect, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, RefreshControl, StyleSheet, Text, View } from 'react-native';

import { UcapsaAmbientBackground } from '../../components/layout/UcapsaAmbientBackground';
import { ClientPageHeader } from '../../components/layout/ClientPageHeader';
import { KeyboardAwareScreen } from '../../components/ui/KeyboardAwareScreen';
import { OfflineDataNotice } from '../../components/ui/OfflineDataNotice';
import { ucapsaBrand } from '../../constants/brand';
import { resolveUcapsaFormat } from '../../constants/ucapsaFormats';
import { useSession } from '../../hooks/useSession';
import { useMemberAppearance } from '../../hooks/useMemberAppearance';
import { devWarn } from '../../lib/client-diagnostics';
import { getCachedMyMemberVisits, refreshMyMemberVisits, subscribeMyMemberVisits } from '../../services/client-activity.service';
import type { MemberVisitOfflineSummary } from '../../services/client-read-cache.service';
import { isOfflineDataStale } from '../../utils/offline-freshness';

function formatVisitDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('es-MX', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export default function MemberVisitsScreen() {
  const { user, role, isAdmin } = useSession();
  const [storedVisits, setStoredVisits] = useState<MemberVisitOfflineSummary[]>([]);
  const [loadedForUserId, setLoadedForUserId] = useState<string | null>(null);
  const userId = user?.id ?? '';
  const activeUserIdRef = useRef(userId);
  activeUserIdRef.current = userId;
  const visits = loadedForUserId === userId ? storedVisits : [];
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const loadRunRef = useRef(0);
  const { memberTheme } = useMemberAppearance();
  const format = useMemo(() => resolveUcapsaFormat({ user, role, isAdmin, memberTheme }), [memberTheme, isAdmin, role, user]);
  const premium = format.key === 'member';

  const load = useCallback(async () => {
    const runId = ++loadRunRef.current;
    const isCurrentRun = () => loadRunRef.current === runId
      && activeUserIdRef.current === userId;
    if (!userId || isAdmin) return;

    setError(null);
    setLoading(true);
    // Do not clear an already displayed snapshot while refreshing it.
    let cached: Awaited<ReturnType<typeof getCachedMyMemberVisits>> = null;
    try {
      cached = await getCachedMyMemberVisits(userId);
    } catch (cause) {
      devWarn('member-visits: could not read local cache.', cause);
    }
    if (!isCurrentRun()) return;
    if (cached) {
      setStoredVisits(cached.data);
      setLoadedForUserId(userId);
      setSavedAt(cached.saved_at);
      setLoading(false);
    }

    try {
      await refreshMyMemberVisits(userId);
      if (!isCurrentRun()) return;
      // Remote results are never assigned to UI state. The listener reads
      // the committed local snapshot; this read also covers no subscriber.
      const snapshot = await getCachedMyMemberVisits(userId);
      if (!isCurrentRun()) return;
      if (!snapshot) throw new Error('No local member visit snapshot');
      setStoredVisits(snapshot.data);
      setLoadedForUserId(userId);
      setSavedAt(snapshot.saved_at);
      setError(null);
    } catch {
      if (!isCurrentRun()) return;
      // Keep the last local value, including an authoritative empty list.
      if (!cached) setError('No pudimos cargar tus visitas de socio.');
    } finally {
      if (isCurrentRun()) setLoading(false);
    }
  }, [isAdmin, userId]);

  useFocusEffect(useCallback(() => {
    if (!userId || isAdmin) return;
    let active = true;
    const unsubscribe = subscribeMyMemberVisits(userId, snapshot => {
      if (!active || activeUserIdRef.current !== userId) return;
      // A committed publication wins over any older in-flight local read.
      loadRunRef.current += 1;
      setStoredVisits(snapshot.data);
      setLoadedForUserId(userId);
      setSavedAt(snapshot.saved_at);
      setLoading(false);
      setError(null);
    });
    void load();
    return () => { active = false; loadRunRef.current += 1; unsubscribe(); };
  }, [load, userId, isAdmin]));

  async function refresh() {
    setRefreshing(true);
    try { await load(); } finally { setRefreshing(false); }
  }

  if (!user) return <Redirect href="/auth/login" />;
  if (isAdmin) return <Redirect href="/admin-home" />;
  if (format.key !== 'member') return <Redirect href="/home" />;

  const now = new Date();
  const monthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const thisMonth = visits.filter((item) => item.visit_date?.startsWith(monthKey)).length;

  return (
    <KeyboardAwareScreen
      style={{ backgroundColor: format.background }}
      contentContainerStyle={premium ? { backgroundColor: format.background } : undefined}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={format.accent} />}
    >
      <UcapsaAmbientBackground format={format} variant="services" />
      <ClientPageHeader
        format={format}
        eyebrow="Actividad de socio"
        title="Tus visitas"
        subtitle="Cada entrada registrada como socio, separada de tus asistencias a clase."
        icon="badge"
      />

      {loadedForUserId === userId && isOfflineDataStale(savedAt) ? (
        <OfflineDataNotice savedAt={savedAt} onRetry={() => void refresh()} premium={premium} label="Visitas sin actualizar durante 72 horas o más" />
      ) : null}

      {loadedForUserId === userId ? <View style={styles.summaryRow}>
        <View style={[styles.summaryCard, { borderColor: format.cardBorder, backgroundColor: format.cardBackground }]}>
          <Text style={[styles.summaryValue, { color: format.cardText }]}>{visits.length}</Text>
          <Text style={[styles.summaryLabel, { color: format.muted }]}>visitas guardadas</Text>
        </View>
        <View style={[styles.summaryCard, { borderColor: format.cardBorder, backgroundColor: format.cardBackground }]}>
          <Text style={[styles.summaryValue, { color: format.cardText }]}>{thisMonth}</Text>
          <Text style={[styles.summaryLabel, { color: format.muted }]}>este mes</Text>
        </View>
      </View> : null}

      {loading && loadedForUserId !== userId ? <View style={styles.loading}><ActivityIndicator color={format.accent} /><Text style={[styles.muted, { color: format.muted }]}>Cargando visitas...</Text></View> : null}
      {error && loadedForUserId !== userId && visits.length === 0 ? <View style={[styles.stateCard, { borderColor: format.cardBorder, backgroundColor: format.cardBackground }]}><MaterialIcons name="error-outline" size={25} color={format.accentDark} /><Text style={[styles.stateTitle, { color: format.cardText }]}>{error}</Text></View> : null}

      {loadedForUserId === userId && visits.length === 0 ? (
        <View style={[styles.stateCard, { borderColor: format.cardBorder, backgroundColor: format.cardBackground }]}>
          <MaterialIcons name="badge" size={28} color={format.accentDark} />
          <Text style={[styles.stateTitle, { color: format.cardText }]}>Aún no hay visitas registradas</Text>
          <Text style={[styles.muted, { color: format.muted }]}>Cuando uses tu acceso de socio, tus visitas aparecerán aquí.</Text>
        </View>
      ) : null}

      {visits.length > 0 ? (
        <View style={styles.list}>
          <Text style={[styles.sectionTitle, { color: format.text }]}>Historial</Text>
          {visits.map((visit) => (
            <View key={visit.id} style={[styles.visitRow, { borderColor: format.cardBorder, backgroundColor: format.cardBackground }]}>
              <View style={[styles.visitIcon, { backgroundColor: format.pillBackground }]}><MaterialIcons name="login" size={19} color={format.pillText} /></View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[styles.visitTitle, { color: format.cardText }]}>{formatVisitDate(visit.visited_at)}</Text>
                <Text style={[styles.visitMeta, { color: format.muted }]}>{visit.source === 'qr_member' ? 'Acceso con QR de socio' : 'Registro UCAPSA'}</Text>
              </View>
            </View>
          ))}
        </View>
      ) : null}
    </KeyboardAwareScreen>
  );
}

const styles = StyleSheet.create({
  premiumContent: { backgroundColor: ucapsaBrand.colors.premiumBackground },
  summaryRow: { flexDirection: 'row', gap: 10, marginBottom: 14 },
  summaryCard: { flex: 1, minHeight: 104, justifyContent: 'center', borderWidth: 1, borderRadius: 22, padding: 15 },
  summaryValue: { fontSize: 31, lineHeight: 34, fontWeight: '900' },
  summaryLabel: { marginTop: 4, fontSize: 12, lineHeight: 16, fontWeight: '800' },
  loading: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 16 },
  muted: { fontSize: 13, lineHeight: 19, fontWeight: '700' },
  stateCard: { gap: 8, borderWidth: 1, borderRadius: 22, padding: 18 },
  stateTitle: { fontSize: 18, lineHeight: 23, fontWeight: '900' },
  list: { gap: 9 },
  sectionTitle: { fontSize: 20, lineHeight: 24, fontWeight: '900', marginBottom: 2 },
  visitRow: { minHeight: 74, flexDirection: 'row', alignItems: 'center', gap: 11, borderWidth: 1, borderRadius: 19, padding: 13 },
  visitIcon: { width: 42, height: 42, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  visitTitle: { fontSize: 14, lineHeight: 18, fontWeight: '900' },
  visitMeta: { marginTop: 3, fontSize: 11, lineHeight: 15, fontWeight: '700' },
});
