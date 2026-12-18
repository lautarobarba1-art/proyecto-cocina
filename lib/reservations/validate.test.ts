import { test } from "node:test";
import assert from "node:assert/strict";

import { validateReservationBody } from "./validate.ts";

const CLASS_ID = "11111111-1111-4111-8111-111111111111";
const base = () => ({
  classId: CLASS_ID,
  name: "Ana Pérez",
  email: "Ana@Example.com",
  spots: 2,
  idempotencyKey: "11111111-2222-4333-8444-555555555555",
});

test("body válido: normaliza email a minúsculas y recorta espacios", () => {
  const r = validateReservationBody({ ...base(), email: "  Ana@Example.COM ", name: " Ana " });
  assert.ok(r.ok);
  if (r.ok) {
    assert.equal(r.value.customerEmail, "ana@example.com");
    assert.equal(r.value.customerName, "Ana");
    assert.equal(r.value.customerPhone, null);
    assert.equal(r.value.notes, null);
  }
});

test("spots: acepta string de dígitos, rechaza basura y decimales", () => {
  assert.ok(validateReservationBody({ ...base(), spots: "3" }).ok);
  for (const bad of ["2abc", 2.5, 0, 16, -1, "", null, {}, [], "1e1", true]) {
    // null cae al default 1 (campo ausente), el resto debe fallar
    const r = validateReservationBody({ ...base(), spots: bad });
    if (bad === null) assert.ok(r.ok);
    else assert.equal(r.ok, false, `spots=${JSON.stringify(bad)}`);
  }
});

test("tipos inválidos en name/email/phone/notes se rechazan", () => {
  assert.equal(validateReservationBody({ ...base(), name: 123 }).ok, false);
  assert.equal(validateReservationBody({ ...base(), name: ["a"] }).ok, false);
  assert.equal(validateReservationBody({ ...base(), name: "12345" }).ok, false);
  assert.equal(validateReservationBody({ ...base(), email: { a: 1 } }).ok, false);
  assert.equal(validateReservationBody({ ...base(), phone: 1155551234 }).ok, false);
  assert.equal(validateReservationBody({ ...base(), notes: { x: 1 } }).ok, false);
});

test("email: largo máximo, múltiples destinatarios y formato", () => {
  assert.equal(validateReservationBody({ ...base(), email: "a@b.com,c@d.com" }).ok, false);
  assert.equal(validateReservationBody({ ...base(), email: "a b@c.com" }).ok, false);
  assert.equal(
    validateReservationBody({ ...base(), email: "a".repeat(250) + "@x.com" }).ok,
    false,
  );
});

test("teléfono: formato razonable o vacío", () => {
  assert.ok(validateReservationBody({ ...base(), phone: "+54 9 3492 55-1234" }).ok);
  assert.ok(validateReservationBody({ ...base(), phone: "" }).ok);
  assert.equal(validateReservationBody({ ...base(), phone: "llamame" }).ok, false);
});

test("notas: máximo 1000 y sin caracteres de control", () => {
  assert.ok(validateReservationBody({ ...base(), notes: "Soy celíaca\nsin TACC" }).ok);
  assert.equal(validateReservationBody({ ...base(), notes: "x".repeat(1001) }).ok, false);
  assert.equal(validateReservationBody({ ...base(), notes: "hola\u0000" }).ok, false);
});

test("idempotencyKey: se genera si falta, se rechaza si es inválida", () => {
  const r = validateReservationBody({ ...base(), idempotencyKey: undefined }, () => "generated-key-1");
  assert.ok(r.ok);
  if (r.ok) assert.equal(r.value.idempotencyKey, "generated-key-1");
  assert.equal(validateReservationBody({ ...base(), idempotencyKey: "x" }).ok, false);
  assert.equal(validateReservationBody({ ...base(), idempotencyKey: 12345678 }).ok, false);
  assert.equal(validateReservationBody({ ...base(), idempotencyKey: "a".repeat(101) }).ok, false);
});

test("classId debe ser UUID", () => {
  assert.equal(validateReservationBody({ ...base(), classId: "abc" }).ok, false);
  assert.equal(validateReservationBody({ ...base(), classId: 5 }).ok, false);
});
