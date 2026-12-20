# P0 — Android: navegación y horarios públicos del personal (2026-12-19)

## Alcance
Continuación de 615093970e7ddbc2e8d7c7c04cea0f9308fbd52b (navegación visitante).
Los paneles originales de entrenador y administrador leen los horarios públicos persistentes mediante el repositorio de clases existente. La actualización de red es independiente de la lectura local y usa recuperación por conexión/foco, sin polling.
No se crean nuevas pantallas offline ni se guardan listas privadas de alumnos. Un resultado de horarios públicos no implica que las confirmaciones o inscripciones sean cero; el tipo discriminado distingue explícitamente los datos oficiales de los horarios públicos. Se conserva la presentación de clases original. Si la última lectura supera 72 horas, se informa sin bloquear la lectura.
Ambos servicios de resúmenes comparten un contrato, normalizador y agrupación oficial. Se reutiliza programs.domain para vigencia/ciclo del horario. Las llamadas oficiales y controles de acceso siguen vigentes.

## Regresión corregida
El grupo de pestañas privadas de visitante debe conservar las rutas ocultas compartidas de Clases, Exámenes y Más del entrenador para admin/superadmin, sin añadirlas visualmente a su barra de navegación. Se amplió esa condición y se añadió prueba explícita.

## Evidencias ejecutadas localmente
- check:offline-roundtrip: 31 scripts, PASS; prueba de arranque y rutas públicas ampliada para dominio y hook de horarios.
- check-source-integrity, check-routes (124 rutas), check-ui-quality, check-trainer-role y check-operational-ux-20261018: PASS.
- check-navigation-smoke: PASS; 125 pantallas/570 manejadores y 9 pantallas del personal/58 manejadores.
- test-trainer-home-latest-summary y test-admin-home-account-isolation: PASS.
- TypeScript estricto del dominio compartido: PASS. No sustituye el typecheck integral de la app.
- Los dobles de UI/hooks y el análisis de código no sustituyen prueba física en Android.

## Pendientes P0 (no considerar certificada la app)
Arranque privado frío de personal sin red, persistencia SQLite protegida por cuenta, permisos verificados y revocación, datos privados y operaciones con cola autorizada. No se concede acceso a personal con base en un rol cacheado sin verificación suficiente. No se inventan datos que nunca se descargaron.
Verificar modo avión, reinicio de proceso, reconexión, cambio de cuenta, expiración, roles y las rutas originales en Android antes de cualquier entrega.
Sin cambios en main, producción, Supabase o migraciones remotas. Sin build de pago ni OTA.
