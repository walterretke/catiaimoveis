import { test } from "node:test";
import assert from "node:assert/strict";
import { fbcDoClique, limparCustomData, origemPermitida, visitanteValido } from "./meta-event.ts";

const HOST = "www.catiaimoveis.com.br";
const SITE = `https://${HOST}`;

test("aceita evento enviado pelo próprio site", () => {
  assert.equal(origemPermitida(SITE, HOST, `${SITE}/residencial-dubai?fbclid=abc`), true);
  assert.equal(origemPermitida(SITE, "WWW.catiaimoveis.com.br"), true);
  assert.equal(origemPermitida("http://localhost:3000", "localhost:3000"), true);
});

test("recusa outra origem, origem ausente e URL de outro site", () => {
  assert.equal(origemPermitida("https://outro-site.com", HOST), false);
  assert.equal(origemPermitida(null, HOST), false);
  assert.equal(origemPermitida("texto-invalido", HOST), false);
  assert.equal(origemPermitida(SITE, null), false);
  assert.equal(origemPermitida(SITE, HOST, "https://outro-site.com/x"), false);
  assert.equal(origemPermitida(SITE, HOST, "sem-url"), false);
});

test("fbc: o cookie do Pixel tem prioridade", () => {
  assert.equal(fbcDoClique("fb.1.111.COOKIE", `${SITE}/?fbclid=URL`, 999), "fb.1.111.COOKIE");
});

test("fbc: sem cookie, monta a partir do fbclid sem alterar o valor", () => {
  assert.equal(fbcDoClique(undefined, `${SITE}/x?a=1&fbclid=AbC-123_x`, 1700000000000), "fb.1.1700000000000.AbC-123_x");
});

test("fbc: sem cookie e sem fbclid, não envia", () => {
  assert.equal(fbcDoClique(undefined, `${SITE}/x`, 1), undefined);
  assert.equal(fbcDoClique(undefined, "url-invalida", 1), undefined);
});

test("fbc: sem o cookie do Pixel, usa o cm_fbc guardado na 1ª visita", () => {
  assert.equal(fbcDoClique(undefined, `${SITE}/outra-pagina`, 1, "fb.1.1700000000000.AbC-1"), "fb.1.1700000000000.AbC-1");
  assert.equal(fbcDoClique("fb.1.111.COOKIE", `${SITE}/x`, 1, "fb.1.1700000000000.AbC-1"), "fb.1.111.COOKIE");
  assert.equal(fbcDoClique(undefined, `${SITE}/x?fbclid=URL`, 5, "lixo"), "fb.1.5.URL");
});

test("visitante: só aceita 64 hex (formato gerado pelo site)", () => {
  const vid = "a".repeat(64);
  assert.equal(visitanteValido(vid), vid);
  assert.equal(visitanteValido("A".repeat(64)), undefined);
  assert.equal(visitanteValido("abc"), undefined);
  assert.equal(visitanteValido(undefined), undefined);
});

test("custom_data: mantém só campos conhecidos e formatos válidos", () => {
  assert.deepEqual(
    limparCustomData({
      content_name: "mirage",
      content_ids: ["mirage", 5, ""],
      content_type: "home_listing",
      value: 385000,
      currency: "USD",
      entrada: "completa",
      email: "x@y.com",
    }),
    { content_name: "mirage", content_ids: ["mirage"], content_type: "home_listing", value: 385000, currency: "BRL", entrada: "completa" },
  );
  assert.deepEqual(limparCustomData({ entrada: "outra", value: -1, content_type: "product" }), {});
  assert.deepEqual(limparCustomData(null), {});
});
