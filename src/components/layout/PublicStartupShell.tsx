import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { ucapsaBrand } from '../../constants/brand';
import { guestServices, type GuestServiceKey } from '../../constants/guestServices';
import { Screen } from '../ui/Screen';

// This shell deliberately has no session, router, storage or network dependencies.
// An unresolved identity must never mount private routes or query data as a guest.
export function PublicStartupShell({ startupError, onRetry, onSignOut }: {
  startupError: string | null;
  onRetry: () => void;
  onSignOut?: () => void;
}) {
  const [selected, setSelected] = useState<GuestServiceKey | null>(null);
  const keys = Object.keys(guestServices) as GuestServiceKey[];

  return (
    <Screen contentContainerStyle={styles.content}>
      <Text style={styles.brand}>{ucapsaBrand.name}</Text>
      <Text style={styles.title}>{ucapsaBrand.slogan}</Text>
      <View style={styles.status} accessibilityLiveRegion="polite">
        <Text style={styles.statusText}>{startupError
          ? 'Tu cuenta todavía no está disponible. Puedes consultar los servicios sin conexión.'
          : 'Estamos preparando tu cuenta. Puedes consultar los servicios mientras tanto.'}</Text>
        {startupError ? (
          <Pressable accessibilityRole="button" style={styles.retry} onPress={onRetry}>
            <Text style={styles.retryText}>Reintentar acceso a mi cuenta</Text>
          </Pressable>
        ) : null}
        {onSignOut ? <Pressable accessibilityRole="button" style={styles.retry} onPress={onSignOut}><Text style={styles.retryText}>Cerrar sesión</Text></Pressable> : null}
      </View>
      <Text style={styles.sectionTitle}>Servicios</Text>
      {keys.map((key) => {
        const service = guestServices[key];
        const expanded = selected === key;
        return (
          <View key={key} style={styles.card}>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded }}
              onPress={() => setSelected((previous) => previous === key ? null : key)}
              style={styles.cardHeader}
            >
              <MaterialIcons name={service.icon} size={24} color={ucapsaBrand.colors.redDark} />
              <Text style={styles.cardTitle}>{service.title}</Text>
              <MaterialIcons name={expanded ? 'expand-less' : 'expand-more'} size={24} color={ucapsaBrand.colors.redDark} />
            </Pressable>
            {expanded ? (
              <View style={styles.details}>
                <Text style={styles.description}>{service.description}</Text>
                {service.points.map((point) => <Text key={point} style={styles.point}>{point}</Text>)}
              </View>
            ) : null}
          </View>
        );
      })}
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { gap: 14, paddingTop: 28 },
  brand: { color: ucapsaBrand.colors.redDark, fontSize: 16, fontWeight: '900' },
  title: { color: ucapsaBrand.colors.text, fontSize: 30, fontWeight: '900', lineHeight: 36 },
  status: { gap: 12, padding: 14, backgroundColor: ucapsaBrand.colors.surfaceAlt, borderRadius: 16 },
  statusText: { color: ucapsaBrand.colors.muted, fontSize: 14, lineHeight: 20 },
  retry: { minHeight: 48, borderRadius: 14, backgroundColor: ucapsaBrand.colors.red, alignItems: 'center', justifyContent: 'center', padding: 10 },
  retryText: { color: ucapsaBrand.colors.surface, fontWeight: '800', fontSize: 14, textAlign: 'center' },
  sectionTitle: { color: ucapsaBrand.colors.text, fontWeight: '900', fontSize: 20 },
  card: { borderWidth: 1, borderColor: ucapsaBrand.colors.border, borderRadius: 18, backgroundColor: ucapsaBrand.colors.surface },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64, padding: 14 },
  cardTitle: { flex: 1, color: ucapsaBrand.colors.text, fontSize: 16, fontWeight: '800' },
  details: { paddingHorizontal: 16, paddingBottom: 16, gap: 10 },
  description: { color: ucapsaBrand.colors.text, fontSize: 15, lineHeight: 22 },
  point: { color: ucapsaBrand.colors.muted, fontSize: 14, lineHeight: 20 },
});
