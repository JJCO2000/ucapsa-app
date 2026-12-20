# P0 — Inventario de pantallas y límites de verificación (20 dic 2026)

Base: 671ea98c1479e6e52154bb90ac6466c9b9caacce. Se enumeraron 125 archivos TSX de pantalla (excluye cuatro layouts) presentes en la copia de trabajo. La revisión estática es un triaje, no cobertura de ejecución. Los indicadores son coincidencias directas de identificadores en cada archivo, no análisis de flujo ni prueba de permisos; una pantalla delegada puede no contenerlos. No contar como aprobada una pantalla por contener la palabra cache.

| Ruta fuente | Señal local directa | Señal red directa |
|---|---|---|
| `(tabs)/admin-classes.tsx` | No detectada | Sí |
| `(tabs)/admin-clients.tsx` | No detectada | Sí |
| `(tabs)/admin-communication.tsx` | No detectada | No detectada |
| `(tabs)/admin-home.tsx` | Sí | Sí |
| `(tabs)/admin-more.tsx` | No detectada | No detectada |
| `(tabs)/admin-payments.tsx` | No detectada | Sí |
| `(tabs)/announcements.tsx` | Sí | Sí |
| `(tabs)/calendar.tsx` | Sí | Sí |
| `(tabs)/classes.tsx` | Sí | Sí |
| `(tabs)/dog.tsx` | Sí | Sí |
| `(tabs)/home.tsx` | No detectada | No detectada |
| `(tabs)/membership.tsx` | No detectada | No detectada |
| `(tabs)/payments.tsx` | Sí | Sí |
| `(tabs)/profile.tsx` | Sí | No detectada |
| `(tabs)/services.tsx` | Sí | Sí |
| `(tabs)/trainer-classes.tsx` | Sí | Sí |
| `(tabs)/trainer-exams.tsx` | No detectada | Sí |
| `(tabs)/trainer-home.tsx` | Sí | Sí |
| `(tabs)/trainer-more.tsx` | No detectada | No detectada |
| `+not-found.tsx` | No detectada | No detectada |
| `account-settings.tsx` | Sí | Sí |
| `achievements.tsx` | Sí | Sí |
| `admin/account-deletion-requests.tsx` | No detectada | No detectada |
| `admin/announcements.tsx` | No detectada | No detectada |
| `admin/attendance-qr.tsx` | No detectada | No detectada |
| `admin/class-cancellations.tsx` | No detectada | No detectada |
| `admin/class-schedules.tsx` | No detectada | No detectada |
| `admin/classes.tsx` | No detectada | Sí |
| `admin/client-followups.tsx` | No detectada | Sí |
| `admin/competition-adjustment-detail.tsx` | No detectada | Sí |
| `admin/competition-adjustments.tsx` | No detectada | Sí |
| `admin/competition-award-form.tsx` | No detectada | No detectada |
| `admin/competition-awards.tsx` | No detectada | Sí |
| `admin/competition-constancy-detail.tsx` | No detectada | Sí |
| `admin/competition-constancy.tsx` | No detectada | Sí |
| `admin/competition-exam-attempt-detail.tsx` | No detectada | Sí |
| `admin/competition-exam-attempt-form.tsx` | No detectada | No detectada |
| `admin/competition-exam-attempts.tsx` | No detectada | Sí |
| `admin/competition-exam-detail.tsx` | No detectada | Sí |
| `admin/competition-exam-form.tsx` | No detectada | No detectada |
| `admin/competition-exam-import-detail.tsx` | No detectada | Sí |
| `admin/competition-exam-imports.tsx` | No detectada | Sí |
| `admin/competition-exam-item-form.tsx` | No detectada | No detectada |
| `admin/competition-exam-result-form.tsx` | No detectada | No detectada |
| `admin/competition-exams.tsx` | No detectada | Sí |
| `admin/competition-quick-create.tsx` | No detectada | No detectada |
| `admin/competition-quick-grade.tsx` | No detectada | Sí |
| `admin/competition-ranking.tsx` | No detectada | Sí |
| `admin/competition-season-detail.tsx` | No detectada | Sí |
| `admin/competition-season-form.tsx` | No detectada | No detectada |
| `admin/competition-seasons.tsx` | No detectada | Sí |
| `admin/competition.tsx` | No detectada | Sí |
| `admin/continuity.tsx` | No detectada | Sí |
| `admin/customer-achievements.tsx` | No detectada | No detectada |
| `admin/customer-attendance.tsx` | No detectada | No detectada |
| `admin/customer-class.tsx` | No detectada | No detectada |
| `admin/customer-dog-add.tsx` | No detectada | No detectada |
| `admin/customer-membership.tsx` | No detectada | No detectada |
| `admin/customer-payments.tsx` | No detectada | No detectada |
| `admin/customer-profile-edit.tsx` | No detectada | No detectada |
| `admin/customer-section.tsx` | No detectada | Sí |
| `admin/customer.tsx` | No detectada | Sí |
| `admin/events.tsx` | No detectada | Sí |
| `admin/index.tsx` | No detectada | No detectada |
| `admin/link-review-requests.tsx` | No detectada | Sí |
| `admin/member-visits.tsx` | No detectada | No detectada |
| `admin/members.tsx` | No detectada | No detectada |
| `admin/notifications.tsx` | No detectada | Sí |
| `admin/payment-settings.tsx` | No detectada | Sí |
| `admin/payments.tsx` | No detectada | No detectada |
| `admin/points.tsx` | No detectada | No detectada |
| `admin/preregister-dog.tsx` | No detectada | No detectada |
| `admin/preregistration.tsx` | No detectada | Sí |
| `admin/preregistrations.tsx` | No detectada | Sí |
| `admin/privacy-notice-form.tsx` | No detectada | No detectada |
| `admin/privacy-notices.tsx` | No detectada | No detectada |
| `admin/program-interests.tsx` | No detectada | Sí |
| `admin/restaurant.tsx` | No detectada | Sí |
| `admin/scanner.tsx` | No detectada | Sí |
| `admin/tools-administration.tsx` | No detectada | No detectada |
| `admin/tools-communication.tsx` | No detectada | No detectada |
| `admin/training-decisions.tsx` | No detectada | Sí |
| `admin/users.tsx` | No detectada | No detectada |
| `attendance.tsx` | No detectada | No detectada |
| `auth/forgot-password.tsx` | No detectada | No detectada |
| `auth/login.tsx` | No detectada | No detectada |
| `auth/register.tsx` | No detectada | No detectada |
| `auth/update-password.tsx` | No detectada | No detectada |
| `client/activity-achievements.tsx` | Sí | Sí |
| `client/attendance-history.tsx` | Sí | Sí |
| `client/class-detail.tsx` | Sí | Sí |
| `client/competition-constancy.tsx` | Sí | Sí |
| `client/competition-dog.tsx` | Sí | Sí |
| `client/competition-exam-result.tsx` | Sí | Sí |
| `client/competition-ranking.tsx` | Sí | Sí |
| `client/competition.tsx` | Sí | Sí |
| `client/dog-achievements.tsx` | Sí | Sí |
| `client/dog-history.tsx` | Sí | Sí |
| `client/dog-profile.tsx` | Sí | Sí |
| `client/member-visits.tsx` | Sí | Sí |
| `client/membership.tsx` | Sí | Sí |
| `client/payment-detail.tsx` | No detectada | Sí |
| `client/payment-history.tsx` | No detectada | Sí |
| `client/payment-obligation-detail.tsx` | No detectada | Sí |
| `client/payment-obligations.tsx` | No detectada | Sí |
| `client/payment-transfer.tsx` | No detectada | Sí |
| `client/points.tsx` | No detectada | No detectada |
| `client/practice-activity.tsx` | Sí | Sí |
| `client/practice-detail.tsx` | Sí | Sí |
| `client/practice-history.tsx` | Sí | Sí |
| `client/program-interest.tsx` | Sí | Sí |
| `client/quick-help.tsx` | No detectada | No detectada |
| `guest-service.tsx` | No detectada | No detectada |
| `index.tsx` | No detectada | No detectada |
| `privacy.tsx` | No detectada | Sí |
| `request-membership.tsx` | No detectada | No detectada |
| `restaurant.tsx` | Sí | Sí |
| `reviews.tsx` | No detectada | No detectada |
| `staff/dog-notes.tsx` | No detectada | No detectada |
| `staff/exam-attempt.tsx` | No detectada | No detectada |
| `staff/exam-report.tsx` | No detectada | No detectada |
| `staff/preregister-dog.tsx` | No detectada | No detectada |
| `staff/training-report.tsx` | No detectada | No detectada |
| `terms.tsx` | No detectada | No detectada |
| `verify-phone.tsx` | No detectada | No detectada |

