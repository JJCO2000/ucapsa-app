# Continuación P0 — Clases del personal y corte protegido (19 dic 2026)

Base: 5fb63dab9b54c04aba472f48d051fc7833b09909. Sólo rama fix/offline-unified-navigation-p0.

## Pantalla original de Clases (entrenador, admin y superadmin)
- El mismo Roster usa el repositorio público persistente de horarios que ya consumen los paneles de inicio. Se reutiliza la misma agrupación de fechas, horarios, ciclos y cancelaciones. No existe una segunda interfaz offline.
- Mientras falla o espera la verificación remota, se muestran las tarjetas de horarios, sin nombres de perros/clientes ni cantidades ficticias. Se distingue explícitamente un roster desconocido de un roster oficial vacío. Aviso de 72 h informativo, no bloqueante.
- Recuperación por foco, reanudación o reconexión, sin polling. Lecturas remotas con timeout; se conserva el control de alcance por cuenta y rol. Cambio de fecha, foco o carga invalida confirmaciones de diálogos antiguos.
- Las mutaciones privadas siguen requiriendo el flujo autorizado ya existente. No se habilita asistencia offline de personal ni se persisten datos privados sin protección. No sustituye el trabajo pendiente de arranque frío del personal.

## Candidato de corte SQLite protegido
Se reutiliza el puente transaccional, registro de claves y PowerSync/OP-SQLite instalados. El candidato no está conectado al runtime. El ledger externo de SecureStore distingue preparando, activo y revocado. Un marcador de instalación separado detecta pérdida unilateral de clave o reinstalación. La clave no entra en AsyncStorage ni en la base de datos; se exige CSPRNG disponible y clave de 32 bytes. La conexión candidata comprueba PRAGMA cipher_version antes de importar datos. No hay clave fija ni fallback a texto plano.
- El corte inicial requiere aprovisionamiento explícito verificado y barrera de escritores legados. Ledger activo + marca DB perdida: falla sin reimportar. Fallo de clave: falla sin regenerar. Revocación: invalida acceso y escribe estado sin borrar archivos o legado. Bloqueo de cuenta invalida referencias antiguas antes de cerrar.
- Una interrupción en el cierre de los dos marcadores se puede reintentar sólo en estado preparando; ninguna escritura operativa se autoriza antes de ambos. La ausencia unilateral de marcador/clave falla cerrada.
- No activar sin probar SQLCipher real, respaldo/restauración, CSPRNG en Android, clave errónea, reinicio, pérdida de clave, permisos, revocación y exclusión real de escritores. La política de reprovisión después de revocación no se define ni automatiza en este corte. El adaptador productivo sigue usando la fuente anterior. Nunca copiar credenciales Auth ni tokens push.
- Referencias: arquitectura Android offline-first (https://developer.android.com/topic/architecture/data-layer/offline-first), Now in Android (https://github.com/android/nowinandroid/blob/main/docs/ArchitectureLearningJourney.md), documentación PowerSync para OP-SQLite/SQLCipher (https://releases.powersync.com/announcements/announcing-sqlcipher-support).

## Verificación
- check:offline-roundtrip (31 scripts) PASS, con prueba JSX real del roster y pruebas SQLite sintéticas.
- check-trainer-role, check-navigation-smoke, check-source-integrity PASS.
- TypeScript estricto focalizado de coordinador, ledger y migración PASS.
- Pruebas de candidato: aislamiento por archivo y cuenta, fase activa no reimporta antiguos IDs, interrupción antes de activación, no regenerar clave errónea, pérdida de DB, revocación, pérdida unilateral de marcador/clave. La prueba simula la capacidad cifrada en SQLite Node; no mide cifrado físico nativo.
- Android físico, typecheck integral y arranque en frío privado del personal pendientes. No se modificó main, producción, Supabase; no se generó build u OTA.
