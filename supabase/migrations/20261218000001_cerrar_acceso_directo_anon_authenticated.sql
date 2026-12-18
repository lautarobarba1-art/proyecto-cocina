-- Cierra el acceso directo a la base para los roles `anon` y `authenticated`.
--
-- NO APLICAR sin leer esto. Preparada el 2026-12-18 a partir de una auditoría
-- de solo lectura sobre producción (consultas a pg_policies y a
-- information_schema.role_table_grants).
--
-- Contexto
--   * El sitio y el panel de admin leen y escriben SIEMPRE con la llave de
--     servicio (service_role, vía getSupabaseAdmin). La sesión del usuario solo
--     se usa para saber quién inició sesión (auth.getUser), no para consultar
--     tablas. Por eso las políticas de `authenticated` y los permisos amplios de
--     `anon`/`authenticated` no los usa ninguna parte del código.
--   * En producción existen estas políticas, creadas a mano (no figuran en
--     ninguna migración del repo):
--       classes_authenticated_all, reservations_authenticated_all,
--       reservations_authenticated_read
--     Dan lectura/escritura total a cualquier usuario logueado. Hoy es inocuo
--     porque solo hay 2 cuentas, pero dependería de que el registro libre de
--     usuarios esté apagado.
--   * `anon` y `authenticated` tienen además TODOS los permisos de tabla
--     (incluido TRUNCATE) sobre las tablas de `public`. RLS los frena, pero es
--     una sola capa de protección.
--
-- Qué hace
--   1. Elimina las 3 políticas de usuarios logueados.
--   2. Quita todos los permisos de `anon` y `authenticated` sobre las tablas
--      con datos personales.
--   3. Sobre `classes` y la vista `classes_with_availability` deja únicamente
--      SELECT (el catálogo público es de lectura). Se conserva la política
--      `classes_public_read`.
--
-- Qué NO toca
--   * Datos, usuarios, contraseñas, sesiones, Storage, funciones ni cron.
--   * service_role (la llave del servidor conserva todo su acceso).
--
-- Cómo probar después de aplicar
--   * Entrar al panel (/admin) con la cuenta de siempre.
--   * Abrir una clase, ver el listado de reservas y de consultas.
--   * Ver /clases y /calendario como visitante.
--   * Crear una reserva de prueba desde el formulario público.
--
-- Cómo deshacer (rollback): ver el bloque comentado al final del archivo.

begin;

-- 1) Políticas de usuarios logueados (no usadas por la app).
drop policy if exists "classes_authenticated_all" on public.classes;
drop policy if exists "reservations_authenticated_all" on public.reservations;
drop policy if exists "reservations_authenticated_read" on public.reservations;

-- 2) Tablas con datos personales o internas: sin acceso directo.
revoke all on table public.reservations from anon, authenticated;
revoke all on table public.inquiries from anon, authenticated;
revoke all on table public.notification_log from anon, authenticated;
revoke all on table public.challenge_submissions from anon, authenticated;
revoke all on table public.recetas from anon, authenticated;

-- 3) Catálogo público: solo lectura.
revoke insert, update, delete, truncate, references, trigger
  on table public.classes from anon, authenticated;
revoke insert, update, delete, truncate, references, trigger
  on table public.classes_with_availability from anon, authenticated;

commit;

-- ---------------------------------------------------------------------------
-- ROLLBACK (no se ejecuta; copiar y pegar solo si algo del panel deja de
-- cargar datos tras aplicar la migración):
--
-- begin;
-- create policy "classes_authenticated_all" on public.classes
--   for all to public
--   using (auth.role() = 'authenticated')
--   with check (auth.role() = 'authenticated');
-- create policy "reservations_authenticated_all" on public.reservations
--   for all to public
--   using (auth.role() = 'authenticated')
--   with check (auth.role() = 'authenticated');
-- create policy "reservations_authenticated_read" on public.reservations
--   for select to public
--   using (auth.role() = 'authenticated');
-- grant all on table public.reservations, public.inquiries, public.notification_log,
--   public.challenge_submissions, public.recetas, public.classes,
--   public.classes_with_availability to anon, authenticated;
-- commit;
-- ---------------------------------------------------------------------------
