# Cátia Manske Imóveis

Landing pages dos imóveis da corretora Cátia Manske, feitas para tráfego pago (Meta Ads).
Next.js 16 (App Router) + Tailwind v4, deploy na Vercel.

## Rodando

```bash
npm install
npm run dev      # http://localhost:3000
npm test         # testes da regra de lead
npm run build
```

Variáveis de ambiente: veja `.env.example`.


## Painel de imóveis (/admin)

Cadastrar, editar, ocultar, marcar como vendido, reordenar, duplicar e excluir
imóveis acontece em `/admin`, que também funciona pelo celular. As alterações
entram no site na hora, sem precisar de deploy.

- **Senha:** variável `ADMIN_PASSWORD` na Vercel.
- **Armazenamento:** Vercel Blob (store **público** conectado ao projeto, que cria
  `BLOB_READ_WRITE_TOKEN`). Guarda as fotos enviadas e o JSON dos imóveis.
- Cada salvamento gera uma versão nova, e as 30 últimas ficam guardadas. O botão
  **Desfazer** volta para a versão anterior.
- As fotos são redimensionadas no navegador antes do envio (JPEG de no máximo 1600px).
- Enquanto nada foi salvo pelo painel, o site usa `src/content/imoveis-seed.ts`.
- Local, sem token do Blob: os dados ficam em `.data/` e as fotos em `public/uploads/`.

Para anúncios de imóveis sem página própria, use a página genérica:
`/imovel?nome=Casa%20no%20Centro&valor=450.000`

## Conector do Claude (/api/mcp)

Permite gerenciar os imóveis conversando com o Claude, inclusive pelo celular:
"baixa o Mirage para 370 mil", "marca o Baependi como vendido", "melhora o texto
do bairro do geminado".

Acesso total, com as mesmas regras do painel (cada alteração entra no histórico do Desfazer):

- `listar_imoveis`, `ver_imovel`: consulta.
- `criar_imovel`: cadastra imóvel novo, **oculto** por padrão para conferir antes de publicar.
- `atualizar_imovel`, `alterar_status`, `mover_imovel`, `trocar_link`, `excluir_imovel`.
- `link_para_enviar_fotos`, `ver_fotos`, `organizar_fotos`: fotos, capa, ordem e legendas.
- `desfazer_ultima_alteracao`.

**Fotos:** o Claude não consegue repassar ao site as fotos anexadas no chat. Por isso
`link_para_enviar_fotos` gera um link `/enviar-fotos/<token>` (válido por 3 dias,
assinado com o `MCP_TOKEN`), onde a pessoa escolhe as fotos no celular. Elas são
reduzidas no navegador e ficam num lote no Blob (`lotes/<lote>/`). `ver_fotos` devolve
uma prévia de 640 px de cada uma (pela otimização de imagens do próprio site) para o
Claude escolher capa, ordem e legendas, e `criar_imovel`/`organizar_fotos` só aceitam
fotos guardadas pelo site. Em `next start` local, fotos enviadas depois do build não
são servidas (use `next dev` ou o Blob).

**Endereço:** use o domínio com `www` (`https://www.catiaimoveis.com.br/...`). Sem `www`
há um redirecionamento 308, e o Claude não reconhece o servidor.

**Configurar:**
1. Na Vercel, crie a variável `MCP_TOKEN` (`openssl rand -hex 32`) e faça o deploy.
2. No Claude: Configurações > Conectores > Adicionar conector personalizado, com a URL
   `https://www.<dominio>/api/mcp/<MCP_TOKEN>`.

A URL funciona como senha: quem tiver a URL consegue alterar os imóveis. Para
revogar, troque o `MCP_TOKEN`. Sem token válido, a rota responde 404.

## Rastreamento (Meta Pixel + API de Conversões)

**Regra:** só conta como `Lead` quem tem entrada.

Todo botão de WhatsApp abre uma única pergunta. Nas páginas de imóvel, as opções
usam faixas calculadas a partir da entrada mínima, que por padrão é 20% do preço.
Para um imóvel de R$ 385.000:

| Opção | Evento |
|---|---|
| Tenho R$ 77 mil ou mais | `Lead` (`entrada: completa`) |
| Tenho entre R$ 39 mil e R$ 77 mil | `Lead` (`entrada: parcial`) |
| Tenho menos de R$ 39 mil ou não tenho | `SemEntrada` (evento personalizado, **não** é Lead) |

Quem abre a pergunta também gera `Contact` (evento padrão, Pixel + API de Conversões)
e `AbriuEnquete` (só Pixel), para ver o funil.

Outros eventos (Pixel + API de Conversões, mesmo `event_id` para deduplicar):

| Evento | Quando | Para que serve |
|---|---|---|
| `ViewContent` | Abriu a página de um imóvel (`content_ids` = slug, `value` = preço, `BRL`). Não repete se recarregar em 30 min | Públicos de remarketing ("viu este imóvel e não chamou") |
| `Contact` | Tocou em um botão de WhatsApp (1 vez por imóvel a cada 30 dias) | Otimizar campanhas novas, com mais volume que o `Lead` |

Correspondência dos eventos (sem formulário, o Meta só tem IP e navegador):
- `cm_vid`: id anônimo do visitante (64 hex aleatórios, cookie de 1 ano), enviado como
  `external_id` no `init` do Pixel e na API de Conversões, com o mesmo valor.
- `cm_fbc`: na primeira página com `fbclid`, o site guarda o clique no formato do Meta
  (90 dias). A API de Conversões usa o `_fbc` do Pixel e, se ele não existir (Pixel
  bloqueado), o `cm_fbc`, então o clique não se perde quando a pessoa navega.

A mesma pessoa só gera o mesmo evento, para o mesmo imóvel, uma vez a cada 30 dias
(registrado no navegador). Ela continua indo para o WhatsApp normalmente.

**Uso sugerido no Meta Ads:**
- Crie um público personalizado com quem disparou `SemEntrada` e **exclua-o** das campanhas.
  Exceção: não exclua em campanhas de imóveis com Minha Casa, Minha Vida.
- Nesses imóveis, preencha a entrada mínima com o valor de uma simulação real, porque
  ele define quem conta como `Lead`.
- Com volume suficiente, crie a conversão personalizada `Lead` + `entrada = completa`.

A rota `/api/meta` só aceita eventos cuja origem e URL sejam do próprio site. Sem o cookie
`_fbc`, ela monta o valor a partir do `fbclid` da URL.

| Arquivo | Papel |
|---|---|
| `src/lib/lead.ts` | Faixas, regra de qualificação e mensagem do WhatsApp (testes em `lead.test.ts`) |
| `src/components/lead/LeadProvider.tsx` | Pergunta e redirecionamento para o WhatsApp |
| `src/app/api/meta/route.ts` | API de Conversões (aceita `Lead`, `SemEntrada`, `ViewContent` e `Contact`) |
| `src/components/lead/TrackViewContent.tsx` | `ViewContent` na página do imóvel |
| `src/components/lead/meta-client.ts` | Envio para a CAPI e espera do Pixel no navegador |
| `src/lib/meta-event.ts` | Validação da origem e montagem do `fbc` (testes em `meta-event.test.ts`) |
| `src/app/(site)/layout.tsx` | Pixel (`PageView`), cookies `cm_vid` e `cm_fbc`. Fica fora do `/admin` |

Para testar sem sujar os dados, defina `META_TEST_EVENT_CODE` com o código da aba
*Testar eventos* do Events Manager.
