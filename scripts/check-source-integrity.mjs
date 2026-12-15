import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const failures = [];
function read(rel) { return fs.readFileSync(path.join(root, rel), 'utf8'); }
function must(rel, pattern, label) { if (!pattern.test(read(rel))) failures.push(label); }
function mustNot(rel, pattern, label) { if (pattern.test(read(rel))) failures.push(label); }

must('src/lib/supabase.ts', /createClient<Database>/, 'Supabase client no está tipado con Database.');
must('src/lib/supabase.ts', /database\.types/, 'Supabase client no usa los tipos canónicos.');
const generated = read('src/types/database.generated.ts');
if (!/export (type|interface) Database/.test(generated)) failures.push('Falta Database generado desde Supabase.');
mustNot('src/types/database.types.ts', /Record<string,\s*never>/, 'Sigue activo el placeholder Record<string, never>.');
if (!/client_event_id: string \\| null/.test(generated)) failures.push('Los tipos generados perdieron client_event_id para sincronización offline.');
if (!/p_captured_at: string/.test(generated)) failures.push('Los tipos generados perdieron la hora real de captura offline.');
must('src/types/database.helpers.ts', /database\.types/, 'Los helpers de base no usan los tipos canónicos.');

mustNot('src/app/(tabs)/dog.tsx', /account-settings\?section=profile/, 'Mi perro volvió a mezclar datos de cuenta con la ficha del perro.');
must('src/app/(tabs)/dog.tsx', /\/client\/dog-profile\?dogId=/, 'Mis perros perdió el acceso explícito al perfil del perro seleccionado.');
must('src/app/(tabs)/dog.tsx', /useLocalSearchParams/, 'Mi perro dejó de aceptar el dogId de navegación contextual.');
must('src/app/(tabs)/dog.tsx', /loadRunRef/, 'Mi perro perdió la guarda contra respuestas asíncronas obsoletas.');
must('src/app/(tabs)/dog.tsx', /cacheScopeRef/, 'Mi perro dejó de limpiar el estado al cambiar de usuario.');
mustNot('src/app/(tabs)/dog.tsx', /selectedHistory|historyExpanded/, 'Mis perros volvió a desplegar historial secundario dentro del overview.');
must('src/app/(tabs)/dog.tsx', /!programWarning && selectedActive\[0\]/, 'Mis perros dejó de aislar el entrenamiento actual.');
must('src/app/(tabs)/dog.tsx', /\/client\/dog-achievements\?dogId=/, 'Mis perros perdió el acceso breve a logros.');
must('src/app/(tabs)/dog.tsx', /\/client\/dog-history\?dogId=/, 'Mis perros perdió el acceso breve al historial dedicado.');

mustNot('src/app/admin/classes.tsx', /TextInput\s+value=\{form\.dogName\}/, 'Admin Clases aún usa perro como texto libre al crear.');
mustNot('src/app/admin/classes.tsx', /TextInput\s+value=\{editForm\.dogName\}/, 'Admin Clases aún usa perro como texto libre al editar.');
mustNot('src/app/admin/customer-class.tsx', /<Field label="Perro"/, 'Ficha de clase aún usa perro como texto libre.');

