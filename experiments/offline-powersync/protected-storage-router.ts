import type { LocalStorageBackend } from '../../src/services/offline/local-storage';
import { accountStorageKeyScope } from '../../src/services/offline/local-storage-keys';

type Access = { scope: string; assertCurrent: () => void };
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
  let active: { scope: string; backend: LocalStorageBackend; assertCurrent: () => void } | null = null;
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
    return active.backend;
  }
  function batchBackend(keys: readonly string[]) {
    if (!keys.length) return null;
    const backend = route(keys[0]);
    if (keys.some(key => route(key) !== backend)) throw Error('Mixed storage scopes.');
    return backend;
  }
  const storage: LocalStorageBackend = {
    getItem: key => queued(() => route(key).getItem(key)),
    setItem: (key, value) => queued(() => route(key).setItem(key, value)),
    removeItem: key => queued(() => route(key).removeItem(key)),
    getAllKeys: () => queued(async () => {
      const globals = (await legacy.getAllKeys()).filter(key => protectedKeyScope(key) === null);
      if (!active) return globals;
      active.assertCurrent();
      const scoped = await active.backend.getAllKeys();
      active.assertCurrent();
      return [...globals, ...scoped];
    }),
    multiGet: keys => queued(async () => {
      const backend = batchBackend(keys);
      return backend ? backend.multiGet(keys) : [];
    }),
    multiRemove: keys => queued(async () => {
      const backend = batchBackend(keys);
      if (backend) await backend.multiRemove(keys);
    }),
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
  function open(access: Access, permitProvision: boolean) {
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
        active = { scope: access.scope, backend, assertCurrent };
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
