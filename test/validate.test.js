import assert from "node:assert/strict";
import { test } from "node:test";
import {
  cleanText,
  passwordPolicyError,
  validateCampaign,
  validateCollaboration,
  validateCollaborationStatus,
  validateLogin,
  validatePasswordChange,
} from "../src/validate.js";

test("cleanText normaliza espacios y elimina caracteres de control", () => {
  assert.equal(cleanText("  hola \u0000 mundo \n "), "hola mundo");
  assert.equal(cleanText("a\r\nb\n\n\n\nc", { multiline: true }), "a\nb\n\nc");
  assert.equal(cleanText("<b>texto</b>"), "<b>texto</b>");
  assert.equal(cleanText(42), "");
  assert.equal(cleanText("x".repeat(50), { maxLength: 10 }).length, 11);
});

test("validateLogin exige usuario y contraseña", () => {
  const empty = validateLogin({});
  assert.equal(empty.ok, false);
  assert.ok(empty.fields.username);
  assert.ok(empty.fields.password);

  const ok = validateLogin({ username: " Admin ", password: "clave" });
  assert.equal(ok.ok, true);
  assert.equal(ok.data.username, "admin");

  assert.equal(validateLogin(null).ok, false);
  assert.equal(validateLogin({ username: "x".repeat(65), password: "clave" }).ok, false);
  assert.equal(validateLogin({ username: "admin", password: "x".repeat(201) }).ok, false);
});

test("passwordPolicyError exige longitud y combinación de letras y números", () => {
  assert.match(passwordPolicyError(""), /Ingresá una contraseña/);
  assert.match(passwordPolicyError("corta1"), /al menos 10/);
  assert.match(passwordPolicyError("sololetraslargas"), /letras y números/);
  assert.match(passwordPolicyError("1234567890123"), /letras y números/);
  assert.equal(passwordPolicyError("ClaveSegura123"), null);

  assert.match(
    passwordPolicyError("corta1", { subject: "La contraseña nueva" }),
    /^La contraseña nueva debe tener al menos 10 caracteres\.$/,
  );
});

test("validatePasswordChange aplica la política mínima", () => {
  assert.equal(validatePasswordChange({}).ok, false);
  assert.equal(validatePasswordChange({ currentPassword: "a", newPassword: "corta" }).ok, false);
  assert.equal(validatePasswordChange({ currentPassword: "a", newPassword: "sololetraslargas" }).ok, false);
  assert.equal(validatePasswordChange({ currentPassword: "a", newPassword: "1234567890" }).ok, false);
  assert.equal(validatePasswordChange({ currentPassword: "mismaClave1", newPassword: "mismaClave1" }).ok, false);

  const ok = validatePasswordChange({ currentPassword: "vieja", newPassword: "nuevaClave123" });
  assert.equal(ok.ok, true);
});

test("validateCampaign exige título y descripción válidos", () => {
  assert.equal(validateCampaign({}).ok, false);
  assert.equal(validateCampaign({ title: "ab", description: "corta" }).ok, false);

  const ok = validateCampaign({
    title: "   Huertas   escolares ",
    description: "  Trabajamos con escuelas creando huertas comunitarias. ",
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.data.title, "Huertas escolares");
  assert.equal(ok.data.description, "Trabajamos con escuelas creando huertas comunitarias.");

  const long = validateCampaign({ title: "Título válido", description: "x".repeat(700) });
  assert.equal(long.ok, false);
  assert.ok(long.fields.description);
});

test("validateCollaboration valida datos personales y tipo", () => {
  assert.equal(validateCollaboration({}).ok, false);
  assert.equal(validateCollaboration({ name: "A", email: "x@y.com", type: "dinero" }).ok, false);
  assert.equal(validateCollaboration({ name: "Ana", email: "mal", type: "dinero" }).ok, false);
  assert.equal(validateCollaboration({ name: "Ana", email: "a@b.com", type: "otro" }).ok, false);
  assert.equal(validateCollaboration({ name: "Ana 123", email: "a@b.com", type: "difusion", channel: "Redes" }).ok, false);
});

test("validateCollaboration valida cada tipo de colaboración", () => {
  const base = { name: "Ana María", email: "ana@correo.com" };

  const dinero = validateCollaboration({
    ...base,
    type: "dinero",
    amount: "otro",
    customAmount: 500,
    frequency: "mensual",
  });
  assert.equal(dinero.ok, true);
  assert.deepEqual(dinero.data.details, { amount: 500, custom: true, frequency: "mensual" });

  assert.equal(
    validateCollaboration({ ...base, type: "dinero", amount: "otro", customAmount: 50, frequency: "unica" }).ok,
    false,
  );
  assert.equal(validateCollaboration({ ...base, type: "dinero", amount: "5000", frequency: "x" }).ok, false);

  const trabajo = validateCollaboration({
    ...base,
    type: "trabajo",
    area: "educacion",
    hoursPerWeek: 6,
  });
  assert.equal(trabajo.ok, true);
  assert.deepEqual(trabajo.data.details, { area: "educacion", hoursPerWeek: 6 });
  assert.equal(validateCollaboration({ ...base, type: "trabajo", area: "educacion", hoursPerWeek: 0 }).ok, false);
  assert.equal(validateCollaboration({ ...base, type: "trabajo", area: "otra", hoursPerWeek: 5 }).ok, false);

  const difusion = validateCollaboration({ ...base, type: "difusion", channel: "Instagram y WhatsApp" });
  assert.equal(difusion.ok, true);
  assert.equal(validateCollaboration({ ...base, type: "difusion", channel: "abc" }).ok, false);
});

test("validateCollaboration rechaza números disfrazados (booleanos, arreglos, decimales)", () => {
  const base = { name: "Ana María", email: "ana@correo.com" };

  for (const customAmount of [true, [500], "500.5", "abc", null]) {
    const result = validateCollaboration({
      ...base,
      type: "dinero",
      amount: "otro",
      customAmount,
      frequency: "unica",
    });
    assert.equal(result.ok, false, `customAmount=${JSON.stringify(customAmount)} debe rechazarse`);
  }

  for (const hoursPerWeek of [true, [6], "6.5", null]) {
    const result = validateCollaboration({ ...base, type: "trabajo", area: "educacion", hoursPerWeek });
    assert.equal(result.ok, false, `hoursPerWeek=${JSON.stringify(hoursPerWeek)} debe rechazarse`);
  }

  const stringOk = validateCollaboration({
    ...base,
    type: "dinero",
    amount: "otro",
    customAmount: "1500",
    frequency: "unica",
  });
  assert.equal(stringOk.ok, true);
  assert.equal(stringOk.data.details.amount, 1500);

  const missingAmount = validateCollaboration({
    ...base,
    type: "dinero",
    amount: [5000],
    frequency: "unica",
  });
  assert.equal(missingAmount.ok, false);
});

test("validateCollaborationStatus solo acepta estados conocidos", () => {
  assert.equal(validateCollaborationStatus({ status: "revisada" }).ok, true);
  assert.equal(validateCollaborationStatus({ status: "nueva" }).ok, true);
  assert.equal(validateCollaborationStatus({ status: "otro" }).ok, false);
  assert.equal(validateCollaborationStatus(null).ok, false);
});
