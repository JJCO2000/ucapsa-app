# UCAPSA — revisión de coherencia offline y SSOT
Fecha local: 14-dic-2026. Corte reproducible: main 8499d5d3fa2c29a88895d1435593a47b988ed23b; rama de trabajo 5d5dc7144e8f10c326a0f30a5c1d8b309c1ef61b, inmediatamente antes de este incremento.
Normativa: AGENTS.md, docs/UCAPSA_SYSTEM_SSOT.md y docs/architecture/OFFLINE_FIRST.md.

## Alcance y evidencia
- Árboles Git completos sin truncar: main 790 blobs, rama 877 blobs; 84 commits adelante, 0 atrás y 185 archivos modificados en la comparación.
- Inventario de los 356 archivos TS/TSX de src de la rama, más los 53 archivos de src divergentes de main (261 de sus 314 archivos coinciden por SHA). Se leyeron 206 scripts MJS del árbol de la rama para contrastar cobertura y contratos. No es una auditoría exhaustiva de cada línea de SQL, infraestructura, dependencias transitivas ni servidor desplegado.
- El trabajo se hizo con copias de código recuperadas mediante GitHub. No se accedió a Supabase, no se ejecutó código contra usuarios reales, no se cambió producción ni se ejecutó EAS, OTA o build.

## Hallazgos y decisiones
| Área | Evidencia / riesgo | Acción |
| --- | --- | --- |
| Seguridad y repositorios | 8 funciones account repetían un guard; dogs/calendar y programs no exigían que el token estuviera presente. | Un guard común en keyed-async.utils, utilizado por 9 repositorios; mantiene etiqueta diagnóstica, comprueba generación antes/después y exige token no vacío. No sustituye a RLS/RPC ni verifica remotamente una sesión. |
| Lectura privada | readClientResource podía devolver una lectura iniciada antes de invalidación de cuenta y borrar un valor nuevo si detectaba un sobre antiguo en vuelo. | Comprueba generación tras lectura; rechaza sobres no válidos sin borrarlos. El nuevo valor confirmado sigue disponible. |
| Prefijos | customer-value legado estaba codificado en dos servicios. | Una función compartida, mismo valor físico; ninguna renumeración. |
| Tipos | CachedResource común ya existe; alias Snapshot de varios dominios son legítimos. CellValue se repite en tres servicios Excel. | No igualar alias de dominios ni contratos sin cotejar shape/uso. Revisar CellValue por separado. |
| Fechas | localDateKey aparece en 12 servicios; 11 aplican el mismo formato en fecha local, attendance-outbox admite string y política distinta para fecha inválida. | Candidato a utilidad común con pruebas de zona horaria y fecha inválida; no mezclar semánticas UTC/negocio. |
| Componentes | Metric (12), MenuRow (5), Detail (8) son nombres repetidos; propiedades y estilos pueden diferir. | Comparar contratos y apariencia antes de extraer primitivas comunes, no rediseñar. |
| Navegación | Rama ya monta rutas originales de cliente/socio con identidad local; legacy-ui está en experiments. Siete rutas de src/app aún consultan localReadOnly/isOfflineFallback. | Auditar por ruta si se trata de guard de operación legítimo o render condicionado indebidamente. Staff no puede desbloquearse por rol cacheado. |
| Sincronización | Coordinador cliente y coalescers ya existen, pero asistencia, práctica y valor tienen colas independientes. | Mantener IDs, confirmaciones, retención y contratos de conflicto; unificar infraestructura sin fusionar acciones con reglas distintas. |
| Credenciales | lib/supabase.ts aún pasa AsyncStorage a persistSession nativa. Identidad offline usa SecureStore nativo. | Evaluar almacén seguro de credenciales con migración de sesión y prueba de reinstalación, no incluir tokens en SQLite ni cambiar auth a ciegas. |
| SQLite | OP-SQLite 17.1.0/PowerSync RN 2.4.4/common 2.5.1; manifiesto indica sqlcipher:true, store público nativo abre con clave pública fija; candidato privado perros está en experiments y no es fuente runtime. | No activar privado hasta comprobar SQLCipher real en Android, clave aleatoria por cuenta, aislamiento de archivo, error de clave, restauración, reinicio y revocación. No reutilizar clave pública para datos privados. |