must('supabase/functions/send-announcement-reminders/index.ts', /update\(\{ status: 'sending' \}\)[\s\S]{0,220}eq\('status', 'draft'\)[\s\S]{0,220}select\('id'\)[\s\S]{0,120}maybeSingle\(\)/, 'Recordatorios de anuncios perdió el claim atómico draft -> sending.');
must('supabase/functions/send-announcement-reminders/index.ts', /if \(!claimedCampaign\) \{[\s\S]{0,180}continue;/, 'Recordatorios de anuncios puede volver a enviar una campaña tomada por otra ejecución.');

mustNot('src/services/notifications.service.ts', /p_(device_name|device_id|app_ownership|app_version|project_id):[^\r\n]*\?\? null/, 'RPC de notificaciones envía null a argumentos opcionales tipados.');
for (const rel of ['src/services/program-schedules.service.ts', 'src/services/program-attendance.service.ts']) {
  mustNot(rel, /p_(cycle_start_date|schedule_id|change_note|notes):[^\r\n]*(\?\? null|\|\| null)/, `${rel} envía null a argumentos RPC opcionales tipados.`);
}

for (const rel of ['src/app/admin/classes.tsx', 'src/app/admin/customer-class.tsx', 'src/services/program-enrollments.service.ts']) {
  must(rel, /dogId/, `${rel} no conserva dogId como relación explícita.`);
}

must('src/constants/programCompletion.ts', /PROGRAM_COMPLETION_ACHIEVEMENT_CODES/, 'Falta el registro central de logros por programa.');
must('src/services/achievements.service.ts', /getProgramCompletionAchievementCode/, 'Logros no usa el registro central de finalización de programas.');
mustNot('src/services/achievements.service.ts', /function\s+programCompletionAchievementCode/, 'Logros volvió a duplicar el mapeo programa -> medalla.');
for (const rel of ['src/services/memberships-client.service.ts', 'src/services/memberships-admin.service.ts']) {
  mustNot(rel, /from\('payments'\)\.delete\(\)/, `${rel} volvió a borrar pagos históricos.`);
  mustNot(rel, /from\('memberships'\)\.delete\(\)/, `${rel} volvió a borrar la membresía histórica.`);
}
mustNot('src/services/program-enrollments.service.ts', /attendancesCount\?:|payload\.attendances_count\s*=/, 'Programas volvió a permitir editar el contador derivado de asistencias.');
mustNot('src/services/program-enrollments.service.ts', /deleteProgramEnrollment|from\('program_enrollments'\)\.delete\(\)/, 'Programas volvió a borrar inscripciones y su historial dependiente.');
must('supabase/sql/ucapsa-program-enrollment-history-protection.sql', /revoke delete on table public\.program_enrollments[\s\S]*from authenticated/i, 'Backend volvió a permitir DELETE físico de inscripciones.');
must('supabase/sql/ucapsa-membership-status-lifecycle.sql', /payment_obligations[\s\S]*cancelled_at[\s\S]*due_date > current_date/i, 'La baja canónica dejó de cancelar sólo obligaciones futuras.');
must('supabase/sql/ucapsa-membership-status-lifecycle.sql', /payments[\s\S]*status = 'paid'[\s\S]*voided_at is null[\s\S]*> 0\.005/i, 'La baja canónica dejó de preservar saldo histórico y pagos efectivos al cancelar futuro.');
for (const rel of ['src/services/memberships-eligibility.service.ts', 'src/services/memberships-client.service.ts', 'src/services/memberships-admin.service.ts']) {
  mustNot(rel, /membership_delete_requests|requestPermanentMembershipDeletion|approveMembershipDeleteRequest|rejectMembershipDeleteRequest/, `${rel} volvió a mantener un segundo flujo de baja fuera del lifecycle canónico.`);
}
must('src/services/memberships-eligibility.service.ts', /getMyMembershipEligibility/, 'Membresía no tiene una consulta canónica de elegibilidad.');
must('src/services/memberships-eligibility.service.ts', /program_completion_achievement/, 'Membresía perdió el fallback de evidencia histórica por logro de programa.');
must('src/app/client/membership.tsx', /getMyMembershipEligibility/, 'Pantalla de membresía no usa la elegibilidad canónica.');
mustNot('src/app/client/membership.tsx', /isMembershipEligibleFromPrograms\(programs\)/, 'Pantalla de membresía volvió a decidir elegibilidad desde una lista local de programas.');
mustNot('src/components/attendance/AttendanceScanner.tsx', /isMembershipActiveToday/, 'Escáner volvió a expirar socios activos por fecha.');
must('src/components/attendance/AttendanceScanner.tsx', /cachedMembership\?\.data\.status === 'active'/, 'Escáner no permite usar la membresía activa guardada sin conexión.');
mustNot('src/app/client/attendance-history.tsx', /!enrollmentId\)\s*return/, 'Historial de asistencias volvió a exigir enrollmentId y rompe APROVECHASTE desde Home.');
must('src/app/client/attendance-history.tsx', /Historial de asistencias/, 'Falta la vista agregada de asistencias desde APROVECHASTE.');
must('supabase/sql/ucapsa-membership-lifetime-and-comandos-progression.sql', /new\.end_date := null/, 'Backend perdió la regla de membresía activa sin vencimiento por fecha.');
must('src/services/customer-value-merge.service.ts', /membership_lifetime_normalized/, 'Snapshot de Inicio perdió la normalización de membresía vitalicia.');
for (const rel of ['src/services/memberships.domain.ts', 'src/services/memberships-client.service.ts']) {
  mustNot(rel, /todayKey\s*>\s*end|return\s+'expired'\s*;[\s\S]{0,80}end_date/, `${rel} volvió a expirar una membresía activa por end_date.`);
}
mustNot('src/app/(tabs)/services.tsx', /getLifetimeMembershipStatus|effective\s*===\s*'expired'[\s\S]{0,120}return\s*'active'/, 'Servicios volvió a crear una segunda normalización de membresía vitalicia.');
mustNot('src/app/client/membership.tsx', /La vigencia termino|Vigencia:\s*\{offlineDateLabel\(cachedMembership\.start_date\)\}/, 'La pantalla de membresía volvió a presentar una fecha de fin como vencimiento de una membresía activa.');
must('src/app/admin/scanner.tsx', /getMembershipEffectiveStatusLabel\(getMembershipEffectiveStatus\(result\.row\.membership\)\)/, 'Scanner dejó de usar el estado efectivo canónico de membresía.');
mustNot('src/app/admin/scanner.tsx', /expiredByDate|membership\.end_date/, 'Scanner volvió a inferir vencimiento de una membresía activa por fecha.');
must('src/app/admin/scanner.tsx', /label="Duracion" value="Toda la vida de tu perro"/, 'Scanner dejó de comunicar la duración vitalicia de la membresía.');


