import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase/server";
import { checkReservationsLimit, getIp } from "@/lib/ratelimit";
import {
  notifyReservationConfirmed,
  notifyAdminNewReservation,
} from "@/lib/notifications/notify";
import { siteContact } from "@/lib/site/contact";
import { validateReservationBody } from "@/lib/reservations/validate";

export async function POST(req: Request) {
  const rl = await checkReservationsLimit(getIp(req));
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "too_many_requests" },
      {
        status: 429,
        headers: { "Retry-After": String(rl.retryAfter) },
      },
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return NextResponse.json({ error: "missing_or_invalid_fields" }, { status: 400 });
  }
  const payload = body as Record<string, unknown>;

  // Honeypot: responder "ok" sin hacer nada (no revelar la detección al bot).
  if (payload.honeypot) {
    return NextResponse.json({ ok: true }, { status: 200 });
  }

  // Validar y normalizar tipos, largos, email (minúsculas), teléfono, spots y key.
  const parsed = validateReservationBody(payload);
  if (!parsed.ok) {
    return NextResponse.json(
      { error: "missing_or_invalid_fields", field: parsed.field, message: parsed.message },
      { status: 400 },
    );
  }
  const {
    classId,
    spots,
    customerName,
    customerEmail,
    customerPhone,
    notes,
    idempotencyKey,
  } = parsed.value;

  const supabase = getSupabaseAdmin();

  const { data: classRow } = await supabase
    .from("classes")
    .select("category_event")
    .eq("id", classId)
    .maybeSingle();

  if (classRow?.category_event === "eventos") {
    return NextResponse.json(
      { error: "private_event_not_bookable" },
      { status: 403 },
    );
  }

  // Crear la reserva en una única transacción.
  const { data, error } = await supabase.rpc("create_reservation_atomic", {
    p_class_id: classId,
    p_customer_email: customerEmail,
    p_customer_name: customerName,
    p_customer_phone: customerPhone,
    p_idempotency_key: idempotencyKey,
    p_notes: notes,
    p_spots: spots,
  });

  if (error) {
    console.error("[POST /api/reservations] RPC error:", error);

    if (error.message.includes("cancelled")) {
      return NextResponse.json({ error: "cancelled" }, { status: 409 });
    }
    if (error.message.includes("not_available")) {
      return NextResponse.json({ error: "not_available" }, { status: 409 });
    }
    if (error.message.includes("duplicate")) {
      return NextResponse.json({ error: "duplicate" }, { status: 409 });
    }
    // Unique constraint violation: race condition en idempotency key — la reserva ya existe
    if ((error as { code?: string }).code === "23505") {
      return NextResponse.json({ error: "duplicate" }, { status: 409 });
    }
    // Check constraint violation (ej. reservations_spots_check): la API valida
    // spots <= 15 arriba, pero si el constraint de DB queda desalineado de
    // nuevo en el futuro, esto evita un 500 genérico sin motivo claro.
    if ((error as { code?: string }).code === "23514") {
      return NextResponse.json({ error: "invalid_spots" }, { status: 400 });
    }

    return NextResponse.json({ error: "server_error" }, { status: 500 });
  }

  if (!data || data.length === 0) {
    return NextResponse.json(
      { error: "unknown_error" },
      { status: 500 },
    );
  }

  const created = data[0];
  const reservationId = created.reservation_id;

  // Reintento con la misma idempotency key: la RPC devuelve la reserva original
  // (was_created = false). Solo la exponemos si coincide con esta solicitud
  // (misma clase y mismo email); si no, es una colisión de claves y no se
  // devuelve el id de una reserva ajena. No se reenvían notificaciones.
  if (created.was_created === false) {
    const { data: existing } = await supabase
      .from("reservations")
      .select("class_id, customer_email")
      .eq("id", reservationId)
      .maybeSingle();
    if (
      !existing ||
      existing.class_id !== classId ||
      String(existing.customer_email).toLowerCase() !== customerEmail
    ) {
      return NextResponse.json({ error: "duplicate" }, { status: 409 });
    }
    return NextResponse.json({ ok: true, id: reservationId }, { status: 200 });
  }

  // Obtener datos de la clase para las notificaciones
  const { data: cls } = await supabase
    .from("classes")
    .select("title, date, start_time, end_time, deposit_amount")
    .eq("id", classId)
    .maybeSingle();

  // ============================================
  // 📧 Notificar por email (con timeout interno; nunca revierte la reserva)
  // ============================================
  try {
    await notifyReservationConfirmed(supabase, {
      reservationId,
      classId,
      customerName,
      customerEmail,
      className: cls?.title ?? "(clase)",
      classDateISO: cls?.date ?? "",
      classStartTime: cls?.start_time ?? "",
      classEndTime: cls?.end_time ?? "",
      spots,
      depositAmount:
        cls?.deposit_amount != null
          ? (typeof cls.deposit_amount === "string"
              ? parseFloat(cls.deposit_amount)
              : cls.deposit_amount) * spots
          : null,
      transferHolder: process.env.TRANSFER_ACCOUNT_HOLDER ?? null,
      transferAlias: process.env.TRANSFER_ALIAS ?? null,
      transferCvu: process.env.TRANSFER_CVU ?? null,
      transferBank: process.env.TRANSFER_BANK_NAME ?? null,
    });
  } catch (notifyErr) {
    console.error("[POST /api/reservations] notifyReservationConfirmed error:", notifyErr);
  }

  try {
    await notifyAdminNewReservation(supabase, {
      reservationId,
      classId,
      customerName,
      customerEmail,
      customerPhone,
      className: cls?.title ?? "(clase)",
      classDateISO: cls?.date ?? "",
      spots,
      reviewUrl: `${siteContact.siteUrl}/admin/reservas?estado=pending`,
    });
  } catch (notifyErr) {
    console.error("[POST /api/reservations] notifyAdminNewReservation error:", notifyErr);
  }

  return NextResponse.json({ ok: true, id: reservationId }, { status: 201 });
}
