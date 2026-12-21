import type { LocalStorageBackend } from '../../src/services/offline/local-storage';
import { accountStorageKeyScope, protectedStaffKeyRole } from '../../src/services/offline/local-storage-keys';

type Access = { scope: string; role?: string; assertCurrent: () => void };
type Cutover = {
  openAccount(access: Access, permitProvision: boolean): Promise<LocalStorageBackend>;
  lock(scope: string): Promise<void>;
  revoke(scope: string): Promise<void>;
};
// Reuse the registry's inverse, including malformed scoped names. They
// cannot accidentally become legacy/global keys.
export const protectedKeyScope = accountStorageKeyScope;

/**
 * Candidate replacement of the common storage adapter at process startup.
 * All callers MUST use this instance, including logout and outboxes.
 * The raw backend is accessible only inside the serialized cutover/ledger.
 * Never hot-swap this into a process with independent legacy writers.
 */
export function createProtectedStorageRouter(
  legacy: LocalStorageBackend,
  createCutover: (exclusiveLegacy: <T>(scope: string, task: () => Promise<T>) => Promise<T>) => Cutover,
) {
  let chain: Promise<unknown> = Promise.resolve();
  let generation = 0;
  let active: { scope: string; role?: string; backend: LocalStorageBackend; assertCurrent: () => void } | null = null;
  let transitioning: string | null = null;
  const serialize = <T>(operation: () => Promise<T>): Promise<T> => {
    const next = chain.then(operation, operation);
    chain = next;
    return next;
  };
  const cutover = createCutover(async (scope, task) => {
    if (transitioning !== scope) throw Error('Exclusive storage transition required.');
    return task(); // openAccount holds the same queue as every public operation.
  });
  function check(g: number) {
    if (g !== generation) throw Error('Storage account changed.');
  }
  function queued<T>(operation: () => Promise<T>) {
    const g = generation;
    return serialize(async () => { check(g); const result = await operation(); check(g); return result; });
  }
  function route(key: string): LocalStorageBackend {
    const scope = protectedKeyScope(key);
    if (scope === null) return legacy;
    if (!active || active.scope !== scope) throw Error('Protected account storage locked.');
    active.assertCurrent();
    const staffRole = protectedStaffKeyRole(key);
    if (staffRole !== null && (!staffRole || staffRole !== active.role)) throw Error('Protected staff role denied.');
    return active.backend;
  }
  // Global reads (identity installation marker, public data, preferences)
  // do not depend on opening/closing a private database. Only private
  // operations share the exclusive migration queue. No private key can take
  // this path, even when malformed. Global mutations cannot alter the
  // account snapshot because the inverse and migration share the registry.
  function single<T>(key: string, operation: (backend: LocalStorageBackend) => Promise<T>) {
    return protectedKeyScope(key) === null ? operation(legacy) : queued(() => operation(route(key)));
  }
  async function batch<T>(keys: readonly string[], empty: T, operation: (backend: LocalStorageBackend) => Promise<T>) {
    if (!keys.length) return empty;
    const scope = protectedKeyScope(keys[0]);
    if (keys.some(key => protectedKeyScope(key) !== scope)) throw Error('Mixed storage scopes.');
    return single(keys[0], backend => {
      if (scope !== null) keys.forEach(route);
      return operation(backend);
    });
  }
  const storage: LocalStorageBackend = {
    getItem: key => single(key, backend => backend.getItem(key)),
    setItem: (key, value) => single(key, backend => backend.setItem(key, value)),
    removeItem: key => single(key, backend => backend.removeItem(key)),
    // Enumeration includes account keys, so necessarily shares its queue.
    getAllKeys: () => queued(async () => {
      const globals = (await legacy.getAllKeys()).filter(key => protectedKeyScope(key) === null);
      if (!active) return globals;
      active.assertCurrent();
      const scoped = await active.backend.getAllKeys();
      active.assertCurrent();
      return [...globals, ...scoped.filter(key => protectedKeyScope(key) === active?.scope && (protectedStaffKeyRole(key) === null || protectedStaffKeyRole(key) === active?.role))];
    }),
    multiGet: keys => batch<readonly (readonly [string, string | null])[]>(keys, [], backend => backend.multiGet(keys)),
    multiRemove: keys => batch<void>(keys, undefined, backend => backend.multiRemove(keys)),
  };
  // Lease cannot be acquired from the compatibility backend, and a lease
  // captured before logout/reopen never regains access even for the same ID.
  function acquireProtectedAccount(scope: string) {
    const g = generation;
    const assertCurrent = () => {
      check(g);
      if (!active || active.scope !== scope) throw Error('Protected account storage locked.');
      active.assertCurrent();
    };
    const checkKey = (key: string) => {
      assertCurrent();
      if (protectedKeyScope(key) !== scope) throw Error('Key outside protected lease.');
    };
    assertCurrent();
    return {
      scope,
      assertCurrent,
      getItem: (key: string) => queued(async () => {
        checkKey(key);
        const value = await route(key).getItem(key);
        assertCurrent();
        return value;
      }),
      setItem: (key: string, value: string) => queued(async () => {
        checkKey(key);
        await route(key).setItem(key, value);
        assertCurrent();
      }),
    };
  }
  function open(access: Access, permitProvision: boolean, validateBeforePublish?: (backend: LocalStorageBackend) => Promise<void>) {
    const g = ++generation;
    const previous = active;
    active = null;
    return serialize(async () => {
      if (previous) await cutover.lock(previous.scope);
      check(g);
      const assertCurrent = () => { check(g); access.assertCurrent(); };
      assertCurrent();
      transitioning = access.scope;
      try {
        const backend = await cutover.openAccount({ scope: access.scope, assertCurrent }, permitProvision);
        assertCurrent();
        // Validate the protected profile while the candidate is still private
        // to the transition. Repositories cannot see a provisional account.
        if (validateBeforePublish) await validateBeforePublish(backend);
        assertCurrent();
        active = { scope: access.scope, role: access.role, backend, assertCurrent };
      } catch (error) {
        await cutover.lock(access.scope);
        throw error;
      } finally { transitioning = null; }
    });
  }
  function invalidate(scope: string, revoke: boolean) {
    // Old references and queued operations stop immediately, not after I/O.
    const previous = active;
    generation++;
    active = null;
    return serialize(async () => {
      if (previous && previous.scope !== scope) await cutover.lock(previous.scope);
      if (revoke) await cutover.revoke(scope);
      else await cutover.lock(scope);
    });
  }
  return { storage, open, acquireProtectedAccount, lock: (scope: string) => invalidate(scope, false), revoke: (scope: string) => invalidate(scope, true) };
}

