// Ferramentas do conector do Claude para a Cátia gerenciar os imóveis do site
// conversando. Usam o mesmo armazenamento e a mesma validação do painel /admin.
//
// Acesso total: cadastrar imóvel novo, fotos (por um link de envio, porque o
// Claude não consegue repassar as fotos anexadas no chat), capa, ordem, status,
// exclusão e troca de link. Toda gravação cria uma versão nova, então qualquer
// passo pode ser revertido com desfazer_ultima_alteracao.

import { revalidatePath, revalidateTag } from "next/cache";
import { SLUGS_RESERVADOS, entradaMinimaDe, formatPreco, slugify, type Foto, type Imovel, type ImovelStatus } from "@/content/imoveis";
import { siteUrl } from "@/content/site";
import { normalizeImovel } from "@/lib/imovel-normalize";
import { criarTokenFotos, fotoDoSite, loteValido, novoLote } from "@/lib/fotos-token";
import { IMOVEIS_TAG, desfazerUltima, lerImoveis, listarFotosLote, salvarImoveis, storageDisponivel } from "@/lib/store";
import { texto, type Conteudo, type ServerInfo, type Tool } from "./protocol";

export const SERVER_INFO: ServerInfo = {
  name: "catia-imoveis",
  version: "2.0.0",
  instructions: [
    "Imóveis do site da corretora Cátia Manske (Jaraguá do Sul/SC).",
    "Antes de alterar qualquer coisa, confirme com a usuária o que vai mudar.",
    "IMÓVEL NOVO: (1) junte a descrição e os dados (preço, quartos, m², bairro, diferenciais); (2) as fotos anexadas no chat NÃO chegam ao site:",
    "chame link_para_enviar_fotos e mande o link para ela abrir no celular e escolher as fotos; (3) quando ela disser que enviou, chame ver_fotos com o lote,",
    "olhe as fotos, escolha a capa (a mais bonita, de preferência fachada ou sala) e a ordem (sala, cozinha, quartos, banheiro, áreas comuns) e escreva legendas curtas;",
    "(4) chame criar_imovel com textos persuasivos, sem inventar nada que ela não disse, e as fotos; ele entra OCULTO;",
    "(5) mande o link para ela conferir e só publique (alterar_status 'disponivel') quando ela aprovar.",
    "O 'slug' é o link da página e é usado nos anúncios: só troque com trocar_link se ela pedir, avisando que anúncios antigos param de funcionar.",
    "Preços são em reais, números inteiros (ex.: 385000).",
    "Toda alteração entra no site na hora e pode ser revertida com desfazer_ultima_alteracao.",
  ].join(" "),
};

const STATUS: ImovelStatus[] = ["disponivel", "vendido", "oculto"];
const STATUS_TEXTO: Record<ImovelStatus, string> = {
  disponivel: "disponível (no site e na lista)",
  vendido: "vendido (página mostra selo de vendido)",
  oculto: "oculto (fora da lista; a página continua no ar)",
};

const SEM_STORAGE = "O armazenamento do site não está configurado (Vercel Blob).";

function publicar() {
  revalidateTag(IMOVEIS_TAG, { expire: 0 });
  revalidatePath("/", "layout");
}

const link = (i: Imovel) => `${siteUrl()}/${i.slug}`;

function resumo(i: Imovel): string {
  const bairro = i.localizacao.bairro ? ` - ${i.localizacao.bairro}` : "";
  return `• ${i.nome} (${i.tipo}${bairro}) | ${formatPreco(i.preco)} | ${i.status} | slug: ${i.slug} | ${link(i)}`;
}

async function encontrar(slug: unknown): Promise<{ lista: Imovel[]; idx: number }> {
  const lista = await lerImoveis();
  const idx = lista.findIndex((i) => i.slug === slug);
  if (idx < 0) throw new Error(`Imóvel "${String(slug)}" não encontrado. Use listar_imoveis para ver os slugs.`);
  return { lista, idx };
}

