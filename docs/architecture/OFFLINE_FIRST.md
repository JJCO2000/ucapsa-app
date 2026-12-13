# UCAPSA — Offline-first por diseño

**Decisión aprobada:** 13-dic-2026. **Estado de implementación:** norma arquitectónica; migración por fases, no certificada ni publicada.
 
## Propósito
Mantener el outcome definido en [OST_UCAPSA](../product/discovery/OST_UCAPSA.md): que el cliente pueda saber por sí mismo qué le toca a su perro, cómo va y qué sigue, sin depender de preguntar a UCAPSA. La operación debe funcionar con autonomía, evidencia y seguridad, incluso con conectividad intermitente.

## Referencia oficial
[Now in Android](https://github.com/android/nowinandroid) y su [arquitectura](https://github.com/android/nowinandroid/blob/main/docs/ArchitectureLearningJourney.md) muestran repositorios que leen exclusivamente desde persistencia local, sincronización de cambios remotos, streams reactivos y backoff. Adaptar el patrón a Expo/React Native; no sustituir el stack ni copiar una interfaz existente.
[Guía oficial Android offline-first](https://developer.android.com/topic/architecture/data-layer/offline-first). [Expo SQLite](https://docs.expo.dev/versions/latest/sdk/sqlite/), [SecureStore](https://docs.expo.dev/versions/latest/sdk/securestore/), [BackgroundTask](https://docs.expo.dev/versions/latest/sdk/background-task/); comprobar documentación exacta de SDK 57 antes de instalar.

## Arquitectura objetivo
UI → repositorio → almacenamiento local persistente → sincronizador → Supabase (autoridad oficial de negocio). La red actualiza almacenamiento y éste publica cambios a UI. Local: datos estructurados (SQLite candidato), archivos descargados por manifiesto/versión, preferencias simples, secretos protegidos. La UI nunca inventa una confirmación remota.
- Estado local inmediato; distinguir no descargado, guardado, actualizado, pendiente, rechazado y confirmado. Datos obsoletos útiles no desaparecen por error de red, salvo restricciones de seguridad.
- Operaciones diferibles: guardar durable antes de red, ID estable, transacción local adecuada, reintentos con backoff/jitter, reconciliación y conflictos explícitos. Preferir sincronización incremental y bajadas/retiradas versionadas. Nunca perder cola silenciosamente.
- Sesión privada: no convertir identidad cacheada en evidencia de autorización; aplicar política de retención, minimización, aislamiento, logout y revocación. Staff web sigue requiriendo verificación online. Login inicial, pagos confirmados, permisos, validación de banco y publicación oficial requieren servidor. Preparar acciones offline cuando sea seguro.
- Reintentar al abrir, reconectar, regresar a foreground o solicitar actualización; tareas background sólo oportunistas. No prometer ejecución en tiempo fijo con app cerrada.
- Primera instalación sin red: shell y contenido público empaquetado cuando sea pertinente; datos remotos nunca descargados no pueden aparecer.

## Estado inicial comprobado en main
Ya existen AsyncStorage, cachés por cuenta, identidad local de sólo lectura, precarga cliente, outbox asistencia/visita/prácticas/exposición de valor, reintentos foreground, guards. Anuncios, clases, perros y calendario incluyen lecturas locales previas a consulta remota. No todos los flujos son online-first; tampoco hay cobertura uniforme.
Brechas a validar: arranque dependiente de sesión/timeout, cachés dispersas, precarga no general para visitantes/staff, medios remotos, protección local, reconexión y pruebas físicas. Ver `src/hooks/useSession.tsx`, `src/app/_layout.tsx`, `src/services/client-offline-sync.service.ts`, `client-read-cache.service.ts`, `offline-identity.service.ts`, `attendance-outbox.service.ts` y [checklist QA](../qa/offline-online-visual-checklist.md).

## Implementación incremental
1. **P0 inventario:** cada ruta/rol, fuente, tipo de operación, datos requeridos, sensibilidad, retención y evidencia existente; comprobar migraciones/BD cuando corresponda.
2. **P0 arranque:** separar shell público y lectura local autorizada de la comprobación remota. No ampliar acceso privado; pruebas negativas y de sesión.
3. **P0 seguridad:** decidir protección de datos y credenciales, identidad, revocación y aislamiento. No eliminar colas sin resolución.
4. **P1 base local:** evaluar adaptador SQLite compatible con SDK 57, migraciones de esquema, escrituras atómicas, repositorios y sincronización común; probar migración/rollback sin pérdida.
5. **P1 dominios:** migrar uno por uno (público, calendario, clases, perros, etc.) sin cambiar semántica y con paridad. Conservar outboxes anteriores hasta probar equivalencia.
6. **P1 contenido:** blog/archivos con precarga pública, versiones, descarga y cuota, sin duplicar catálogo; confirmar arquitectura web antes de integrar.
7. **P0 liberación:** prueba automatizada y real por rol/plataforma. Seguir AGENTS.md y SSOT. No EAS, OTA, AAB ni publicación sin autorización expresa.

## Aceptación de cada cambio
Documentar las pruebas de arranque frío en modo avión, red intermitente, servidor caído, datos guardados/no descargados, cierre/reinicio, reconexión, almacenamiento lleno/corrupto, actualización, cambio de cuenta, sesión caducada y ausencia de duplicados. Datos no confirmados no se presentan como remotos. Validar la capacidad de navegar y consultar local sin esperar timeouts. No declarar cumplimiento total hasta verificar rutas y dispositivos. Los cambios deben incluir la clasificación offline y evidencia en el PR; las excepciones online se justifican por seguridad o autoridad del negocio.

## Evidencia P0 — motor reutilizable (13-dic-2026)
[Prueba reproducible de PowerSync](../../experiments/offline-powersync/README.md): cinco grupos de pruebas con SDK real y datos sintéticos sin conexión remota (apertura local, escritura y cola, persistencia al reiniciar, archivos separados y cola preservada). El ejemplo oficial [React Native + Supabase](https://github.com/powersync-ja/powersync-js/tree/main/demos/react-native-supabase-todolist) usa Expo 57 / RN 0.86. Es candidato, no decisión final de dependencia. Android es puerta P0 obligatoria: el ensayo Node/Linux no valida OP-SQLite, arranque de UCAPSA, sincronización real, seguridad de cuentas ni ciclo de vida Android. El siguiente ensayo debe usar el adaptador oficial en Android sin tocar producción; no copiar el bloqueo de primera sincronización del demo al shell público.

## Fase P0 arranque público nativo — primer incremento
En Android/iOS, mientras `useSession` sigue recuperando identidad o devuelve un error, `RootNavigator` muestra `PublicStartupShell`: catálogo de servicios empaquetado compartido con la ruta pública original. Consultar y expandir este contenido no requiere red, base de datos, sesión ni navegación por rutas. Si falla la recuperación de cuenta, se ofrece reintentar; cuando la identidad termina de resolverse, se conserva la navegación normal. No se monta `Stack` ni `PreregistrationLinkPrompt` en esta fase, evitando consultas privadas bajo cuenta pública. Web conserva el bloqueo de sesión anterior. Esto **no** abre todavía datos privados guardados inmediatamente ni convierte todo el inicio público en offline-first. No se instaló un motor nativo nuevo.
Prueba `scripts/test-public-offline-startup.mjs` ejecuta el componente real con dobles de JSX/hooks, verifica expansión, reintento, aislamiento del router aun con rol privilegiado anterior y paridad de web. Enganchada a `check:offline-roundtrip`; no sustituye pruebas físicas. Validaciones locales: typecheck, auth boundary, rutas, integridad, UI quality, navigation smoke y política CI correctos. Siguiente: separar autenticación de lectura privada con política de seguridad/local identity, probar el shell y el adaptador de persistencia en Android real sin conexión y validar transición/recuperación. No declarar P0 completo.
