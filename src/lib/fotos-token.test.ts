import { test } from "node:test";
import assert from "node:assert/strict";
import { criarTokenFotos, fotoDoSite, loteValido, novoLote, validarTokenFotos, VALIDADE_LINK_S } from "./fotos-token.ts";

const SEGREDO = "a".repeat(64);
const AGORA = 1_800_000_000;

test("token válido devolve o lote", () => {
  const lote = novoLote();
  assert.ok(loteValido(lote));
  const { token } = criarTokenFotos(lote, SEGREDO, AGORA);
  assert.equal(validarTokenFotos(token, SEGREDO, AGORA + 10), lote);
});

test("token vencido, adulterado ou com outro segredo é recusado", () => {
  const lote = novoLote();
  const { token } = criarTokenFotos(lote, SEGREDO, AGORA);
  assert.equal(validarTokenFotos(token, SEGREDO, AGORA + VALIDADE_LINK_S + 1), null);
  assert.equal(validarTokenFotos(token, "b".repeat(64), AGORA), null);
  const [, exp, sig] = token.split(".");
  assert.equal(validarTokenFotos(`${novoLote()}.${exp}.${sig}`, SEGREDO, AGORA), null);
  assert.equal(validarTokenFotos(`${lote}.${Number(exp) + 999}.${sig}`, SEGREDO, AGORA), null);
  assert.equal(validarTokenFotos("lixo", SEGREDO, AGORA), null);
  assert.equal(validarTokenFotos(undefined, SEGREDO, AGORA), null);
});

test("sem MCP_TOKEN (ou curto) não cria nem aceita link", () => {
  assert.throws(() => criarTokenFotos(novoLote(), "curto", AGORA));
  const { token } = criarTokenFotos(novoLote(), SEGREDO, AGORA);
  assert.equal(validarTokenFotos(token, undefined, AGORA), null);
});

test("só aceita fotos guardadas pelo site", () => {
  assert.ok(fotoDoSite("https://abc123.public.blob.vercel-storage.com/lotes/x/1.jpg"));
  assert.ok(fotoDoSite("/uploads/lotes/abc/1.jpg"));
  assert.ok(fotoDoSite("/imoveis/mirage/sala.webp"));
  assert.equal(fotoDoSite("https://exemplo.com/foto.jpg"), false);
  assert.equal(fotoDoSite("http://abc.public.blob.vercel-storage.com/x.jpg"), false);
  assert.equal(fotoDoSite("https://public.blob.vercel-storage.com.evil.com/x.jpg"), false);
  assert.equal(fotoDoSite("/uploads/../.env"), false);
  assert.equal(fotoDoSite(42), false);
});