## Inventario de almacenamiento
18 archivos de src referencian AsyncStorage. Los siguientes nombres son claves físicas existentes, no propuestas de renombrado.

| Clase | Claves / prefijos | Dueño |
| --- | --- | --- |
| Lecturas privadas | ucapsa:client-read:v1: + scope:resource (16 claves fijas además de recursos dinámicos) | client-read-cache.service |
| Legado privado | ucapsa:customer-value:v1: | customer-value-cache.service (ahora constructor común) |
| Lecturas privadas | ucapsa:home:v1: | home-cache.service |
| Lecturas privadas | ucapsa:achievements:v2: | achievements-cache.service |
| Lecturas privadas | ucapsa:practice-activity:v1: | practice-activity.service |
| Perfil | ucapsa:profile-cache:v1: | profile-cache.service |
| Cola durable | ucapsa:attendance-outbox:v1:, ucapsa:attendance-refresh:v1: | attendance-outbox.service |
| Cola durable | ucapsa:practice-pending:v1: | practice-outbox.service |
| Cola durable | ucapsa:value-exposure-outbox:v1: | value-exposure-outbox.service |
| Identidad/marcador | ucapsa.offline.customer.v2 (SecureStore), ucapsa:offline-customer-install:v2, ucapsa:offline-last-verified-user:v1 (legado) | offline-identity.service |
| Token push | ucapsa:expoPushToken (dispositivo) | notifications.service |
| Recordatorio local | @ucapsa:intro-reminder: | intro-class-reminder.service |
| Preferencias visuales | @ucapsa/member-appearance/ | member-appearance.service |
| Preferencia meta | ucapsa:practice-target-days: | practice-goal-preference.service |
| Ayuda | ucapsa-quick-help-v1:, ucapsa-tab-help-v1: | quick-help.service / quick-help.utils |
| Caché pública web | ucapsa:public-announcements:repository:v1, ucapsa:public-snapshot: | offline/public-announcement-store.ts |
| Caché pública restaurante | @ucapsa:restaurant-menu:v1 | restaurant-menu.service |
| Auth | claves administradas por supabase-js | lib/supabase.ts |

No migrar preferencias sencillas por dogma. Diferenciar recursos, medios, secretos y outboxes. No dar de baja ni limpiar legados sin prueba de equivalencia y procedimiento de recuperación aprobado. Registrar prefijos dinámicos y persistencias de terceros antes del corte.

## Pruebas ejecutadas localmente
Node 24.24.0, TypeScript 6.0.3 obtenido por npm para reproducir los ensayos unitarios existentes (sin Expo nativo, servidor ni credenciales). Pasaron:
- test-client-achievement-catalog, test-client-announcements-repository, test-client-calendar-repository;
- test-client-class-rsvp-repository, test-client-class-schedules-repository, test-client-dog-details-photos, test-client-dogs-repository;
- test-client-intro-agenda-repository, test-client-programs-repository, test-client-home-offline, test-client-settings-offline;
- test-member-visits-repository, test-unified-local-read (nuevo, integrado en check:offline-roundtrip), check-keyed-async-boundary.
La nueva prueba verifica token ausente/vacío, cuenta ajena, error Auth, invalidación previa y durante el await, lectura privada tardía, carrera entre esquema antiguo y escritura válida, y aislamiento del prefijo legado. Sintaxis de los 12 TS modificados comprobada mediante type erasure de Node. No se ejecutó verify:release ni typecheck completo; no hay evidencia física Android. No se declara paridad integral.

## Siguiente corte
1. Completar inventario central de claves y contratos (sin cambiar nombres físicos) y matriz de rutas/roles.
2. Preparar/validar adaptador privado con el DAO existente y cifrado nativo real; importar primero perros sin eliminar el legado, registrar corte transaccional y resolver revocación interrumpida. No habilitar la ruta privada productiva hasta superar esa puerta.
3. Migrar dominio por dominio; una única fuente de lectura/escritura después del corte y ninguna dual-write permanente. Colas requieren prueba específica de pérdida/duplicados/reconciliación.
4. Completar notificaciones, avisos legales, rutas secundarias, staff con permisos verificados, sincronización por eventos y prueba física de arranque frío/7, 15 y 30 días/reconexión.
