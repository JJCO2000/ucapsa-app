import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { AttendanceScanner } from '../components/attendance/AttendanceScanner';
import { useSession } from '../hooks/useSession';

export default function AttendanceScanScreen() {
  const { user, retryStartup } = useSession();
  const [focused, setFocused] = useState(true);
  useFocusEffect(useCallback(() => {
    setFocused(true);
    return () => setFocused(false);
  }, []));
  return <AttendanceScanner key={user?.id ?? 'public'} screenFocused={focused}
    onBack={() => router.back()} onLogin={() => router.push('/auth/login' as never)}
    onAdmin={() => router.replace('/admin/attendance-qr' as never)} onRetry={retryStartup} />;
}
