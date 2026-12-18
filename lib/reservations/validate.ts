/**
 * Validación y normalización del body de POST /api/reservations.
 * Pura (sin red ni DB) para poder testearla.
 */

const EMAIL_RE = /^[^\s@,;<>()]+@[^\s@,;<>()]+\.[^\s@,;<>()]+$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Teléfonos: cualquier formato escrito con dígitos y separadores comunes
// (+54 9 3492 11-1111, (3492) 15-111111, 3492111111, 0054 9 3492 111111...).
// Sin letras. Se valida por cantidad de dígitos (6 a 15, el máximo de E.164).
const PHONE_CHARS_RE = /^[0-9+\-().\s/]+$/;
const PHONE_MIN_DIGITS = 6;
const PHONE_MAX_DIGITS = 15;
// Caracteres de control (salvo \n y \t en notas) que no tienen sentido en estos campos.
// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

export const MAX_NAME = 120;
export const MAX_EMAIL = 254;
export const MAX_NOTES = 1000;
export const MAX_SPOTS = 15;

export type ReservationInput = {
  classId: string;
  spots: number;
  customerName: string;
  customerEmail: string;
  customerPhone: string | null;
  notes: string | null;
  idempotencyKey: string;
};

export type ReservationField =
  | "classId"
  | "spots"
  | "name"
  | "email"
  | "phone"
  | "notes"
  | "idempotencyKey";

export type ValidationResult =
  | { ok: true; value: ReservationInput }
  | { ok: false; field: ReservationField; message: string };

function fail(field: ReservationField, message: string): ValidationResult {
  return { ok: false, field, message };
}

function optionalString(v: unknown): string | null | undefined {
  if (v === undefined || v === null) return null;
  if (typeof v !== "string") return undefined; // tipo inválido
  const t = v.trim();
  return t === "" ? null : t;
}

/**
 * Valida y normaliza. Si algo está mal devuelve el campo y un mensaje en
 * castellano que le explica a la persona qué corregir (se muestra tal cual en
 * el formulario; el mismo código corre en el navegador y en el servidor).
 */
export function validateReservationBody(
  payload: Record<string, unknown>,
  generateKey: () => string = () => crypto.randomUUID(),
): ValidationResult {
  const classId = payload.classId;
  if (typeof classId !== "string" || !UUID_RE.test(classId))
    return fail("classId", "No se pudo identificar la sesión. Elegí un turno de nuevo.");

  // spots: número entero o string de solo dígitos ("2"). Nada de "2abc" ni 2.5.
  const rawSpots = payload.spots ?? 1;
  let spots: number;
  if (typeof rawSpots === "number") spots = rawSpots;
  else if (typeof rawSpots === "string" && /^\d{1,2}$/.test(rawSpots.trim()))
    spots = Number(rawSpots.trim());
  else return fail("spots", `Los lugares tienen que ser un número entero entre 1 y ${MAX_SPOTS}.`);
  if (!Number.isInteger(spots) || spots < 1 || spots > MAX_SPOTS)
    return fail("spots", `Elegí entre 1 y ${MAX_SPOTS} lugares.`);

  const rawName = payload.name ?? payload.customerName;
  if (typeof rawName !== "string" || !rawName.trim())
    return fail("name", "Escribí tu nombre.");
  const customerName = rawName.trim();
  if (customerName.length > MAX_NAME)
    return fail("name", `El nombre es demasiado largo (máximo ${MAX_NAME} caracteres).`);
  if (CONTROL_RE.test(customerName))
    return fail("name", "El nombre tiene caracteres no permitidos. Usá solo letras y espacios.");
  // Un nombre no puede ser solo números/símbolos.
  if (!/\p{L}/u.test(customerName))
    return fail("name", "El nombre tiene que incluir letras (no puede ser solo números o símbolos).");

  const rawEmail = payload.email ?? payload.customerEmail;
  if (typeof rawEmail !== "string" || !rawEmail.trim())
    return fail("email", "Escribí tu correo electrónico.");
  // Se normaliza a minúsculas para que el chequeo de duplicados de la DB no se
  // saltee con variantes de mayúsculas.
  const customerEmail = rawEmail.trim().toLowerCase();
  if (customerEmail.length > MAX_EMAIL)
    return fail("email", `El correo es demasiado largo (máximo ${MAX_EMAIL} caracteres).`);
  if (/[\s,;<>()]/.test(customerEmail) || CONTROL_RE.test(customerEmail))
    return fail(
      "email",
      "El correo tiene que ser una sola dirección, sin espacios, comas, punto y coma ni paréntesis.",
    );
  if (!EMAIL_RE.test(customerEmail))
    return fail("email", "El correo no parece válido. Tiene que verse así: nombre@dominio.com.");

  const phone = optionalString(payload.phone ?? payload.customerPhone);
  if (phone === undefined) return fail("phone", "El teléfono tiene que escribirse con números.");
  if (phone !== null) {
    if (!PHONE_CHARS_RE.test(phone))
      return fail(
        "phone",
        "El teléfono solo puede tener números, espacios y los símbolos + - ( ) . /. Ejemplos: +54 9 3492 55-1234, 3492551234.",
      );
    const digits = phone.replace(/\D/g, "").length;
    if (digits < PHONE_MIN_DIGITS || digits > PHONE_MAX_DIGITS)
      return fail(
        "phone",
        `El teléfono tiene que tener entre ${PHONE_MIN_DIGITS} y ${PHONE_MAX_DIGITS} números (con ${digits} no alcanza o sobra).`,
      );
    // El + solo tiene sentido al principio (código de país).
    if (phone.lastIndexOf("+") > 0)
      return fail("phone", "El + va solo al principio del teléfono, por ejemplo +54 9 3492 55-1234.");
  }

  const notes = optionalString(payload.notes ?? payload.messages);
  if (notes === undefined) return fail("notes", "Las notas tienen que ser texto.");
  if (notes !== null) {
    if (notes.length > MAX_NOTES)
      return fail(
        "notes",
        `Las notas son demasiado largas: tienen ${notes.length} caracteres y el máximo es ${MAX_NOTES}.`,
      );
    if (CONTROL_RE.test(notes))
      return fail("notes", "Las notas tienen caracteres no permitidos. Usá solo texto.");
  }

  // Clave de idempotencia: si falta, se genera (el cliente legítimo siempre
  // manda una). Si viene, debe ser un string corto y seguro.
  let idempotencyKey: string;
  const rawKey = payload.idempotencyKey;
  if (rawKey === undefined || rawKey === null || rawKey === "") {
    idempotencyKey = generateKey();
  } else if (
    typeof rawKey === "string" &&
    rawKey.length >= 8 &&
    rawKey.length <= 100 &&
    /^[A-Za-z0-9_-]+$/.test(rawKey)
  ) {
    idempotencyKey = rawKey;
  } else {
    return fail("idempotencyKey", "No pudimos procesar tu reserva. Recargá la página e intentá de nuevo.");
  }

  return {
    ok: true,
    value: {
      classId,
      spots,
      customerName,
      customerEmail,
      customerPhone: phone,
      notes,
      idempotencyKey,
    },
  };
}
