# UCAPSA — consolidación del almacenamiento local (P0)
Corte anterior: c522b7bc405d3faccaf04d44ae53958432fab52f. Rama fix/offline-unified-navigation-p0.

## Cambios comprobables
- Los 18 módulos que importaban AsyncStorage directamente ahora consumen un contrato común `LocalStorageBackend`, con un solo adaptador de compatibilidad en `src/services/offline/local-storage.ts`. No cambian rutas, pantallas, permisos, lógica comercial, dependencias, archivos físicos ni valores de claves.
- `local-storage-keys.ts` centraliza las claves propias. La prueba ejecuta los constructores y compara cada clave legada byte por byte. Los identificadores de Auth son administrados por su SDK; no se infieren ni se copian al almacén privado.
- El candidato `experiments/offline-powersync/local-storage-migration.ts` usa un contrato compatible con el DAO de PowerSync existente y un esquema de tablas local-only. Importa exclusivamente claves autorizadas de una cuenta, comprueba paridad de valores y crea la marca en la misma transacción. Si falla, revierte; la copia legada nunca se modifica. Una marca existente impide repetir la importación y resucitar registros/operaciones ya retirados del destino. No se instala ni configura un segundo motor.
- La importación se debe ejecutar con los escritores de ese ámbito detenidos. No existe todavía el corte operativo de la app; el candidato no se importa desde src. No se inicia una escritura dual ni hay fallback al legado en el adaptador SQLite después de la marca. Una futura revocación debe invalidar el acceso y evitar reimportación incluso si se interrumpe la purga.
- La proyección relacional de perros existente conserva su propia puerta de validación. La tabla de clave/valor es un puente de compatibilidad para importar sobres/colas, no una nueva fuente editable de negocio ni un sustituto del DAO relacional.

## Matriz de clasificación y destino
| Consumidor | Clasificación | Destino al superar validación |
| --- | --- | --- |
| client-read-cache | snapshots privados por cuenta | SQLite protegido |
| home-cache | proyección privada | SQLite protegido |
| customer-value-cache | snapshot legado | SQLite protegido; verificar corte con repositorio canónico |
| achievements-cache | lectura privada | SQLite protegido |
| profile-cache | perfil privado | SQLite protegido |
| practice-activity | lectura privada y recibos | SQLite protegido |
| attendance-outbox | operaciones + reparaciones | SQLite protegido; IDs, estados y confirmaciones intactos |
| practice-outbox | operaciones pendientes | SQLite protegido |
| value-exposure-outbox | operaciones pendientes | SQLite protegido |
| intro-class-reminder | recordatorio por cuenta | persistencia de cuenta; no confundir con entrega de notificación |
| member-appearance | preferencia por cuenta | almacén común de preferencias |
| practice-goal-preference | preferencia por cuenta | almacén común de preferencias |
| quick-help | marcadores por cuenta | almacén común de preferencias |
| restaurant-menu | datos públicos | base pública existente |
| public-announcement-store (web) | datos públicos | adaptador web; base nativa pública existente sin cambio |
| offline-identity | concesión segura + marcador de instalación | concesión permanece SecureStore; marcador local de instalación, no en Keychain |
| notifications | token push de dispositivo | almacén seguro específico, no copia a bases de cuenta |
| supabase | sesión/credenciales Auth | adaptador seguro de credenciales con continuidad de sesión; nunca importar token al SQLite ordinario |

Todos los consumidores ya están unificados, **el motor físico activo todavía es AsyncStorage** a través del único adaptador. No declarar 18 migraciones de datos ejecutadas. El usuario solicita sustituir todos los usos dispersos; se conserva la excepción de seguridad para credenciales y el mecanismo de reinstalación de identidad. Las rutas de almacenamiento de plataforma pueden diferir; el contrato de aplicación sigue siendo común.

## Pruebas y puerta de corte
La nueva prueba `scripts/test-local-storage-migration.mjs` usa SQLite real de Node con archivo temporal y datos sintéticos. Comprueba:
- todas las claves de cuenta; paridad de bytes;
- no importar otra cuenta, secretos Auth, token push, concesión offline ni snapshot público;
- conservar IDs pendientes y sus valores; reapertura; no resucitar operaciones retiradas;
- rollback ante error de disco y revocación durante importación;
- éxito ante ámbito vacío conocido, rechazo antes del marcador, aislamiento al eliminar claves;
- único import directo de AsyncStorage y al menos los 18 consumidores originales con contrato común.
El test está incluido en check:offline-roundtrip. El tipo del adaptador y el candidato fue comprobado con TypeScript 6.0.3, AsyncStorage 2.2.0 y PowerSync Common 2.5.1, sin cambiar el manifiesto de dependencias.
Los ensayos de SQLite Node no acreditan SQLCipher nativo. Antes del corte: validar isSQLCipher, clave aleatoria protegida por cuenta, apertura con clave errónea, reinicio offline, pérdida de clave, backup, aislamiento de archivos, revocación y recuperación, transición sin pérdida de las colas y continuidad de sesión. No hacer fallback privado no cifrado ni generar clave nueva sobre archivo ilegible. El marcador debe comprometerse antes de seleccionar la nueva fuente y no se permite downgrade silencioso; eliminar datos legados requiere autorización/validación.

No se modificó main, Supabase, producción, configuración nativa, ni se ejecutó EAS/OTA/build. No se declara prueba física Android ni verificación completa de release.

Resultado de este corte: `npm run check:offline-roundtrip` completo (31 scripts, código 0), más los ocho controles estáticos de límites de datos, servicios, claridad, apariencia e integridad (todos pasaron). Typecheck focalizado del adaptador, registro, esquema y migración: código 0. No se ejecutó la suite de release completa.