must('src/screens/home/HomeExperienceScreen.tsx', /loadRunRef/, 'Inicio perdió la guarda contra respuestas asíncronas obsoletas.');
must('src/screens/home/HomeExperienceScreen.tsx', /mergeCustomerValueSnapshotWithCache/, 'Inicio volvió al fallback todo-o-nada en vez de mezclar por fuente.');
mustNot('src/screens/home/HomeExperienceScreen.tsx', /new Date\(selectedAnnouncement\?\.announcement_date\)/, 'Inicio volvió a parsear una fecha civil de aviso como UTC.');
must('src/services/customer-value-merge.service.ts', /cached_fallback:/, 'Falta trazabilidad de qué fuente de Inicio cayó a caché.');
must('src/screens/home/HomeExperienceScreen.tsx', /nextClass[\s\S]*find\(\(program\) => program\.enrollmentId === nextClass\.enrollmentId\)/, 'Inicio volvió a elegir un programa principal arbitrario en vez del asociado a la próxima clase.');
must('src/screens/home/HomeExperienceScreen.tsx', /recentAchievement\.dogId/, 'Inicio perdió el perro asociado al logro reciente.');
must('src/screens/home/HomeExperienceScreen.tsx', /\/client\/dog-achievements\?dogId=/, 'El logro formal de Inicio dejó de abrir los logros del perro correcto.');
must('src/services/customer-value.service.ts', /sourceId: string \| null;\s*dogId: string \| null;\s*dogName: string \| null;/, 'El snapshot de Inicio dejó de conservar la identidad del perro en logros.');
must('src/services/customer-value.service.ts', /dogId,\s*dogName:/, 'El snapshot de Inicio dejó de mapear el perro real del logro.');

