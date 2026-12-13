import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
import { Image, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AnnouncementCard } from '../../components/domain/AnnouncementCard';
import { OfflineDataNotice } from '../../components/ui/OfflineDataNotice';
import { UcapsaDetailModal } from '../../components/ui/UcapsaDetailModal';
import { ucapsaBrand } from '../../constants/brand';
import { resolveUcapsaFormat } from '../../constants/ucapsaFormats';
import { useSession } from '../../hooks/useSession';
import { useMemberAppearance } from '../../hooks/useMemberAppearance';
import { getVisibleAnnouncements } from '../../services/announcements.service';
import { clientReadKeys, readClientResource, writeClientResource } from '../../services/client-read-cache.service';
import { readHomeCache } from '../../services/home-cache.service';
import { readPublicAnnouncements, refreshPublicAnnouncements } from '../../services/offline/public-announcement-repository';
import { DEFAULT_READ_TIMEOUT_MS, withOperationTimeout } from '../../utils/async.utils';
import type { Announcement } from '../../types/app.types';

const mark = require('../../../assets/images/brand/ucapsa-mark.png');

export default function AnnouncementsScreen() {
  const { user, role, isAdmin } = useSession();
  const cacheScope = user?.id ?? 'public';
  const activeScopeRef = useRef(cacheScope);
  activeScopeRef.current = cacheScope;
  const loadRunRef = useRef(0);
  const [storedAnnouncements, setAnnouncements] = useState<Announcement[]>([]);
  const [loadedForScope, setLoadedForScope] = useState<string | null>(null);
  const [selectedAnnouncement, setSelectedAnnouncement] = useState<{ scope: string; item: Announcement } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [readyForScope, setReadyForScope] = useState<string | null>(null);
  const [storedUsingSavedData, setUsingSavedData] = useState(false);
  const [storedSavedAt, setSavedAt] = useState<string | null>(null);
  const [storedOfflineEmpty, setOfflineEmpty] = useState(false);
  // Keep the current account's view isolated even before effects run.
  const announcements = loadedForScope === cacheScope ? storedAnnouncements : [];
  const activeSelectedAnnouncement = selectedAnnouncement?.scope === cacheScope
    ? selectedAnnouncement.item : null;
  const localReady = readyForScope === cacheScope;
  const usingSavedData = loadedForScope === cacheScope && storedUsingSavedData;
  const savedAt = loadedForScope === cacheScope ? storedSavedAt : null;
  const offlineEmpty = localReady && storedOfflineEmpty;
  const { memberTheme } = useMemberAppearance();
  const format = useMemo(() => resolveUcapsaFormat({ user, role, isAdmin, memberTheme }), [memberTheme, user, role, isAdmin]);
  const isPremium = format.key === 'member';
  const importantAnnouncements = useMemo(
    () => announcements.filter((item) => item.is_pinned || item.priority === 'urgent' || item.priority === 'high'),
    [announcements],
  );
  const regularAnnouncements = useMemo(
    () => announcements.filter((item) => !item.is_pinned && item.priority !== 'urgent' && item.priority !== 'high'),
    [announcements],
  );

  const loadAnnouncements = useCallback(async () => {
    const runId = ++loadRunRef.current;
    const isCurrentRun = () => loadRunRef.current === runId
      && activeScopeRef.current === cacheScope;
    setAnnouncements([]);
    setLoadedForScope(null);
    setReadyForScope(null);
    setSelectedAnnouncement(null);
    setSavedAt(null);
    setUsingSavedData(false);
    setOfflineEmpty(false);

    const [cachedResult, homeCacheResult] = await Promise.allSettled([
      cacheScope === 'public' ? readPublicAnnouncements() : readClientResource<Announcement[]>(cacheScope, clientReadKeys.announcements),
      cacheScope === 'public' ? Promise.resolve(null) : readHomeCache(cacheScope),
    ]);
    if (!isCurrentRun()) return;
    const cached = cachedResult.status === 'fulfilled' ? cachedResult.value : null;
    const homeCache = homeCacheResult.status === 'fulfilled' ? homeCacheResult.value : null;
    const localAnnouncements = cached?.data ?? homeCache?.announcements?.data ?? null;
    const localSavedAt = cached?.saved_at ?? homeCache?.announcements?.saved_at ?? null;

    if (localAnnouncements) {
      setAnnouncements(localAnnouncements);
      setLoadedForScope(cacheScope);
      setSavedAt(localSavedAt);
    }
    setReadyForScope(cacheScope);

    try {
      const publicSnapshot = cacheScope === 'public'
        ? await withOperationTimeout(refreshPublicAnnouncements(), DEFAULT_READ_TIMEOUT_MS, 'public-announcements')
        : null;
      const rows = cacheScope === 'public'
        ? publicSnapshot!.data // refresh rejects if the public snapshot cannot be persisted.
        : await withOperationTimeout(getVisibleAnnouncements(), DEFAULT_READ_TIMEOUT_MS, 'announcements');
      if (!isCurrentRun()) return;
      setAnnouncements(rows);
      setLoadedForScope(cacheScope);
      setUsingSavedData(false);
      setOfflineEmpty(false);
      const stored = cacheScope === 'public' ? publicSnapshot! : await writeClientResource(cacheScope, clientReadKeys.announcements, rows);
      if (!isCurrentRun()) return;
      setSavedAt(stored.saved_at);
    } catch {
      if (!isCurrentRun()) return;
      if (localAnnouncements) {
        setUsingSavedData(true);
      } else {
        setAnnouncements([]);
        setLoadedForScope(cacheScope);
        setOfflineEmpty(true);
      }
    }
  }, [cacheScope]);

  useFocusEffect(
    useCallback(() => {
      void loadAnnouncements();
      return () => { loadRunRef.current += 1; };
    }, [loadAnnouncements]),
  );

  async function onRefresh() {
    setRefreshing(true);
    try {
      await loadAnnouncements();
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: format.background }]} edges={['top']}>
      <ScrollView
        style={[styles.container, { backgroundColor: format.background }]}
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={format.accent} />}
      >
        <View style={[styles.header, { backgroundColor: format.surface, borderColor: format.border }]}>
          <View style={styles.headerRow}>
            <View style={styles.headerCopy}>
              <Text style={[styles.kicker, { color: format.accentDark }]}>Avisos UCAPSA</Text>
              <Text style={[styles.title, { color: format.text }]}>Información oficial</Text>
            </View>
            <View style={[styles.markCircle, { backgroundColor: format.accentSoft }]}>
              <Image source={mark} style={styles.mark} resizeMode="contain" />
            </View>
          </View>
        </View>

        <View style={[styles.officialNotice, { backgroundColor: format.cardBackground, borderColor: format.cardBorder }]}>
          <View style={[styles.officialNoticeIcon, { backgroundColor: format.accentSoft }]}>
            <MaterialIcons name="verified-user" size={20} color={format.accentDark} />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={[styles.officialNoticeTitle, { color: format.cardText }]}>Solo comunicación de UCAPSA</Text>
            <Text style={[styles.officialNoticeText, { color: format.muted }]}>Aquí no aparecen mensajes ni conversaciones de otros clientes.</Text>
          </View>
        </View>

        <View style={[styles.sectionSwitch, { borderColor: format.border, backgroundColor: format.surface }]}>
          <View
            accessibilityRole="tab"
            accessibilityState={{ selected: true }}
            style={[styles.switchButton, styles.switchButtonActive, { backgroundColor: format.primaryButton }]}
          >
            <MaterialIcons name="campaign" size={18} color={format.primaryButtonText} />
            <Text style={[styles.switchText, { color: format.primaryButtonText }]}>Avisos</Text>
          </View>
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: false }}
            style={styles.switchButton}
            onPress={() => router.push('/calendar' as never)}
          >
            <MaterialIcons name="calendar-month" size={18} color={format.accentDark} />
            <Text style={[styles.switchText, { color: format.accentDark }]}>Calendario</Text>
          </Pressable>
        </View>

        {isAdmin ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Administrar anuncios"
            style={[styles.adminButton, { backgroundColor: format.primaryButton }]}
            onPress={() => router.push('/admin/announcements' as never)}
          >
            <MaterialIcons name="admin-panel-settings" size={18} color={format.primaryButtonText} />
            <Text style={[styles.adminButtonText, { color: format.primaryButtonText }]}>Administrar anuncios</Text>
          </Pressable>
        ) : null}

        <View style={styles.sectionHeader}>
          <View style={styles.sectionCopy}>
            <Text style={[styles.sectionKicker, { color: format.accentDark }]}>Lista</Text>
            <Text style={[styles.sectionTitle, { color: format.text }]}>Tus avisos</Text>
          </View>
          <View style={[styles.countPill, { backgroundColor: format.pillBackground }]}>
            <Text style={[styles.countText, { color: format.pillText }]}>{announcements.length}</Text>
          </View>
        </View>

        {usingSavedData ? (
          <OfflineDataNotice savedAt={savedAt} onRetry={() => void onRefresh()} premium={isPremium} label="Mostrando anuncios guardados" />
        ) : null}

        {localReady && announcements.length === 0 ? (
          <View style={[styles.emptyBox, { backgroundColor: format.cardBackground, borderColor: format.cardBorder }]}>
            <MaterialIcons name={offlineEmpty ? 'cloud-off' : 'campaign'} size={24} color={format.accentDark} />
            <View style={styles.emptyCopy}>
              <Text style={[styles.emptyTitle, { color: format.cardText }]}>
                {offlineEmpty ? 'Sin anuncios guardados' : 'Sin anuncios publicados'}
              </Text>
              <Text style={[styles.muted, { color: format.muted }]}>
                {offlineEmpty
                  ? 'Esta pantalla funciona sin conexión después de la primera sincronización. Vuelve a intentar cuando tengas internet.'
                  : 'Cuando UCAPSA publique avisos, aparecerán aquí.'}
              </Text>
            </View>
            {offlineEmpty ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Reintentar sincronización de anuncios"
                style={[styles.secondaryButton, { backgroundColor: format.secondaryButton, borderColor: format.cardBorder }]}
                onPress={() => void onRefresh()}
              >
                <MaterialIcons name="refresh" size={20} color={format.secondaryButtonText} />
                <Text style={[styles.secondaryButtonText, { color: format.secondaryButtonText }]}>Reintentar</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {importantAnnouncements.length > 0 ? (
          <View style={styles.group}>
            <View style={styles.groupHeader}>
              <MaterialIcons name="priority-high" size={18} color={format.accentDark} />
              <Text style={[styles.groupTitle, { color: format.text }]}>Importantes</Text>
              <Text style={[styles.groupCount, { color: format.accentDark, backgroundColor: format.accentSoft }]}>{importantAnnouncements.length}</Text>
            </View>
            {importantAnnouncements.map((announcement) => (
              <View key={announcement.id} style={styles.announcementWrap}>
                <AnnouncementCard
                  compact={!isAdmin}
                  announcement={announcement}
                  onPress={isAdmin ? () => router.push(`/admin/announcements?announcementId=${announcement.id}` as never) : () => setSelectedAnnouncement({ scope: cacheScope, item: announcement })}
                  onOpenEvent={announcement.event ? () => router.push('/calendar' as never) : undefined}
                />
              </View>
            ))}
          </View>
        ) : null}

        {regularAnnouncements.length > 0 ? (
          <View style={styles.group}>
            <View style={styles.groupHeader}>
              <MaterialIcons name="schedule" size={18} color={format.muted} />
              <Text style={[styles.groupTitle, { color: format.text }]}>Recientes</Text>
              <Text style={[styles.groupCount, { color: format.muted, backgroundColor: format.surfaceAlt }]}>{regularAnnouncements.length}</Text>
            </View>
            {regularAnnouncements.map((announcement) => (
              <View key={announcement.id} style={styles.announcementWrap}>
                <AnnouncementCard
                  compact={!isAdmin}
                  announcement={announcement}
                  onPress={isAdmin ? () => router.push(`/admin/announcements?announcementId=${announcement.id}` as never) : () => setSelectedAnnouncement({ scope: cacheScope, item: announcement })}
                  onOpenEvent={announcement.event ? () => router.push('/calendar' as never) : undefined}
                />
              </View>
            ))}
          </View>
        ) : null}
      </ScrollView>

      <UcapsaDetailModal
        visible={Boolean(activeSelectedAnnouncement)}
        type="announcement"
        title={activeSelectedAnnouncement?.title ?? ''}
        body={activeSelectedAnnouncement?.content}
        dateLabel={activeSelectedAnnouncement?.announcement_date ? new Date(activeSelectedAnnouncement.announcement_date).toLocaleDateString('es-MX') : null}
        onClose={() => setSelectedAnnouncement(null)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: ucapsaBrand.colors.background },
  container: { flex: 1 },
  content: {
    width: '100%',
    maxWidth: 760,
    alignSelf: 'center',
    gap: 16,
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 120,
  },
  header: { padding: 20, borderRadius: 28, backgroundColor: ucapsaBrand.colors.surface, borderWidth: 1, borderColor: ucapsaBrand.colors.border },
  headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 16 },
  headerCopy: { flex: 1, minWidth: 0 },
  kicker: { color: ucapsaBrand.colors.redDark, fontSize: 12, lineHeight: 16, fontWeight: '900', textTransform: 'uppercase', letterSpacing: 0.7 },
  title: { color: ucapsaBrand.colors.text, fontSize: 29, lineHeight: 34, fontWeight: '900', marginTop: 4 },
  markCircle: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: ucapsaBrand.colors.redSoft },
  mark: { width: 28, height: 28 },
  officialNotice: { minHeight: 72, flexDirection: 'row', alignItems: 'center', gap: 11, borderWidth: 1, borderRadius: 20, padding: 13 },
  officialNoticeIcon: { width: 42, height: 42, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  officialNoticeTitle: { fontSize: 14, lineHeight: 19, fontWeight: '900' },
  officialNoticeText: { marginTop: 2, fontSize: 11, lineHeight: 16, fontWeight: '700' },
  group: { gap: 10 },
  groupHeader: { flexDirection: 'row', alignItems: 'center', gap: 7, marginTop: 3 },
  groupTitle: { flex: 1, fontSize: 15, lineHeight: 20, fontWeight: '900' },
  groupCount: { overflow: 'hidden', minWidth: 28, textAlign: 'center', borderRadius: 999, paddingHorizontal: 8, paddingVertical: 4, fontSize: 11, fontWeight: '900' },
    sectionSwitch: { flexDirection: 'row', gap: 6, borderWidth: 1, borderRadius: 18, padding: 5 },
  switchButton: { flex: 1, minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, borderRadius: 14 },
  switchButtonActive: { backgroundColor: ucapsaBrand.colors.red },
  switchText: { fontSize: 13, fontWeight: '900' },
  adminButton: { minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 16, borderRadius: 18, backgroundColor: ucapsaBrand.colors.red },
  adminButtonText: { color: ucapsaBrand.colors.surface, fontSize: 15, fontWeight: '900' },
  sectionHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 },
  sectionCopy: { flex: 1, minWidth: 0 },
  sectionKicker: { color: ucapsaBrand.colors.muted, fontSize: 12, lineHeight: 16, fontWeight: '900', textTransform: 'uppercase' },
  sectionTitle: { color: ucapsaBrand.colors.text, fontSize: 22, lineHeight: 28, fontWeight: '900', marginTop: 3 },
  countPill: { minWidth: 40, minHeight: 40, borderRadius: 999, paddingHorizontal: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: ucapsaBrand.colors.redSoft },
  countText: { color: ucapsaBrand.colors.redDark, fontSize: 13, fontWeight: '900' },
  muted: { color: ucapsaBrand.colors.muted, fontSize: 14, lineHeight: 20 },
  emptyBox: { gap: 12, padding: 18, borderRadius: 22, backgroundColor: ucapsaBrand.colors.surface, borderWidth: 1, borderColor: ucapsaBrand.colors.border },
  emptyCopy: { gap: 4 },
  emptyTitle: { color: ucapsaBrand.colors.text, fontSize: 17, lineHeight: 22, fontWeight: '900' },
  secondaryButton: { minHeight: 48, alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, borderRadius: 14, borderWidth: 1 },
  secondaryButtonText: { fontSize: 14, fontWeight: '900' },
  announcementWrap: { position: 'relative' },
});
