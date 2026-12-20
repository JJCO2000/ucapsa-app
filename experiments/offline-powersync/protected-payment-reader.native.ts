import { supabase } from '../../src/lib/supabase';
import { getMyPaymentOverview } from '../../src/services/payments-read.service';
import { DEFAULT_READ_TIMEOUT_MS, withOperationTimeout } from '../../src/utils/async.utils';
import { createProtectedPaymentRepository } from './protected-payment-repository';
import type { createNativeProtectedStorageRouter } from './protected-storage-native';

// Wire only after the native device and account-identity gate is certified.
// No reference from application runtime or the synthetic probe.
export function createNativeProtectedPaymentReader(router: ReturnType<typeof createNativeProtectedStorageRouter>) {
  return createProtectedPaymentRepository(router, async scope => {
    const controller = new AbortController();
    try {
      return await withOperationTimeout(getMyPaymentOverview(scope,controller.signal),DEFAULT_READ_TIMEOUT_MS,'protected-payment-overview');
    } finally { controller.abort(); }
  }, async scope => {
    const session = await supabase.auth.getSession();
    if (session.error || session.data.session?.user.id !== scope || !session.data.session.access_token) throw Error('Payment account changed.');
  });
}