must('src/services/attendance-outbox.service.ts', /LocalStorage/, 'El QR perdió la cola local persistente.');
must('src/services/attendance-sync.service.ts', /p_client_event_id/, 'El QR perdió la clave idempotente de sincronización.');
must('src/services/attendance-sync.service.ts', /p_captured_at/, 'El QR dejó de conservar la hora real de captura offline.');
for (const rel of ['src/services/attendance-outbox.service.ts', 'src/services/attendance-sync.service.ts']) {
  mustNot(rel, /as never/, `${rel} volvió a saltarse los tipos de Supabase.`);
}
mustNot('src/services/member-visits.service.ts', /as never/, 'Visitas de socio volvió a saltarse los tipos de Supabase.');
must('src/services/client-offline-sync.service.ts', /flushPendingAttendanceOperations/, 'El arranque dejó de reintentar asistencias y visitas pendientes.');
must('src/services/attendance-outbox.service.ts', /createKeyedMutationSerializer/, 'La cola offline perdió la serialización canónica de mutaciones locales.');
must('src/services/attendance-sync.service.ts', /createKeyedInFlightCoalescer/, 'La sincronización QR perdió la deduplicación canónica de operaciones simultáneas.');
must('src/services/value-exposure-outbox.service.ts', /createKeyedMutationSerializer/, 'La cola de exposición de valor perdió la serialización canónica.');
must('src/services/value-exposure-outbox.service.ts', /createKeyedInFlightCoalescer/, 'La cola de exposición de valor perdió la deduplicación canónica.');
must('src/app/_layout.tsx', /AppState\.addEventListener\('change'/, 'La app dejó de escuchar el regreso a primer plano para reintentar la cola offline.');
must('src/app/_layout.tsx', /flushPendingClientWrites\(user\.id\)/, 'La app dejó de reintentar la cola offline al volver a primer plano.');
must('src/components/attendance/AttendanceScanner.tsx', /queueClassAttendance/, 'El escáner de clases volvió a escribir solo en red.');
must('src/components/attendance/AttendanceScanner.tsx', /queueMemberVisit/, 'El escáner de socios volvió a escribir solo en red.');
must('supabase/sql/ucapsa-offline-attendance-outbox.sql', /program_attendances_enrollment_client_event_unique_idx/, 'Backend perdió idempotencia de asistencias offline.');
must('supabase/sql/ucapsa-offline-attendance-outbox.sql', /member_visits_user_client_event_unique_idx/, 'Backend perdió idempotencia de visitas offline.');
must('supabase/sql/ucapsa-offline-attendance-outbox.sql', /interval '7 days'/, 'Backend perdió el límite de antigüedad para capturas offline.');

must('src/app/(tabs)/classes.tsx', /Tu programa y próximas sesiones/, 'Clases perdió el encabezado compacto orientado al programa actual.');
mustNot('src/app/(tabs)/classes.tsx', /ClientPageHeader/, 'Clases volvió al hero compartido que ocupa demasiado espacio vertical.');
mustNot('src/app/(tabs)/classes.tsx', /router\.push\('\/attendance'/, 'Clases volvió a saltarse la ficha particular antes de Registrar asistencia.');
must('src/app/(tabs)/classes.tsx', /\/client\/class-detail\?enrollmentId=/, 'Clases perdió el acceso al detalle del programa.');
must('src/app/(tabs)/classes.tsx', />Ver detalle</, 'Clases perdió la acción explícita para abrir la ficha particular.');
must('src/app/client/class-detail.tsx', /router\.push\('\/attendance'/, 'Detalle de clase perdió la acción concreta Registrar asistencia.');
must('src/app/client/class-detail.tsx', /loadRunRef/, 'Detalle de clase perdió la guarda contra respuestas asíncronas obsoletas.');
must('src/app/(tabs)/classes.tsx', /Mostrando clases guardadas/, 'Clases perdió el aviso de datos offline guardados.');
must('src/hooks/useClientClassCatalog.ts', /active && identity\.current\.userId === userId/, 'Clases perdió la guarda contra respuestas asíncronas obsoletas.');
must('src/hooks/useClientClassCatalog.ts', /stored\?\.scope === userId && stored\.generation === generation/, 'Clases dejó de limpiar el estado al cambiar de usuario.');
mustNot('src/app/(tabs)/classes.tsx', /courseStages|CompactRouteCard|RUTA DE|>Tu ruta</, 'Clases volvió a duplicar la ruta de progreso que pertenece a Mi perro.');

must('src/services/program-next-session.service.ts', /getProgramScheduleFromTimeline/, 'La próxima sesión dejó de respetar versiones de horario.');
must('src/services/program-next-session.service.ts', /syncClientClassSchedules/, 'La próxima sesión debe consultar horarios y cancelaciones persistidos en el mismo repositorio.');
must('src/services/program-next-session.service.ts', /resolveNextProgramSessionAcrossEnrollments/, 'Falta el selector canónico de próxima sesión entre inscripciones.');
must('src/hooks/useClientClassCatalog.ts', /resolveNextProgramSessions\(rows/, 'Clases dejó de usar el selector canónico de próxima sesión.');
must('src/app/client/class-detail.tsx', /getCanonicalNextProgramSessions/, 'Detalle de clase dejó de usar el selector canónico de próxima sesión.');
must('src/services/customer-value.service.ts', /resolveNextProgramSessionAcrossEnrollments/, 'Inicio dejó de usar el selector canónico de próxima sesión.');
must('src/services/member-visits.service.ts', /export async function getMemberVisitSummaryForUser/, 'Visitas perdió el resumen canónico por usuario.');
must('src/services/customer-value.service.ts', /getMemberVisitSummaryForUser/, 'Customer Value dejó de consumir el resumen canónico de visitas.');
must('src/services/customer-value.service.ts', /getCurrentSession/, 'Customer Value dejó de consumir la sesión desde auth.service.ts.');
mustNot('src/services/customer-value.service.ts', /lib\/supabase|\bsupabase\.(?:from|rpc|auth|storage)\b/, 'Customer Value volvió a saltarse servicios canónicos y tocar Supabase directamente.');

mustNot('src/app/(tabs)/classes.tsx', /getNextProgramScheduleDate/, 'Clases volvió a calcular la próxima sesión con una regla paralela.');
mustNot('src/app/client/class-detail.tsx', /getNextProgramScheduleDate/, 'Detalle de clase volvió a calcular la próxima sesión con una regla paralela.');

must('src/app/(tabs)/services.tsx', /Tu membresía y accesos UCAPSA/, 'Servicios perdió el encabezado compacto orientado al acceso del cliente.');
must('src/app/(tabs)/services.tsx', /TU ACCESO DE SOCIO/, 'Servicios perdió los accesos rápidos de socio.');
must('src/app/(tabs)/services.tsx', /\/client\/membership/, 'Servicios perdió el acceso a Membresía.');
must('src/app/(tabs)/services.tsx', /label="Competencia"[\s\S]{0,120}router\.push\('\/dog'/, 'Servicios perdió el acceso canónico a Competencia por perro.');
must('src/app/(tabs)/services.tsx', /\/client\/member-visits/, 'Servicios perdió el historial de visitas.');
must('src/app/(tabs)/services.tsx', /router\.push\('\/restaurant'/, 'Servicios perdió el menú del restaurante.');
must('src/app/(tabs)/services.tsx', /router\.push\('\/reviews'/, 'Servicios perdió el flujo de reseña en Google.');
must('src/app/(tabs)/services.tsx', /readClientResource<MembershipOfflineSummary>/, 'Servicios perdió la lectura offline de membresía.');
must('src/app/(tabs)/services.tsx', /OfflineDataNotice/, 'Servicios perdió el aviso de datos guardados.');
must('src/app/(tabs)/services.tsx', /loadRunRef/, 'Servicios perdió la guarda contra respuestas asíncronas obsoletas.');
must('src/app/(tabs)/services.tsx', /cacheScopeRef/, 'Servicios dejó de limpiar el estado al cambiar de usuario.');
mustNot('src/app/(tabs)/services.tsx', /subtitle="Membresía, restaurante, compras y contacto directo con UCAPSA\."/, 'Servicios volvió al hero grande y redundante del diseño anterior.');

must('src/services/payment-settings.service.ts', /export function normalizeClabe/, 'Pagos perdió la normalización canónica de CLABE.');
must('src/services/payment-settings.service.ts', /export function isValidClabe/, 'Pagos perdió la validación canónica de CLABE.');
must('src/app/(tabs)/payments.tsx', /withOperationTimeout\(getPaymentSettings\(\), DEFAULT_READ_TIMEOUT_MS, 'payments-bank-settings'\)/, 'Pagos dejó de leer la CLABE vigente desde la configuración administrada.');
must('src/app/(tabs)/payments.tsx', /setBankSettings\(null\)/, 'Pagos volvió a conservar datos bancarios anteriores durante una nueva verificación.');
must('src/app/(tabs)/payments.tsx', /settings\?\.is_active[\s\S]*isValidClabe\(settings\.clabe\)[\s\S]*settings\.bank_name\?\.trim\(\)[\s\S]*settings\.account_holder\?\.trim\(\)/, 'Pagos dejó de exigir banco, titular y CLABE válida antes de mostrar el dato.');
must('src/app/(tabs)/payments.tsx', /CLABE UCAPSA/, 'Pagos perdió la tarjeta compacta de CLABE.');
must('src/app/(tabs)/payments.tsx', /const clabe = normalizeClabe\(bankSettings\?\.clabe\)/, 'Pagos dejó de normalizar la CLABE antes de copiarla.');
must('src/app/(tabs)/payments.tsx', /!isValidClabe\(clabe\)/, 'Pagos dejó de revalidar la CLABE antes de copiarla.');
must('src/app/(tabs)/payments.tsx', /\/client\/payment-obligations/, 'Pagos perdió el acceso al listado de cargos.');
must('src/app/(tabs)/payments.tsx', /\/client\/payment-obligation-detail\?obligationId=/, 'Pagos perdió el acceso a la ficha de cargo.');
must('src/app/(tabs)/payments.tsx', /\/client\/payment-detail\?paymentId=/, 'Pagos perdió el acceso al detalle de pago.');
must('src/app/(tabs)/payments.tsx', /loadRunRef/, 'Pagos perdió la guarda contra respuestas asíncronas obsoletas.');
must('src/app/(tabs)/payments.tsx', /cacheScopeRef/, 'Pagos dejó de limpiar el estado al cambiar de usuario.');
must('src/app/client/payment-obligation-detail.tsx', /\/client\/payment-transfer\?obligationId=/, 'La ficha de cargo perdió la acción concreta Transferir.');
must('src/app/client/payment-transfer.tsx', /withOperationTimeout\(getPaymentSettings\(\)/, 'Transferir dejó de verificar los datos bancarios en vivo.');
must('src/app/client/payment-transfer.tsx', /setSettings\(null\)/, 'Transferir volvió a conservar datos bancarios anteriores durante una nueva verificación.');
must('src/app/client/payment-transfer.tsx', /isValidClabe\(settings\.clabe\)/, 'Transferir volvió a habilitar una cuenta sin validar la CLABE de 18 dígitos.');
must('src/app/client/payment-transfer.tsx', /!isValidClabe\(clabe\)/, 'La acción de copiar CLABE dejó de validar el dato antes de copiarlo.');
must('src/app/client/payment-transfer.tsx', /loadRunRef/, 'Transferir perdió la guarda contra respuestas asíncronas obsoletas.');
mustNot('src/services/client-read-cache.service.ts', /paymentSettings/, 'Los datos bancarios volvieron a ser elegibles para caché local.');

const scanRoots = ['src', 'scripts'];
function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

for (const scanRoot of scanRoots) {
  const absoluteRoot = path.join(root, scanRoot);
  for (const file of walk(absoluteRoot).filter((value) => /\.(ts|tsx|mjs|js)$/.test(value))) {
    const relFile = path.relative(root, file).replaceAll('\\', '/');
    const text = fs.readFileSync(file, 'utf8');
    if (/\d{18}/.test(text)) failures.push(`CLABE de 18 dígitos hardcodeada en ${relFile}.`);
    if (relFile.startsWith('src/') && relFile !== 'src/constants/brand.ts' && /#[0-9A-Fa-f]{6}\b/.test(text)) {
      failures.push(`Color HEX duplicado fuera de la fuente canónica src/constants/brand.ts en ${relFile}.`);
    }
    const replacementChar = String.fromCharCode(0xfffd);
    const mojibakeLead = new RegExp(`[${String.fromCharCode(0xc3)}${String.fromCharCode(0xc2)}].`);
    if (text.includes(replacementChar) || mojibakeLead.test(text)) failures.push(`Texto UTF-8 dañado o mojibake detectado en ${relFile}.`);
    const missingEnye = new RegExp('\\ba' + 'nos?\\b', 'i');
    if (missingEnye.test(text)) failures.push(`Texto sin eñe detectado en ${relFile}; usa año/años.`);
  }
}

must('supabase/sql/ucapsa-server-generated-program-qr.sql', /alter column qr_token set default \(gen_random_uuid\(\)\)::text/i, 'Programas perdió la generación segura de QR en PostgreSQL.');
for (const rel of ['src/services/program-enrollments.service.ts', 'src/services/program-attendance.service.ts']) {
  mustNot(rel, /Math\.random\(\)|qr_token:\s*createQrToken\(\)/, `${rel} volvió a generar QR permanentes en cliente.`);
}
for (const rel of ['src/services/memberships-client.service.ts', 'src/services/memberships-admin.service.ts']) {
  mustNot(rel, /Math\.random\(\)|qr_token:\s*createQrToken\(\)/, `${rel} volvió a generar QR permanentes en cliente.`);
}

if (failures.length) {
  console.error('SOURCE INTEGRITY FAIL:');
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}
console.log('SOURCE INTEGRITY OK: tipos, perros, rutas críticas, offline, jerarquía de información, colores SSOT, próxima sesión, pagos bancarios, UTF-8, textos y CLABE revisados.');


