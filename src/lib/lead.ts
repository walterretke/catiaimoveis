// Regras de qualificação de lead.
//
// REGRA DE NEGÓCIO: só conta como `Lead` no Meta (Pixel + API de Conversões)
// quem informa que TEM entrada (total ou parcial).
//
// Quem não tem entrada vai ao WhatsApp normalmente e gera apenas o evento
// personalizado `SemEntrada` — ele NÃO conta como Lead e serve para criar um
// público de exclusão nos anúncios (ou de inclusão, para imóveis de MCMV).
//
// Este arquivo não importa nada para poder ser testado direto com `node --test`.

export type EntradaId = "completa" | "parcial" | "sem-entrada";

export interface EntradaOpcao {
  id: EntradaId;
  /** Texto do botão na enquete. */
  label: string;
  /** Linha menor abaixo do label (opcional). */
  detalhe?: string;
  /** Como a resposta aparece na mensagem do WhatsApp para a Cátia. */
  resposta: string;
  /** `true` = dispara Lead no Meta. */
  qualificado: boolean;
}

/** Percentual de entrada usado quando o imóvel não informa a entrada mínima. */
export const ENTRADA_PADRAO = 0.2;

/** Abaixo desta fração da entrada mínima, a pessoa não é considerada lead. */
export const FRACAO_PARCIAL = 0.5;

/** 77000 -> "R$ 77 mil"; 69600 -> "R$ 69,6 mil" */
export function formatMil(valor: number): string {
  const mil = valor / 1000;
  return `R$ ${mil.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mil`;
}

const OPCOES_GENERICAS: readonly EntradaOpcao[] = [
  {
    id: "completa",
    label: "Sim, possuo os 20% (FGTS/Economias)",
    resposta: "Sim, possuo os 20% necessários (FGTS/Economias)",
    qualificado: true,
  },
  {
    id: "parcial",
    label: "Tenho apenas uma parte do valor",
    resposta: "Tenho apenas uma parte do valor",
    qualificado: true,
  },
  {
    id: "sem-entrada",
    label: "Não possuo entrada (100% financiado)",
    resposta: "Não possuo entrada (100% financiado)",
    qualificado: false,
  },
];

/**
 * Opções da enquete. Com `entradaMinima`, as faixas usam valores concretos
 * (números reduzem o "chute otimista" de quem responde "tenho uma parte").
 */
export function entradaOpcoes(entradaMinima?: number): readonly EntradaOpcao[] {
  if (!entradaMinima || entradaMinima <= 0) return OPCOES_GENERICAS;

  const minimo = formatMil(entradaMinima);
  const metade = formatMil(Math.round((entradaMinima * FRACAO_PARCIAL) / 1000) * 1000);

  return [
    {
      id: "completa",
      label: `Tenho ${minimo} ou mais`,
      detalhe: "Somando FGTS e economias",
      resposta: `Tenho ${minimo} ou mais (FGTS/economias)`,
      qualificado: true,
    },
    {
      id: "parcial",
      label: `Tenho entre ${metade} e ${minimo}`,
      resposta: `Tenho entre ${metade} e ${minimo}`,
      qualificado: true,
    },
    {
      id: "sem-entrada",
      label: `Tenho menos de ${metade} ou não tenho`,
      resposta: `Tenho menos de ${metade} ou não tenho entrada`,
      qualificado: false,
    },
  ];
}

export function buildWhatsAppUrl(phone: string, mensagem: string): string {
  return `https://api.whatsapp.com/send?phone=${phone}&text=${encodeURIComponent(mensagem)}`;
}

/** `assunto` ex.: "Apartamento Mobiliado Baependi (R$ 348.000)". Sem assunto = contato geral. */
export function buildLeadMessage(entrada: EntradaOpcao, assunto?: string): string {
  const abertura = assunto
    ? `Olá Cátia! Tenho interesse no ${assunto}.`
    : "Olá Cátia! Estou procurando imóveis e gostaria do seu auxílio.";
  return `${abertura} Sobre a entrada: ${entrada.resposta}. Gostaria de mais informações.`;
}

export type ServerEventName = "Lead" | "SemEntrada" | "ViewContent" | "Contact";

export interface ServerCustomData {
  content_name: string;
  entrada?: EntradaId;
  /** ViewContent: slug do imóvel (casa com o catálogo, se um dia existir). */
  content_ids?: string[];
  content_type?: "home_listing";
  value?: number;
  currency?: "BRL";
}

export interface LeadEventPayload {
  event_name: ServerEventName;
  event_id: string;
  event_url: string;
  client_user_agent: string;
  custom_data: ServerCustomData;
}

export interface RegistroStorage {
  getItem: (chave: string) => string | null;
  setItem: (chave: string, valor: string) => void;
}

export interface TrackingDeps {
  /** `window.fbq` (pode não existir se o pixel foi bloqueado). */
  fbq?: (...args: unknown[]) => void;
  /** Envia para `/api/meta` em background (sem await). */
  sendServerEvent: (payload: LeadEventPayload) => void;
  /** `localStorage`. Sem ele, os eventos são sempre enviados. */
  storage?: RegistroStorage;
}

