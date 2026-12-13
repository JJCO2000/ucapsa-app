import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ucapsaBrand } from '../../constants/brand';
import { readHomeCache, type HomeReadCache } from '../../services/home-cache.service';
import { Screen } from '../ui/Screen';

// No remote services, privileged routes, payments, QR codes or mutations mount here.
export function LocalCustomerReadShell({ userId, onRetry, onSignOut }: {
  userId: string; onRetry: () => void; onSignOut: () => Promise<void>;
}) {
  const [cache, setCache] = useState<HomeReadCache | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    void readHomeCache(userId).then(record => { if (active) setCache(record?.scope === userId ? record : null); });
    return () => { active = false; };
  }, [userId]);
  const programs = cache?.scope === userId && Array.isArray(cache.programs?.data) ? cache.programs.data.filter(program => program && (program.program_code === 'puppy' || program.program_code === 'comandos')) : null;
  return <Screen contentContainerStyle={styles.content}>
    <Text style={styles.title}>Mi cuenta UCAPSA</Text>
    <Text style={styles.notice}>Consulta guardada · Solo lectura. Necesitamos conexión para confirmar tu sesión y actualizar información.</Text>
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
  card:{ padding:14,borderWidth:1,borderColor:ucapsaBrand.colors.border,borderRadius:16,gap:6 },
  button:{ minHeight:48,backgroundColor:ucapsaBrand.colors.red,borderRadius:14,alignItems:'center',justifyContent:'center' },
  buttonText:{ color:ucapsaBrand.colors.surface,fontWeight:'800' },
  signOut:{ minHeight:48,textAlign:'center',color:ucapsaBrand.colors.redDark,fontWeight:'800',padding:12 },
});