async function gravar(lista: Imovel[]) {
  if (!storageDisponivel()) throw new Error(SEM_STORAGE);
  await salvarImoveis(lista);
  publicar();
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** Junta as alterações ao imóvel atual (objetos aninhados são mesclados um nível). */
export function mesclar(atual: Imovel, campos: Record<string, unknown>): Record<string, unknown> {
  const base = structuredClone(atual) as unknown as Record<string, unknown>;
  for (const [k, v] of Object.entries(campos)) {
    const antes = base[k];
    base[k] = antes && typeof antes === "object" && !Array.isArray(antes) && v && typeof v === "object" && !Array.isArray(v)
      ? { ...(antes as Record<string, unknown>), ...(v as Record<string, unknown>) }
      : v;
  }
  return base;
}

/** Quando o preço muda, atualiza os textos que repetiam o preço ou a entrada antigos. */
export function atualizarPrecoNosTextos(antes: Imovel, depois: Imovel): Imovel {
  if (antes.preco === depois.preco && entradaMinimaDe(antes) === entradaMinimaDe(depois)) return depois;
  const trocas: [string, string][] = [
    [formatPreco(antes.preco), formatPreco(depois.preco)],
    [formatPreco(entradaMinimaDe(antes)), formatPreco(entradaMinimaDe(depois))],
  ].filter(([a, b]) => a !== b) as [string, string][];
  const troca = (s: string) => trocas.reduce((acc, [a, b]) => acc.split(a).join(b), s);
  return {
    ...depois,
    notaPreco: troca(depois.notaPreco),
    resumo: troca(depois.resumo),
    seo: { title: troca(depois.seo.title), description: troca(depois.seo.description) },
  };
}

// ---------- fotos ----------

const FOTO_SCHEMA = {
  type: "array",
  description: "Fotos na ordem em que aparecem na página. src = URL vinda de ver_fotos; legenda curta (até 80 caracteres).",
  items: {
    type: "object",
    properties: { src: { type: "string" }, legenda: { type: "string" } },
    required: ["src"],
    additionalProperties: false,
  },
};

/** Valida a lista de fotos enviada pelo Claude: só fotos guardadas pelo próprio site, sem repetir. */
function lerFotos(v: unknown): Foto[] {
  if (!Array.isArray(v) || v.length === 0) throw new Error("Envie pelo menos uma foto (use as URLs que ver_fotos mostra).");
  const vistas = new Set<string>();
  const fotos: Foto[] = [];
  for (const item of v) {
    const f = obj(item);
    if (!fotoDoSite(f.src)) throw new Error(`Foto inválida: ${String(f.src).slice(0, 120)}. Use só URLs que ver_fotos mostra.`);
    if (vistas.has(f.src)) continue;
    vistas.add(f.src);
    fotos.push({ src: f.src, legenda: typeof f.legenda === "string" ? f.legenda.trim().slice(0, 80) : "" });
  }
  if (fotos.length > 40) throw new Error("No máximo 40 fotos por imóvel.");
  return fotos;
}

function escolherFoto(v: unknown, fotos: Foto[], padrao: string): string {
  if (v === undefined || v === null || v === "") return padrao;
  if (typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= fotos.length) return fotos[v - 1].src;
  if (typeof v === "string" && fotos.some((f) => f.src === v)) return v;
  throw new Error("A capa precisa ser uma das fotos da lista (URL ou número da posição, começando em 1).");
}

/** Primeira foto que não é a capa (para a imagem dos diferenciais não repetir a capa). */
const outraFoto = (fotos: Foto[], capa: string) => fotos.find((f) => f.src !== capa)?.src ?? capa;

const POR_PAGINA = 8;

/** Prévia reduzida (640 px) pela otimização de imagens do próprio site, para o Claude ver a foto. */
async function previa(src: string): Promise<Conteudo | null> {
  try {
    const url = `${siteUrl()}/_next/image?url=${encodeURIComponent(src)}&w=640&q=75`;
    const res = await fetch(url, { headers: { Accept: "image/webp,image/jpeg" }, signal: AbortSignal.timeout(15000) });
    const tipo = res.headers.get("content-type") ?? "";
    if (!res.ok || !tipo.startsWith("image/")) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 600_000) return null;
    return { type: "image", data: buf.toString("base64"), mimeType: tipo.split(";")[0] };
  } catch {
    return null;
  }
}

