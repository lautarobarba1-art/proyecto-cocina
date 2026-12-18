-- Verificaciones de SOLO LECTURA para correr en el SQL Editor de Supabase (producción).
-- No modifican nada. No devuelven datos de clientes: solo configuración.
-- Pegá cada bloque por separado y compará con lo esperado.

-- 1) RLS activado en todas las tablas de public. Esperado: rls_enabled = true en todas.
select c.relname as tabla, c.relrowsecurity as rls_enabled
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r'
order by 1;

-- 2) Políticas existentes. Esperado: ninguna (o solo las que conozcas); si hay políticas para anon/authenticated, revisalas.
select schemaname, tablename, policyname, roles, cmd
from pg_policies where schemaname = 'public' order by 2, 3;

-- 3) Permisos de tablas para anon/authenticated. Esperado: nada sensible (clases/reservas/consultas sin acceso).
select grantee, table_name, string_agg(privilege_type, ', ' order by privilege_type) as privilegios
from information_schema.role_table_grants
where table_schema = 'public' and grantee in ('anon', 'authenticated')
group by 1, 2 order by 2, 1;

-- 4) Quién puede ejecutar las funciones. Esperado: create_reservation_atomic, cancel_class_atomic,
--    claim_notification_attempt y complete_notification_attempt SOLO para service_role.
select p.proname as funcion, p.prosecdef as security_definer,
       coalesce(array_to_string(p.proconfig, ','), '') as config,
       has_function_privilege('anon', p.oid, 'execute') as anon_ejecuta,
       has_function_privilege('authenticated', p.oid, 'execute') as auth_ejecuta
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' order by 1;

-- 5) Buckets de Storage y si son públicos. Esperado: 'comprobantes' con public = false.
select id, name, public, file_size_limit, allowed_mime_types from storage.buckets order by 1;

-- 6) Políticas de Storage. Esperado: ninguna para anon sobre 'comprobantes'.
select policyname, roles, cmd, qual, with_check
from pg_policies where schemaname = 'storage' and tablename = 'objects';

-- 7) Usuarios con acceso al panel (solo emails, sin datos sensibles). Esperado: solo los 2 admins.
select email, email_confirmed_at is not null as confirmado, last_sign_in_at
from auth.users order by created_at;

-- 8) Trabajos programados (pg_cron). Esperado: 4 jobs (payment-deadline, class-reminders, notification-retries, admin-checks).
select jobname, schedule, active from cron.job order by 1;

-- 9) Últimas ejecuciones del cron (¿fallan?).
select j.jobname, d.status, d.start_time, left(d.return_message, 120) as mensaje
from cron.job_run_details d join cron.job j using (jobid)
order by d.start_time desc limit 20;

-- 10) Notificaciones fallidas pendientes (sin datos personales).
select event_type, status, retryable, count(*) as cantidad, max(attempt_count) as max_intentos
from public.notification_log
where status = 'failed' group by 1, 2, 3 order by 4 desc;

-- 11) Reservas con comprobante cargado pero canceladas (efecto de la carrera cron vs comprobante, ya corregida).
select count(*) as canceladas_con_comprobante
from public.reservations where status = 'cancelled' and comprobante_url is not null;

-- 12) Reservas duplicadas por email con distinta capitalización en la misma clase.
select class_id, lower(customer_email) as email_normalizado, count(*) as cantidad
from public.reservations where status in ('pending', 'confirmed')
group by 1, 2 having count(*) > 1;

-- 13) Clases con seña vacía o 0 (el cron las cancelaría igual a las 48 h).
select count(*) as clases_sin_senia
from public.classes where category_event <> 'eventos' and coalesce(deposit_amount, 0) <= 0;

-- Fuera de SQL (panel de Supabase / Vercel):
--  * Auth > Providers > Email: confirmar que "Allow new users to sign up" esté DESACTIVADO.
--  * Auth > MFA: activar TOTP para los dos admins si el plan lo permite.
--  * Database > Backups: confirmar que haya backups diarios (o PITR).
--  * Vercel > Settings > Environment Variables: confirmar que existan CRON_SECRET, UPSTASH_REDIS_REST_URL/TOKEN,
--    RESEND_API_KEY, y los flags PAYMENT_DEADLINE_ENABLED / REMINDERS_ENABLED / NOTIFICATION_RETRIES_ENABLED / ADMIN_CHECKS_ENABLED
--    con los valores que querés en producción.
