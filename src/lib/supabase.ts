import 'react-native-url-polyfill/auto';

import LocalStorage from '../services/offline/local-storage';
import { Platform } from 'react-native';
import { createClient } from '@supabase/supabase-js';

import type { Database } from '../types/database.types';
import { devWarn } from './client-diagnostics';

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL ?? '';
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '';

if (!supabaseUrl || !supabaseAnonKey) {
  devWarn('Missing Supabase env variables. Check EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY in .env.');
}

// Double fail-closed guard: a reviewer AAB cannot silently connect to UCAPSA
// production if EAS preview variables are accidentally configured incorrectly.
if (process.env.EXPO_PUBLIC_UCAPSA_REVIEW_BUILD === 'true' &&
    (!supabaseUrl || new URL(supabaseUrl).hostname === 'hrfecmviyiluubymsoeq.supabase.co')) {
  throw new Error('Build de revision sin entorno de demostracion aislado.');
}

// The owner authorized a separate Android test binary against the live backend.
// Review/Play builds remain isolated; never silently accept a different target.
if (process.env.EXPO_PUBLIC_UCAPSA_OFFLINE_TEST === 'true' &&
    (process.env.EXPO_PUBLIC_UCAPSA_LIVE_TEST !== 'true' ||
     process.env.EXPO_PUBLIC_UCAPSA_REVIEW_BUILD !== 'false' ||
     supabaseUrl.replace(/\/$/, '') !== 'https://hrfecmviyiluubymsoeq.supabase.co')) {
  throw new Error('UCAPSA TEST requiere la autorizacion explicita del entorno real.');
}

export const supabase = createClient<Database>(supabaseUrl, supabaseAnonKey, {
  auth: {
    // Native uses the compatibility storage contract; browser auth uses supabase-js web session storage.
    ...(Platform.OS !== 'web' ? { storage: LocalStorage } : {}),
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
});