export interface TrackingContext {
  eventId: string;
  contentName: string;
  url: string;
  userAgent: string;
  /** O que evita repetição. Padrão: `contentName`. */
  registroId?: string;
  /** Instante atual em ms. Padrão: `Date.now()`. */
  agora?: number;
}

/** A mesma pessoa só gera o mesmo evento, para o mesmo imóvel, uma vez nesse período. */
export const JANELA_REPETICAO_MS = 30 * 24 * 60 * 60 * 1000;

/** Armazenamento bloqueado ou cheio nunca pode impedir o evento nem o WhatsApp. */
function jaRegistrado(chave: string, agora: number, storage?: RegistroStorage): boolean {
  try {
    const anterior = Number(storage?.getItem(chave));
    return anterior > 0 && agora - anterior < JANELA_REPETICAO_MS;
  } catch {
    return false;
  }
}

function registrar(chave: string, agora: number, storage?: RegistroStorage) {
  try {
    storage?.setItem(chave, String(agora));
  } catch {
    // Sem registro, o pior caso é um evento repetido.
  }
}

/**
 * Qualificado: dispara `Lead` (Pixel + CAPI, deduplicados pelo event_id).
 * Não qualificado: dispara só o evento personalizado `SemEntrada`.
 * Quem repete a mesma resposta no período de `JANELA_REPETICAO_MS` não gera outro
 * evento, para um interessado não contar como vários Leads.
 * Retorna se foi Lead.
 */
export function trackEntrada(
  opcao: EntradaOpcao,
  ctx: TrackingContext,
  deps: TrackingDeps,
): boolean {
  const customData = { content_name: ctx.contentName, entrada: opcao.id };
  const eventName: ServerEventName = opcao.qualificado ? "Lead" : "SemEntrada";
  const agora = ctx.agora ?? Date.now();
  const chave = `cm_evento:${eventName}:${ctx.registroId ?? ctx.contentName}`;

  if (jaRegistrado(chave, agora, deps.storage)) return opcao.qualificado;

  deps.fbq?.(opcao.qualificado ? "track" : "trackCustom", eventName, customData, {
    eventID: ctx.eventId,
  });
  deps.sendServerEvent({
    event_name: eventName,
    event_id: ctx.eventId,
    event_url: ctx.url,
    client_user_agent: ctx.userAgent,
    custom_data: customData,
  });
  registrar(chave, agora, deps.storage);
  return opcao.qualificado;
}

/** Abriu o imóvel de novo dentro deste período (ex.: recarregou) = não repete o ViewContent. */
export const JANELA_VIEWCONTENT_MS = 30 * 60 * 1000;

/**
 * Evento padrão do Meta enviado pelo Pixel e pela CAPI com o mesmo event_id
 * (o Meta deduplica), no máximo uma vez por `janelaMs` para a mesma chave.
 * Retorna se o evento foi enviado.
 */
function trackPadrao(
  eventName: "ViewContent" | "Contact",
  customData: ServerCustomData,
  ctx: TrackingContext,
  deps: TrackingDeps,
  janelaMs: number,
): boolean {
  const agora = ctx.agora ?? Date.now();
  const chave = `cm_evento:${eventName}:${ctx.registroId ?? ctx.contentName}`;
  try {
    const anterior = Number(deps.storage?.getItem(chave));
    if (anterior > 0 && agora - anterior < janelaMs) return false;
  } catch {
    // armazenamento bloqueado: envia mesmo assim
  }
  deps.fbq?.("track", eventName, customData, { eventID: ctx.eventId });
  deps.sendServerEvent({
    event_name: eventName,
    event_id: ctx.eventId,
    event_url: ctx.url,
    client_user_agent: ctx.userAgent,
    custom_data: customData,
  });
  registrar(chave, agora, deps.storage);
  return true;
}

/**
 * ViewContent: a pessoa abriu a página de um imóvel. Base dos públicos de
 * remarketing ("viu este imóvel e não chamou") e sinal para o Meta.
 */
export function trackViewContent(
  imovel: { slug: string; preco: number },
  ctx: TrackingContext,
  deps: TrackingDeps,
): boolean {
  return trackPadrao(
    "ViewContent",
    {
      content_name: ctx.contentName,
      content_ids: [imovel.slug],
      content_type: "home_listing",
      ...(imovel.preco > 0 && { value: imovel.preco, currency: "BRL" as const }),
    },
    ctx,
    deps,
    JANELA_VIEWCONTENT_MS,
  );
}

/**
 * Contact: tocou num botão de WhatsApp (abriu a pergunta da entrada). Evento
 * padrão com mais volume que o Lead, útil para otimizar campanhas novas.
 * Conta uma vez por imóvel na janela de 30 dias, como o Lead.
 */
export function trackContact(ctx: TrackingContext, deps: TrackingDeps): boolean {
  return trackPadrao("Contact", { content_name: ctx.contentName }, ctx, deps, JANELA_REPETICAO_MS);
}

/** Evento de funil (só Pixel): abriu a pergunta da entrada. */
export function trackAbriuEnquete(contentName: string, fbq?: (...args: unknown[]) => void) {
  fbq?.("trackCustom", "AbriuEnquete", { content_name: contentName });
}