## Hallazgos confirmados
- Competencia: seis servicios escribían respuestas remotas sin fijar credencial ni capturar generación previa a la consulta. Se centraliza el guard existente, serialización por cuenta/recurso y persistencia estricta; token fijado en cada consulta. No modifica RLS. El catálogo de temporadas comparte la credencial. Los exámenes requeridos rechazan un conjunto incompleto por límite de filas; la paginación completa de los demás listados sigue pendiente.
- Ranking, constancia y detalle de examen: antes esperaban refresh remoto para resolver estado local (constancia/examen incluso con caché). Ahora resuelven hidratación antes de la red, ranking conserva estado durante nueva lectura local del mismo ámbito; no confundir caché ausente con clasificación vacía. Ranking no espera fotos firmadas para publicar filas.
- Restaurante: verifica publicación antes de leer caché; no abre datos offline si no puede verificar publicación. No se elimina esa política de ocultamiento sin decidir cómo distinguir información previamente publicada de una retirada.
- Personal: arranque privado frío sigue bloqueado por falta de concesión protegida validada. Directorio, expedientes, administración y formularios privados requieren auditoría y repositorios por rol; no abrir acceso usando un perfil cacheado.
- Almacenamiento: migración de 18 consumidores al contrato común ya realizada; corte físico SQLite cifrado sigue pendiente de prueba de dispositivo. La sonda no equivale a cifrado real.
- Acciones oficiales (alta, recuperar clave, verificar teléfono, pagos/transferencias, revocación, borrado, publicación, calificaciones oficiales) no se pueden confirmar offline; preservar pantalla, lectura local autorizada cuando proceda, y estado pendiente o requisito de conexión, sin inventar resultados.
- Falta verificar cada ruta física en Android: proceso frío y caliente, sin red inicial, datos guardados, vacío oficial, reconexión, cambio de cuenta, permisos, persistencia y errores de almacenamiento. No se certifica 100%.