async function mostrarFotos(titulo: string, fotos: Foto[], pagina: number): Promise<Conteudo[]> {
  const paginas = Math.max(1, Math.ceil(fotos.length / POR_PAGINA));
  const p = Math.min(Math.max(1, pagina), paginas);
  const inicio = (p - 1) * POR_PAGINA;
  const trecho = fotos.slice(inicio, inicio + POR_PAGINA);
  const imagens = await Promise.all(trecho.map((f) => previa(f.src)));
  const conteudo: Conteudo[] = [
    {
      type: "text",
      text:
        `${titulo}: ${fotos.length} foto(s). Página ${p} de ${paginas}.` +
        (paginas > p ? ` Chame de novo com pagina=${p + 1} para ver as próximas.` : ""),
    },
  ];
  trecho.forEach((f, n) => {
    conteudo.push({ type: "text", text: `Foto ${inicio + n + 1}: ${f.src}${f.legenda ? ` | legenda atual: ${f.legenda}` : ""}` });
    const img = imagens[n];
    conteudo.push(img ?? { type: "text", text: "(prévia indisponível)" });
  });
  return conteudo;
}

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function validarNovoSlug(slug: unknown, lista: Imovel[], atual?: string): string {
  const s = typeof slug === "string" ? slugify(slug) : "";
  if (!s || !SLUG_RE.test(s)) throw new Error("Link inválido. Use letras minúsculas, números e hífens (ex.: apartamento-centro).");
  if (SLUGS_RESERVADOS.has(s)) throw new Error(`O link "/${s}" é reservado pelo site. Escolha outro.`);
  if (lista.some((i) => i.slug === s && i.slug !== atual)) throw new Error(`Já existe um imóvel com o link "/${s}".`);
  return s;
}

