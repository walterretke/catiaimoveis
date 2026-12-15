// Regras da rota /api/meta (API de Conversões).
// Este arquivo não importa nada para poder ser testado direto com `node --test`.

function hostDe(url: string | null | undefined): string | undefined {
  if (!url) return undefined;
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return undefined;
  }
}

/**
 * Só aceita eventos enviados pelo próprio site. Impede que outro site use a rota
 * e bloqueia envios casuais de eventos falsos. Não é autenticação: quem forjar os
 * cabeçalhos manualmente ainda passa.
 */
export function origemPermitida(
  origin: string | null | undefined,
  host: string | null | undefined,
  eventUrl?: string,
): boolean {
  const esperado = host?.toLowerCase();
  if (!esperado || hostDe(origin) !== esperado) return false;
  return eventUrl === undefined || hostDe(eventUrl) === esperado;
}

/**
 * Usa o cookie `_fbc` do Pixel. Sem ele (Pixel bloqueado), monta o valor a partir
 * do `fbclid` da URL, no formato definido pelo Meta: fb.1.<timestamp em ms>.<fbclid>.
 * O fbclid não pode ser alterado (diferencia maiúsculas de minúsculas).
 */
export function fbcDoClique(
  cookieFbc: string | undefined,
  eventUrl: string,
  agoraMs: number,
  /** `cm_fbc`: gravado pelo próprio site na 1ª visita com fbclid (sobrevive à navegação). */
  cookieSite?: string,
): string | undefined {
  if (cookieFbc) return cookieFbc;
  if (cookieSite && FBC_VALIDO.test(cookieSite)) return cookieSite;
  try {
    const fbclid = new URL(eventUrl).searchParams.get("fbclid");
    return fbclid ? `fb.1.${agoraMs}.${fbclid}` : undefined;
  } catch {
    return undefined;
  }
}

const FBC_VALIDO = /^fb\.1\.\d{10,16}\.[\w-]{1,500}$/;

/**
 * `cm_vid`: id anônimo do visitante, criado pelo site na 1ª visita (64 hex
 * aleatórios, mesmo formato de um SHA-256). Vai como `external_id`.
 */
export function visitanteValido(vid: string | undefined): string | undefined {
  return vid && /^[a-f0-9]{64}$/.test(vid) ? vid : undefined;
}

export interface CustomDataLimpo {
  content_name?: string;
  entrada?: string;
  content_ids?: string[];
  content_type?: "home_listing";
  value?: number;
  currency?: "BRL";
}

const ENTRADAS = new Set(["completa", "parcial", "sem-entrada"]);

/** Aceita só os campos e formatos que o site envia. */
export function limparCustomData(raw: unknown): CustomDataLimpo {
  const c = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const texto = (v: unknown, max: number) =>
    typeof v === "string" && v.length > 0 && v.length <= max ? v : undefined;
  const out: CustomDataLimpo = {};
  const nome = texto(c.content_name, 120);
  if (nome) out.content_name = nome;
  if (typeof c.entrada === "string" && ENTRADAS.has(c.entrada)) out.entrada = c.entrada;
  if (Array.isArray(c.content_ids)) {
    const ids = c.content_ids.filter((i): i is string => !!texto(i, 120)).slice(0, 5);
    if (ids.length) out.content_ids = ids;
  }
  if (c.content_type === "home_listing") out.content_type = "home_listing";
  if (typeof c.value === "number" && Number.isFinite(c.value) && c.value > 0 && c.value < 1e9) {
    out.value = c.value;
    out.currency = "BRL";
  }
  return out;
}