Referencia: https://developer.android.com/topic/architecture/data-layer/offline-first y https://github.com/android/nowinandroid/blob/main/docs/ArchitectureLearningJourney.md.

## Resultados
- 125 pantallas: 29 con ambas señales directas, 1 sólo señal local, 41 sólo señal red, 54 sin señal directa. Ninguna categoría es un dictamen funcional; registrar los 125 recorridos con un dispositivo Android.
- `npm run check:offline-roundtrip`: 33 scripts PASS, salida 0. Nuevo test ejecuta repositorio de ranking y guard real con doble Supabase y almacenamiento sintético; cubre token, cambio de cuenta, invalidación, error de disco, offline, vacío y orden estático de hidratación en las tres pantallas. No es prueba funcional completa de los seis transportes.
- `check-routes` 124 rutas/390 referencias; `check-navigation-smoke` 125 pantallas/570 manejadores, 9 pantallas de staff/58 manejadores; `check-source-integrity`, `check-client-ux-clarity`: PASS.
- No typecheck integral ni verify:release ni Android real en la copia parcial; no APK, OTA, Supabase, main o producción.
- Auditoría de excepciones detectó una captura sin diagnóstico en verificación de personal. Añadido diagnóstico mediante devWarn existente, sin cambiar política de autorización. Reejecutados audit:silent-catches, check-keyed-async-boundary y test-offline-session-startup: PASS.
