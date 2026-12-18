/**
 * Validación y normalización del body de POST /api/reservations.
 * Pura (sin red ni DB) para poder testearla.
 */

const EMAIL_RE = /^[^\s@,;<>()]+@[^\s@,;<>()]+\.[^\s@,;<>()]+$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Teléfonos: dígitos, espacios, +, -, paréntesis y puntos. Sin letras.
const PHONE_RE = /^[0-9+\-().\s]{6,30}$/;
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

export type ValidationResult =
  | { ok: true; value: ReservationInput }
  | { ok: false };

function optionalString(v: unknown): string | null | undefined {
  if (v === undefined || v === null) return null;
  if (typeof v !== "string") return undefined; // tipo inválido
  const t = v.trim();
  return t === "" ? null : t;
}

export function validateReservationBody(
  payload: Record<string, unknown>,
  generateKey: () => string = () => crypto.randomUUID(),
): ValidationResult {
  const classId = payload.classId;
  if (typeof classId !== "string" || !UUID_RE.test(classId)) return { ok: false };

  // spots: número entero o string de solo dígitos ("2"). Nada de "2abc" ni 2.5.
  const rawSpots = payload.spots ?? 1;
  let spots: number;
  if (typeof rawSpots === "number") spots = rawSpots;
  else if (typeof rawSpots === "string" && /^\d{1,2}$/.test(rawSpots.trim()))
    spots = Number(rawSpots.trim());
  else return { ok: false };
  if (!Number.isInteger(spots) || spots < 1 || spots > MAX_SPOTS) return { ok: false };

  const rawName = payload.name ?? payload.customerName;
  if (typeof rawName !== "string") return { ok: false };
  const customerName = rawName.trim();
  if (!customerName || customerName.length > MAX_NAME || CONTROL_RE.test(customerName))
    return { ok: false };
  // Un nombre no puede ser solo números/símbolos.
  if (!/\p{L}/u.test(customerName)) return { ok: false };

  const rawEmail = payload.email ?? payload.customerEmail;
  if (typeof rawEmail !== "string") return { ok: false };
  // Se normaliza a minúsculas para que el chequeo de duplicados de la DB no se
  // saltee con variantes de mayúsculas.
  const customerEmail = rawEmail.trim().toLowerCase();
  if (
    customerEmail.length > MAX_EMAIL ||
    !EMAIL_RE.test(customerEmail) ||
    CONTROL_RE.test(customerEmail)
  )
    return { ok: false };

  const phone = optionalString(payload.phone ?? payload.customerPhone);
  if (phone === undefined) return { ok: false };
  if (phone !== null && !PHONE_RE.test(phone)) return { ok: false };

  const notes = optionalString(payload.notes ?? payload.messages);
  if (notes === undefined) return { ok: false };
  if (notes !== null && (notes.length > MAX_NOTES || CONTROL_RE.test(notes)))
    return { ok: false };

  // Clave de idempotencia: si falta, se genera en el servidor (el cliente
  // legítimo siempre manda una). Si viene, debe ser un string corto y seguro.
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
    return { ok: false };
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
