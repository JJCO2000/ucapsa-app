# Offline-first P0: PowerSync feasibility spike (not a runtime dependency)

Reproduces a small subset of the official PowerSync SDK CRUD tests with synthetic practice drafts, no credentials, no connector and no production endpoints. Based on upstream `powersync-ja/powersync-js` commit `880dae28094dc13f76371002e13ce966ebc36651`, `packages/node/tests/crud.test.ts` and `demos/react-native-supabase-todolist`. For the architecture see Google Now in Android, commit `2982e63cb691ad49cd009aab43dc206fee6699c2`.

```sh
cd experiments/offline-powersync
npm ci --no-audit --no-fund
npm test
```

Tested on Linux, Node 24.24.0 with `@powersync/node` 1.4.1 and `@powersync/common` 2.5.1. Uses the SDK's experimental Node SQLite driver solely in this isolated spike; not the production Android adapter. Five assertions groups passed (cold empty open, local write plus SDK CRUD queue, reopen with same pending ID, separate file for another account, return to original file). The test opens no network connection. It does not prove server reconciliation, encryption, revocation, Android lifecycle, permission enforcement or full application offline behavior. Separate files demonstrate a mechanism, not an enforced security policy.

## Android gate before adoption

Official React Native Supabase demo uses Expo ~57.0.1, React Native 0.86.0, `@powersync/react-native` ^2.4.4 and OP-SQLite ^17.1.0; UCAPSA uses Expo ~57.0.28/RN 0.86.3. Verify exact versions with Expo SDK 57 documentation and run the official adapter on Android (debug development client or equivalent, not production). No Android SDK/emulator was available in this test environment. A native dependency requires a new binary, not OTA; obtain authorization before EAS Build.

Next: run a synthetic Android pilot in airplane mode, force-stop/reopen, and reconnect with a test sync service. Verify account isolation, queue durability and refresh, and design RPC-specific mutation routing rather than copying the example's generic table writes. Keep RLS and sync-stream filtering separate; ensure public content uses an explicitly public transport and cannot accidentally contain authenticated results. No production dependency, data, schema, service, app behavior or release configuration changed here.

## Private dog DAO candidate (synthetic only)

Run `node private-dog-migration.mjs` after installing the pinned experimental Node dependencies. The test exercises the actual candidate schema/DAO in `experiments/offline-powersync`: typed normalized rows, persisted timestamps, atomic import marker + rows, interrupted import/refresh rollback, reactive query, reopening, account-scoped queries, unknown schema rejection, authoritative empty, partial details preservation and zero generic CRUD uploads. It never imports app data or connects to a server. The Node driver is not evidence of SQLCipher or Android runtime compatibility. The candidate is deliberately not imported by the app; keep existing private reads and outboxes untouched until the encrypted native migration gate in the offline-first plan passes.

## UCAPSA TEST Android preview (test branch only; do not merge)
The branch `test/ucapsa-offline-preview` uses the existing manual Preview APK workflow, restricted to the owner and this branch. Android ID `com.jjcc2000.ucapsaapp.test`, distinct scheme, OTA disabled, production Supabase rejected by the existing review guard and EAS environment checks. Preview credentials must belong to the isolated review backend. Firebase production config deliberately omitted: push notification registration/delivery is not a test objective here.
The synthetic local panel executes the same private dog DAO on Android with SQLCipher and a SecureStore-backed key; checks cipher availability, re-open across launches, old snapshot visibility, scope isolation, zero generic uploads, and public DB open. Public test store has a distinct filename and non-secret key for content that is public. This is not a migration of the production public file, nor a validation of private runtime migration, actual attendance sync, wrong-key rejection, or production key lifecycle. Run repeated pilot in mode airplane and after force-stop. No waiting seven days: import synthetic timestamps seven days old.
