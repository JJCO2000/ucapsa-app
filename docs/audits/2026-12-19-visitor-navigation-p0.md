# P0 — navegación pública unificada (19 dic 2026)

Base: 86ec56e8a399792f2757de7250de71a1ec066328. Sin cambios en main, backend, build ni migración de datos.

## Visitante

- Tras comprobar identidad local, si no hay usuario, el Stack original se monta aunque Auth siga pendiente o falle. No se sustituye por el catálogo reducido. Cliente/socio con concesión verificada mantiene su navegación.
- Stack.Protected y Tabs.Protected excluyen enlaces directos privados, no sólo href. La prueba enumera rutas reales para exigir clasificación de nuevas rutas. La cuenta no verificada y staff aún conservan puerta restrictiva; sin privilegios desde caché. Web mantiene su puerta original.
- Perfil visitante conserva acciones y reintento en su pantalla. Inicio, Avisos y Calendario reutilizan repositorios públicos y un único servicio de eventos de reconexión/primer plano acotado a foco, sin polling. El modelo sigue el contraste previo con Now in Android 2982e63 (lectura local, sincronización separada).
- Restaurante y aviso legal requieren revisión independiente de última copia frente a publicación/consentimiento vigente; WhatsApp y Auth requieren red.

## Evidencia

31 scripts de check:offline-roundtrip y check-source-integrity aprobados. Prueba real de componentes con dobles JSX/hooks: visitante Auth pendiente/error/reconexión, rutas privadas excluidas, perfil original, cliente/socio y staff autorizado, eventos y limpieza. No sustituye typecheck integral, verify:release ni Android físico. Referencia de rutas protegidas Expo Router: https://docs.expo.dev/router/advanced/protected/.

## Siguiente fase: personal

Trainer-home espera seis consultas remotas en Promise.all y borra days en error/foco; trainer-classes, trainer-exams y trainer-more requieren auditoría por operación. Admin-home carga indicadores y horarios del servidor; admin-clients, admin-classes, admin-payments, admin-more y subrutas requieren la misma política. Superadmin conserva rutas y operaciones autorizadas sin otorgar derechos desde caché.

Primero reutilizar campos públicos de horarios/calendario y clasificar datos privados mínimos por cuenta/rol. No persistir roster, pagos, contactos ni datos de terceros en AsyncStorage. Separar capacidad de presentación local y autoridad remota; diseñar concesión vinculada a instalación/cuenta, revocación, cierre de sesión y prueba SQLCipher nativa. No modificar isAdmin/isTrainer o capabilities basándose sólo en rol cacheado. Probar fuente local, ausente vs cero, errores, reanudación, aislamiento y navegación real. La APK anterior sigue en test/ucapsa-offline-preview; no recompilar sin incorporar correcciones y autorización.
