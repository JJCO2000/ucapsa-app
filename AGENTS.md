# UCAPSA project guardrails

## Expo version

This repository uses Expo SDK 57. Before changing Expo, EAS, native modules, runtime compatibility, or build configuration, read the exact versioned Expo documentation for the installed SDK and verify the current package versions in `package.json`.

## CI/CD and publishing policy

Normal development must stay on this path:

`edit -> local verification -> commit -> push -> GitHub Actions`

A normal push must cause:

- 0 EAS Workflows
- 0 EAS Build
- 0 EAS Update / OTA publication
- 0 AAB generation
- 0 Google Play submission

Rules:

1. Do not add automatic EAS Workflows for push, pull request, workflow_run, repository_dispatch, schedule, or issue_comment unless the user explicitly asks for that exact automation.
2. GitHub Actions may run normal code-quality checks on push/PR.
3. OTA publication is deliberate only. First verify runtime/native compatibility; even when compatible, wait for explicit authorization before publishing.
4. If a change needs a new native binary, report that OTA cannot deliver it and wait for explicit authorization before running EAS Build.
5. Never generate an AAB or submit to Google Play unless the user explicitly asks for that exact action.
6. Do not hide EAS/build/publish commands in npm scripts, post-push hooks, chained workflows, workflow_run, repository_dispatch, or other indirect automation.
7. Keep `npm run check:ci-policy` passing. Any intentional exception requires an explicit policy change, not a bypass.

The Preview OTA workflow `.github/workflows/publish-preview.yml` has one explicit exception: besides `workflow_dispatch`, it may react to the deliberate command `/publish-preview` only when the comment is created by `JJCO2000` on issue `#28`. The workflow must continue checking the exact event, action, issue number, actor and command, must check out canonical `main`, and must publish only to the `preview` channel/environment. Any broader `issue_comment` publication trigger requires an explicit policy change.

**Excepción manual TEST del 20-dic-2026:** el propietario autorizó únicamente la corrección OTA Android de UCAPSA TEST aislado, sin costo y sin recompilar. El workflow Android Preview en la rama fix/offline-unified-navigation-p0 puede ejecutar un preflight sólo lectura y, con autorización manual de publicación y cuota confirmada, publicar exclusivamente en ucapsa-test-offline tras validar APK #7, runtime, fingerprint y mapeo de canal. Las alternativas build y OTA son mutuamente excluyentes. Ningún trigger automático ni cambio al workflow Preview/Main existente. Cualquier APK/runtime distinto exige nueva autorización y validación.

## Offline-first by design (approved 2026-12-13)

- **Offline-first is a permanent architectural requirement**, not a per-screen fallback. Public navigation and authorized, available local reads must not wait for the network, successful session refresh, or a remote request to fail. Preserve existing authorization boundaries; never unlock private or staff data with a cached role alone.
- **P0 visual continuity (approved 2026-12-14):** use the original navigation, routes and components for each authorized role regardless of connectivity; do not create or switch to a parallel offline interface. Read protected local identity and committed data first; reconnection updates data and permissions, not navigation merely because the network changed. Keep operation-level authorization, account isolation and explicit revocation. Test identical navigation online/offline/reconnect and verify on Android before release.
- Read through a domain repository backed by persistent local storage; synchronize remote results into that store, then update the UI from it. Supabase remains the canonical authority for shared business records and permissions. Do not create parallel editable sources of truth.
- Before changing any module, classify each operation as local read, durable deferred write, or online-only verification. Persist deferrable actions before sending; retain stable operation IDs, account isolation, explicit pending/rejected states, retry and conflict handling. Never silently lose pending work or claim a server-confirmed result without confirmation.
- **Data freshness is not an access deadline (approved 2026-12-13):** available authorized local data stays visible regardless of age, including weekly or extended offline use. At 72 hours since the resource was last successfully updated, show a non-blocking refresh advisory only. Before then, do not warn about staleness. Never use elapsed time to log out, hide data, wipe a cache or force connectivity. Explicit logout, account change, confirmed revocation and server-only authorization remain separate.
- Keep public data and account-scoped caches separate; minimize private data, protect secrets, enforce logout/revocation and retention, and never use stale data to authorize payments, publish official content, grant roles, or verify bank information.
- **Event-driven synchronization (approved 2026-12-13):** replay pending work on startup, foreground/reconnection events or explicit user action; never poll session, network or local queues at fixed intervals. Use local persistence notifications for UI; any bounded retry must be specific to a failed operation and justified by risk and usage, not an unconditional recurring timer.
- New/changed routes must include offline behavior and acceptance evidence: cold launch, cached read, missing snapshot, network reconnect in foreground, app restart, identity isolation, retries without duplicates, and relevant platform coverage. Validate device behavior independently of CI. Background jobs are opportunistic, never the only recovery path.
- Migrate incrementally; preserve existing working caches and outboxes until parity is demonstrated. No blanket refactor, dependency upgrade, production migration, build or publication is authorized by this rule.
- Read [the detailed offline-first plan](docs/architecture/OFFLINE_FIRST.md) and [SSOT](docs/UCAPSA_SYSTEM_SSOT.md) before implementation.
