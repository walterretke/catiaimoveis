// Link de envio de fotos pelo celular, criado pelo conector do Claude.
//
// O Claude não consegue repassar as fotos que a pessoa anexa no chat, então o
// conector gera um link (válido por alguns dias) para uma página simples do site
// onde ela escolhe as fotos da galeria. As fotos ficam num "lote", e o Claude
// usa esse lote para cadastrar ou completar o imóvel.
//
// Token = "<lote>.<expira em segundos>.<assinatura>", assinado com uma chave
// derivada do MCP_TOKEN: trocar o MCP_TOKEN invalida todos os links.
// Sem dependências do Next para poder ser testado com `node --test`.

import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const VALIDADE_LINK_S = 60 * 60 * 24 * 3; // 3 dias
const LOTE_RE = /^[a-z0-9]{12}$/;

function chave(segredo: string | undefined): string | undefined {
  return segredo && segredo.length >= 32 ? createHash("sha256").update(`catia-fotos:${segredo}`).digest("hex") : undefined;
}

function assinar(valor: string, k: string): string {
  return createHmac("sha256", k).update(valor).digest("base64url").slice(0, 32);
}

export function novoLote(): string {
  // 12 caracteres [a-z0-9]
  return Array.from(randomBytes(12), (b) => "abcdefghijklmnopqrstuvwxyz0123456789"[b % 36]).join("");
}

export function criarTokenFotos(
  lote: string,
  segredo = process.env.MCP_TOKEN,
  agoraS = Math.floor(Date.now() / 1000),
): { token: string; expira: Date } {
  const k = chave(segredo);
  if (!k) throw new Error("MCP_TOKEN não configurado (mínimo 32 caracteres).");
  if (!LOTE_RE.test(lote)) throw new Error("Lote inválido.");
  const exp = agoraS + VALIDADE_LINK_S;
  return { token: `${lote}.${exp}.${assinar(`${lote}.${exp}`, k)}`, expira: new Date(exp * 1000) };
}

/** Devolve o lote se o token for válido e não tiver vencido; senão `null`. */
export function validarTokenFotos(
  token: unknown,
  segredo = process.env.MCP_TOKEN,
  agoraS = Math.floor(Date.now() / 1000),
): string | null {
  const k = chave(segredo);
  if (!k || typeof token !== "string" || token.length > 120) return null;
  const [lote, exp, sig] = token.split(".");
  if (!lote || !exp || !sig || !LOTE_RE.test(lote) || !/^\d{9,12}$/.test(exp)) return null;
  if (Number(exp) < agoraS) return null;
  const esperado = Buffer.from(assinar(`${lote}.${exp}`, k));
  const recebido = Buffer.from(sig);
  return esperado.length === recebido.length && timingSafeEqual(esperado, recebido) ? lote : null;
}

export const loteValido = (v: unknown): v is string => typeof v === "string" && LOTE_RE.test(v);

/**
 * Só aceita fotos guardadas pelo próprio site (Vercel Blob ou pastas locais),
 * para nenhum imóvel depender de imagem de terceiros que pode sumir.
 */
export function fotoDoSite(src: unknown): src is string {
  if (typeof src !== "string" || src.length > 1000) return false;
  if (/^\/(uploads|imoveis)\/[\w./-]+$/.test(src) && !src.includes("..")) return true;
  try {
    const u = new URL(src);
    return u.protocol === "https:" && u.hostname.endsWith(".public.blob.vercel-storage.com");
  } catch {
    return false;
  }
}