export const IMOVEIS_TOOLS: Tool[] = [
  {
    name: "listar_imoveis",
    title: "Listar imóveis do site",
    description: "Lista todos os imóveis do site com nome, preço, status, slug e link da página.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
    async run() {
      const lista = await lerImoveis();
      if (!lista.length) return texto("Nenhum imóvel cadastrado.");
      return texto(`${lista.length} imóveis (na ordem da página inicial):\n${lista.map(resumo).join("\n")}`);
    },
  },
  {
    name: "ver_imovel",
    title: "Ver um imóvel",
    description: "Mostra todos os dados de um imóvel (textos, preço, fotos, localização, SEO) em JSON.",
    inputSchema: {
      type: "object",
      properties: { slug: { type: "string", description: "Slug do imóvel (veja listar_imoveis)." } },
      required: ["slug"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
    async run({ slug }) {
      const { lista, idx } = await encontrar(slug);
      return texto(`Página: ${link(lista[idx])}\n\n${JSON.stringify(lista[idx], null, 2)}`);
    },
  },
  {
    name: "atualizar_imovel",
    title: "Atualizar dados de um imóvel",
    description: [
      "Altera campos de um imóvel existente: preco, precoAntigo (preço riscado), entradaMinima, notaPreco, nome, titulo [linha1, linha2],",
      "tipo, selos (até 3), specs (até 4 {label, valor}), resumo, galeria {titulo, texto, fotos[].legenda}, destaques {titulo, texto, itens},",
      "localizacao {bairro, cidade, referencia, texto}, seo {title, description}.",
      "Envie só o que muda; objetos são mesclados com os dados atuais (listas são substituídas inteiras).",
      "galeria.fotos só altera legendas, por posição (para incluir, tirar, reordenar fotos ou trocar a capa, use organizar_fotos).",
      "Se o preço mudar, os textos que repetiam o preço antigo são ajustados; uma entradaMinima definida não muda sozinha, então pergunte se ela também muda.",
      "Não troca o slug.",
    ].join(" "),
    inputSchema: {
      type: "object",
      properties: {
        slug: { type: "string", description: "Slug do imóvel." },
        campos: { type: "object", description: "Campos a alterar, no formato de ver_imovel." },
      },
      required: ["slug", "campos"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    async run({ slug, campos }) {
      const { lista, idx } = await encontrar(slug);
      const atual = lista[idx];
      const pedido = { ...obj(campos) };
      delete pedido.slug;
      delete pedido.status; // status tem ferramenta própria
      if (!Object.keys(pedido).length) throw new Error("Nenhum campo para alterar.");
      for (const k of ["preco", "precoAntigo", "entradaMinima"]) {
        const v = pedido[k];
        if (v !== undefined && v !== null && !(typeof v === "number" && Number.isInteger(v) && v >= 1000)) {
          throw new Error(`"${k}" deve ser um número inteiro em reais (ex.: 385000).`);
        }
      }
      const galeria = obj(pedido.galeria);
      if (Array.isArray(galeria.fotos)) {
        // Aqui só mudam legendas, por posição. Fotos não citadas continuam como estão;
        // incluir, remover e reordenar fotos é no painel /admin.
        const novas = galeria.fotos.map(obj);
        pedido.galeria = {
          ...galeria,
          fotos: atual.galeria.fotos.map((f, n) => ({
            src: f.src,
            legenda: typeof novas[n]?.legenda === "string" ? novas[n].legenda : f.legenda,
          })),
        };
      }

      const norm = normalizeImovel({ ...mesclar(atual, pedido), slug: atual.slug, status: atual.status });
      if (!norm.ok) throw new Error(norm.erro);
      const novo = atualizarPrecoNosTextos(atual, norm.imovel);

      await gravar(lista.map((i, n) => (n === idx ? novo : i)));
      return texto(`Imóvel "${novo.nome}" atualizado. Já está no site: ${link(novo)}`);
    },
  },
  {
    name: "alterar_status",
    title: "Marcar como disponível, vendido ou oculto",
    description:
      "Muda o status de um imóvel: 'disponivel' (no site e na lista), 'vendido' (selo de vendido e sugestão de outros imóveis) ou 'oculto' (sai da lista, mas a página continua no ar para anúncios).",
    inputSchema: {
      type: "object",
      properties: {
        slug: { type: "string", description: "Slug do imóvel." },
        status: { type: "string", enum: STATUS },
      },
      required: ["slug", "status"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    async run({ slug, status }) {
      if (!STATUS.includes(status as ImovelStatus)) throw new Error(`Status inválido. Use: ${STATUS.join(", ")}.`);
      const { lista, idx } = await encontrar(slug);
      const novo: Imovel = { ...lista[idx], status: status as ImovelStatus };
      await gravar(lista.map((i, n) => (n === idx ? novo : i)));
      return texto(`"${novo.nome}" agora está ${STATUS_TEXTO[novo.status]}.`);
    },
  },
  {
    name: "desfazer_ultima_alteracao",
    title: "Desfazer a última alteração",
    description: "Volta os imóveis do site para a versão anterior à última alteração (feita aqui ou no painel /admin).",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: true },
    async run() {
      if (!storageDisponivel()) throw new Error(SEM_STORAGE);
      if (!(await desfazerUltima())) return texto("Não há alteração para desfazer.", true);
      publicar();
      return texto("Última alteração desfeita. O site já mostra a versão anterior.");
    },
  },
  {
    name: "link_para_enviar_fotos",
    title: "Gerar link para enviar fotos",
    description: [
      "Gera um link (válido por 3 dias) para a usuária abrir no celular e escolher as fotos do imóvel na galeria.",
      "Necessário porque as fotos anexadas no chat não chegam ao site.",
      "Mande o link para ela e espere ela dizer que enviou; depois chame ver_fotos com o lote devolvido aqui.",
      "Um link por imóvel.",
    ].join(" "),
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false },
    async run() {
      if (!storageDisponivel()) throw new Error(SEM_STORAGE);
      const lote = novoLote();
      const { token, expira } = criarTokenFotos(lote);
      const quando = expira.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });
      return texto(
        `Lote: ${lote}\nLink para enviar as fotos: ${siteUrl()}/enviar-fotos/${token}\nVale até ${quando}.\n` +
          "Mande o link para a usuária. Quando ela disser que enviou, chame ver_fotos com este lote.",
      );
    },
  },
  {
    name: "ver_fotos",
    title: "Ver fotos (de um lote enviado ou de um imóvel)",
    description: [
      "Mostra as fotos com uma prévia de cada uma, para escolher capa, ordem e legendas.",
      "Passe 'lote' (fotos enviadas pelo link) ou 'slug' (fotos que já estão no imóvel). Mostra 8 por vez; use 'pagina' para as próximas.",
    ].join(" "),
    inputSchema: {
      type: "object",
      properties: {
        lote: { type: "string", description: "Lote devolvido por link_para_enviar_fotos." },
        slug: { type: "string", description: "Slug de um imóvel já cadastrado." },
        pagina: { type: "integer", minimum: 1, description: "Página (8 fotos por página). Padrão 1." },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
    async run({ lote, slug, pagina }) {
      const p = typeof pagina === "number" ? pagina : 1;
      if (lote !== undefined) {
        if (!loteValido(lote)) throw new Error("Lote inválido.");
        const urls = await listarFotosLote(lote);
        if (!urls.length) return texto("Nenhuma foto neste lote ainda. Confirme se ela terminou o envio pelo link.", true);
        return { content: await mostrarFotos(`Lote ${lote}`, urls.map((src) => ({ src, legenda: "" })), p) };
      }
      if (slug !== undefined) {
        const { lista, idx } = await encontrar(slug);
        const i = lista[idx];
        const conteudo = await mostrarFotos(`Fotos de "${i.nome}"`, i.galeria.fotos, p);
        conteudo.splice(1, 0, { type: "text", text: `Capa atual: ${i.capa}\nImagem dos diferenciais: ${i.destaques.imagem}` });
        return { content: conteudo };
      }
      throw new Error("Passe 'lote' ou 'slug'.");
    },
  },
  {
    name: "criar_imovel",
    title: "Cadastrar imóvel novo",
    description: [
      "Cadastra um imóvel novo no site, OCULTO por padrão (a página já funciona pelo link, mas fica fora da lista) para a usuária conferir antes de publicar.",
      "'dados' segue o formato de ver_imovel: nome e preco (obrigatórios), tipo, titulo [linha1, linha2 destacada], precoAntigo, entradaMinima, notaPreco,",
      "selos (até 3, ex.: 'Aceita financiamento'), specs (até 4 {label, valor}, ex.: {label:'Área', valor:'66 m²'}), resumo (1 frase para o card),",
      "galeria {titulo, texto}, destaques {titulo, texto, itens[]}, localizacao {bairro, cidade, referencia, texto}, seo {title, description}, slug (opcional; padrão = nome).",
      "Campos não enviados recebem textos padrão. 'fotos' vêm de ver_fotos (lote). 'capa' = URL ou posição (1 = primeira); padrão a primeira.",
    ].join(" "),
    inputSchema: {
      type: "object",
      properties: {
        dados: { type: "object", description: "Dados do imóvel (formato de ver_imovel)." },
        fotos: FOTO_SCHEMA,
        capa: { type: ["string", "integer"], description: "Foto da capa: URL ou posição na lista (1 = primeira)." },
        imagem_diferenciais: { type: ["string", "integer"], description: "Foto ao lado dos diferenciais: URL ou posição. Padrão: a segunda." },
        status: { type: "string", enum: STATUS, description: "Padrão 'oculto'. Use 'disponivel' só se ela pedir para publicar direto." },
      },
      required: ["dados", "fotos"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
    async run({ dados, fotos, capa, imagem_diferenciais, status }) {
      if (!storageDisponivel()) throw new Error(SEM_STORAGE);
      const d = { ...obj(dados) };
      const lista = await lerImoveis();
      const fs = lerFotos(fotos);
      const slug = validarNovoSlug(typeof d.slug === "string" && d.slug ? d.slug : d.nome, lista);
      for (const k of ["preco", "precoAntigo", "entradaMinima"]) {
        const v = d[k];
        if (v !== undefined && v !== null && !(typeof v === "number" && Number.isInteger(v) && v >= 1000)) {
          throw new Error(`"${k}" deve ser um número inteiro em reais (ex.: 385000).`);
        }
      }
      const st = STATUS.includes(status as ImovelStatus) ? (status as ImovelStatus) : "oculto";
      const capaSrc = escolherFoto(capa, fs, fs[0].src);
      const norm = normalizeImovel({
        ...d,
        slug,
        status: st,
        capa: capaSrc,
        galeria: { ...obj(d.galeria), fotos: fs },
        destaques: { ...obj(d.destaques), imagem: escolherFoto(imagem_diferenciais, fs, outraFoto(fs, capaSrc)) },
      });
      if (!norm.ok) throw new Error(norm.erro);
      await gravar([norm.imovel, ...lista]);
      return texto(
        `Imóvel "${norm.imovel.nome}" cadastrado como ${STATUS_TEXTO[st]}, com ${fs.length} fotos.\n` +
          `Página para conferir: ${link(norm.imovel)}\n` +
          (st === "oculto" ? "Quando ela aprovar, publique com alterar_status 'disponivel'." : ""),
      );
    },
  },
  {
    name: "organizar_fotos",
    title: "Organizar fotos de um imóvel",
    description: [
      "Define a lista completa de fotos de um imóvel: incluir (URLs de um lote em ver_fotos), tirar, reordenar, trocar legendas, a capa e a imagem dos diferenciais.",
      "Envie a lista inteira, na ordem final; foto que ficar de fora sai da página.",
    ].join(" "),
    inputSchema: {
      type: "object",
      properties: {
        slug: { type: "string", description: "Slug do imóvel." },
        fotos: FOTO_SCHEMA,
        capa: { type: ["string", "integer"], description: "Capa: URL ou posição na nova lista. Padrão: mantém a atual se ela continuar na lista; senão a primeira." },
        imagem_diferenciais: { type: ["string", "integer"], description: "Foto dos diferenciais: URL ou posição. Padrão: mantém a atual se continuar; senão a segunda." },
      },
      required: ["slug", "fotos"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    async run({ slug, fotos, capa, imagem_diferenciais }) {
      const { lista, idx } = await encontrar(slug);
      const atual = lista[idx];
      const fs = lerFotos(fotos);
      const manter = (src: string, padrao: string) => (fs.some((f) => f.src === src) ? src : padrao);
      const novaCapa = escolherFoto(capa, fs, manter(atual.capa, fs[0].src));
      const novo: Imovel = {
        ...atual,
        capa: novaCapa,
        galeria: { ...atual.galeria, fotos: fs },
        destaques: {
          ...atual.destaques,
          imagem: escolherFoto(imagem_diferenciais, fs, manter(atual.destaques.imagem, outraFoto(fs, novaCapa))),
        },
      };
      if (novo.ogImage && !fs.some((f) => f.src === novo.ogImage)) delete novo.ogImage;
      await gravar(lista.map((i, n) => (n === idx ? novo : i)));
      return texto(`Fotos de "${novo.nome}" atualizadas: ${fs.length} fotos, capa = foto ${fs.findIndex((f) => f.src === novaCapa) + 1}. ${link(novo)}`);
    },
  },
  {
    name: "mover_imovel",
    title: "Mudar a posição do imóvel na página inicial",
    description: "Define a posição do imóvel na lista da página inicial (1 = primeiro).",
    inputSchema: {
      type: "object",
      properties: { slug: { type: "string" }, posicao: { type: "integer", minimum: 1 } },
      required: ["slug", "posicao"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    async run({ slug, posicao }) {
      const { lista, idx } = await encontrar(slug);
      if (typeof posicao !== "number" || !Number.isInteger(posicao) || posicao < 1) throw new Error("Posição inválida (1 = primeiro).");
      const nova = [...lista];
      const [item] = nova.splice(idx, 1);
      const destino = Math.min(posicao, nova.length + 1) - 1;
      nova.splice(destino, 0, item);
      await gravar(nova);
      return texto(`"${item.nome}" agora é o ${destino + 1}º da lista.`);
    },
  },
  {
    name: "trocar_link",
    title: "Trocar o link (slug) da página",
    description: [
      "Muda o final do link da página (ex.: /apartamento-centro). ATENÇÃO: anúncios, posts e mensagens com o link antigo deixam de abrir o imóvel.",
      "Só use se a usuária pedir, depois de avisar isso a ela.",
    ].join(" "),
    inputSchema: {
      type: "object",
      properties: { slug: { type: "string", description: "Slug atual." }, novo_slug: { type: "string", description: "Novo final do link." } },
      required: ["slug", "novo_slug"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
    async run({ slug, novo_slug }) {
      const { lista, idx } = await encontrar(slug);
      const novoSlug = validarNovoSlug(novo_slug, lista, lista[idx].slug);
      const novo: Imovel = { ...lista[idx], slug: novoSlug };
      await gravar(lista.map((i, n) => (n === idx ? novo : i)));
      return texto(`Link trocado. Novo endereço: ${link(novo)} (o antigo, /${String(slug)}, não abre mais o imóvel).`);
    },
  },
  {
    name: "excluir_imovel",
    title: "Excluir imóvel",
    description: [
      "Tira o imóvel do site de vez (a página deixa de existir). Para imóvel vendido, prefira alterar_status 'vendido', que mantém a página com selo.",
      "Confirme com a usuária antes. Dá para voltar com desfazer_ultima_alteracao logo em seguida.",
    ].join(" "),
    inputSchema: {
      type: "object",
      properties: { slug: { type: "string" }, confirmado: { type: "boolean", description: "true só depois de a usuária confirmar." } },
      required: ["slug", "confirmado"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
    async run({ slug, confirmado }) {
      if (confirmado !== true) throw new Error("Confirme com a usuária e chame de novo com confirmado=true.");
      const { lista, idx } = await encontrar(slug);
      const nome = lista[idx].nome;
      await gravar(lista.filter((_, n) => n !== idx));
      return texto(`"${nome}" foi excluído do site. Para voltar, use desfazer_ultima_alteracao.`);
    },
  },
];
