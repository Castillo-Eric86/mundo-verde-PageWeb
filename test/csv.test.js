import assert from "node:assert/strict";
import { test } from "node:test";
import { collaborationsToCsv, csvCell, describeCollaborationDetails } from "../src/csv.js";

test("csvCell escapa comillas, comas y saltos de línea", () => {
  assert.equal(csvCell("texto"), "texto");
  assert.equal(csvCell('dice "hola"'), '"dice ""hola"""');
  assert.equal(csvCell("a,b"), '"a,b"');
  assert.equal(csvCell("linea1\nlinea2"), '"linea1\nlinea2"');
  assert.equal(csvCell(null), "");
});

test("csvCell neutraliza fórmulas de planilla de cálculo", () => {
  assert.equal(csvCell('=HYPERLINK("http://x")'), '"\'=HYPERLINK(""http://x"")"');
  assert.equal(csvCell("+SUM(A1)"), "'+SUM(A1)");
  assert.equal(csvCell("-2+3"), "'-2+3");
  assert.equal(csvCell("@import"), "'@import");
});

test("describeCollaborationDetails resume cada tipo", () => {
  assert.equal(
    describeCollaborationDetails("dinero", { amount: 10000, frequency: "mensual" }),
    "$10.000 · Mensual",
  );
  assert.equal(
    describeCollaborationDetails("trabajo", { area: "logistica", hoursPerWeek: 8 }),
    "Logística · 8 h/semana",
  );
  assert.equal(describeCollaborationDetails("difusion", { channel: "Instagram" }), "Instagram");
});

test("collaborationsToCsv genera encabezado y filas", () => {
  const csv = collaborationsToCsv([
    {
      reference: "MV-ABC234",
      createdAt: "2026-01-10T12:00:00.000Z",
      status: "nueva",
      name: "Ana, María",
      email: "ana@correo.com",
      type: "dinero",
      details: { amount: 5000, frequency: "unica" },
    },
  ]);

  assert.ok(csv.startsWith("\uFEFF"));
  assert.ok(csv.includes("Referencia,Fecha,Estado,Nombre,Correo,Tipo,Detalle"));
  assert.ok(csv.includes("MV-ABC234"));
  assert.ok(csv.includes('"Ana, María"'));
  assert.ok(csv.includes("$5.000 · Por única vez"));
  assert.ok(csv.endsWith("\r\n"));
});
