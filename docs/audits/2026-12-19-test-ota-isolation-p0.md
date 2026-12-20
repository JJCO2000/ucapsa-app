# UCAPSA TEST — preparación Android con OTA aislado
Base 0aeb2d0d1add544d6e86089bb00f7b7cc506b708. Rama fix/offline-unified-navigation-p0.

## Evidencia de la compilación previa
GitHub Actions: https://github.com/JJCO2000/ucapsa-app/actions/runs/49412514260 (ejecución 4, success; commit d2e84dcccb008a390ba51f645194041f78c2a3f4).
UCAPSA TEST 1.0.1, com.jjcc2000.ucapsaapp.test, perfil preview. SDK 57, RN 0.86.3, expo-updates ~57.0.26, PowerSync 2.4.4, OP-SQLite 17.1.0 y sqlcipher=true en manifiesto. Configuración updates.enabled=false impedía aplicar nuevas OTAs. No certifica SQLCipher físico. La APK anterior no incluye la sonda nueva y no debe instalarse de nuevo como validación P0.

## Configuración preparada (no ejecutada)
- Nuevo perfil preview-ota extiende preview sin duplicar su configuración. Canal exclusivo ucapsa-test-offline. Configuración dinámica habilita OTA sólo por opción explícita en TEST Android, con el paquete de prueba, entorno y controles existentes. El app.json base y perfiles existentes no cambian; no se activa OTA en producción ni en Play review.
- Runtime fingerprint, conforme documentación Expo: evita updates incompatibles tras cambios que afecten la capa nativa. La versión concreta y compatibilidad se verifican en el binario y antes de publicar cada OTA.
- OTA ON_LOAD, useEmbeddedUpdate true y fallbackToCacheTimeout 0; conserva arranque con código instalado/cacheado y no espera descargar internet. No cambia rutas, pantallas, repositorios, sesiones o permisos.
- Workflow de build existente mantiene disparo manual, actor JJCO2000 y environment preview; la nueva opción sólo permite compilar desde fix/offline-unified-navigation-p0 si hay confirmación explícita de cuota gratuita. Perfil previo sigue limitado a su rama previa. No se lanzó workflow ni se cambió rama test/ucapsa-offline-preview. No se añadió un workflow de publicación OTA; el existente continúa sin cambios y su canal no es el nuevo.
- Antes de autorizar cualquier OTA, confirmar el canal y runtime del binario, ejecutar verify:release (incluido test de regresión de Stack y rutas originales, test SQLCipher y nuevo gate de configuración); verificar físicamente arranque offline en Android y sonda SQLCipher del commit de trabajo. No publicar paquetes incompatibles ni usar canal preview/main anterior para este TEST. La aprobación futura se requiere por separado.

## Coste
Fuentes oficiales https://expo.dev/pricing y https://docs.expo.dev/billing/plans/ y https://docs.expo.dev/billing/usage-based-pricing/: plan Free USD 0/mes, 15 compilaciones Android y 15 iOS en cola de baja prioridad por mes y 1,000 usuarios activos mensuales para updates (sujeto a cuotas de transferencia). Free no permite sobrecostos; planes pagados pueden facturar excedentes. No se pudo verificar plan/cuota real de jjcc2000: https://expo.dev/accounts/jjcc2000/settings/billing solicita login. Revisar antes de autorizar una compilación: plan vigente, cuota Android restante, cuota Update, costo estimado cero y cualquier uso GitHub Actions. Confirmación de casilla es declaración del propietario, no verificación automática de facturación. No modificar subscripciones ni iniciar compilación/OTA.

Referencias técnicas: https://docs.expo.dev/versions/v57.0.0/config/app/ y https://docs.expo.dev/eas-update/runtime-versions/. No reemplazar Offline First por mera actualización OTA.

## Pruebas
Nuevo gate ejecuta configuración efectiva, flags, restricciones negativas de perfil/paquete/plataforma, verificador build-env con credenciales ficticias, fallback local y workflow manual. check:offline-roundtrip incluye la prueba. Validación integral release y binario pendientes. No modificar producción, Supabase, main, ni gastar cuota.
