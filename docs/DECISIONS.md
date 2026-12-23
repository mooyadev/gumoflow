# Decisões Arquiteturais (ADRs) — Gumô Flow

Este registro documenta as principais decisões técnicas adotadas no **Gumô Flow** (`mooyadev/gumoflow`) e os motivos que as sustentam.

---

## ADR-001 — Cloudflare Workers + OpenNext + D1 sem `PRAGMA `

- **Contexto:** O Gumô Flow precisa operar com custo previsível, baixa latência no Brasil e manutenção mínima de infraestrutura.
- **Decisão:** Adotar Next.js App Router compilado via `@opennextjs/cloudflare` para Cloudflare Workers, usando **Cloudflare D1** (`binding: DB`) como banco relacional.
- **Consequências:**
  - Comandos `PRAGMA ` são rejeitados pelo D1 e foram completamente banidos.
  - O controle de migrations usa a tabela `app_meta` (`schema_version`) e inspeção de colunas via `sqlite_master`, com cache por isolate para evitar sobrecarga por requisição.
  - O guardrail `scripts/gumo-guard.mjs` bloqueia qualquer reintrodução de `PRAGMA ` no CI.

---

## ADR-002 — Multi-tenancy estrito por `company_id`

- **Contexto:** O Gumô Flow é um SaaS público atendendo múltiplas PMEs no mesmo banco D1.
- **Decisão:** Todas as entidades comerciais (`clients`, `products`, `orders`) são escopadas por `company_id`, com chaves únicas compostas `(company_id, code)` e `(company_id, number)` e verificação de pertencimento em todas as queries e no snapshot da Gumô IA.
- **Consequências:** Nenhum dado de uma empresa vaza para outra em listagens, relatórios, PDFs ou respostas da IA.

---

## ADR-003 — QR Code Pix e Markdown 100% em JS puro e JSX seguro (Zero `dangerouslySetInnerHTML`)

- **Contexto:** Dependências nativas de imagem/canvas falham na borda Cloudflare Workers, e injeção de HTML bruto (`dangerouslySetInnerHTML`) amplia a superfície de XSS.
- **Decisão:**
  - Implementar o gerador Pix EMVCo (`lib/pix.js`) e o encoder QR ISO/IEC 18004 (`lib/qr.js`) em JavaScript puro sem dependências externas, expondo `qrMatrixToSvgParts` para renderização direta em `<svg>` JSX (e a matriz para desenho vetorial no `pdf-lib`).
  - Renderizar respostas da Gumô IA via parser declarativo (`lib/markdown.js`) em elementos React, bloqueando links inseguros.
- **Consequências:** Zero `dangerouslySetInnerHTML` em todo o repositório, bundle leve na borda e segurança auditável pelo `gumo-guard.mjs`.

---

## ADR-004 — Co-piloto Gumô IA com cota mensal no D1 e retry automático 503/429

- **Contexto:** Modelos generativos podem sofrer indisponibilidades transitórias (`503`/`429`) e o uso da IA precisa ser governável por plano (Add-on Pro).
- **Decisão:** Usar a Gemini Interactions API v1 (`lib/gumo-ia.js`) com retry automático controlado em `503`/`429`, flag de habilitação (`GUMO_IA_ENABLED`) e registro de consumo mensal em `ai_usage_logs` no D1 com bloqueio HTTP `429` ao atingir `GUMO_IA_MONTHLY_LIMIT`.
- **Consequências:** Experiência resiliente para o lojista e previsibilidade de custo de API.

---

## ADR-005 — Governança Bloco 1, domínio próprio e `/api/health` padronizado

- **Contexto:** O ecossistema Gumô Vibe Tech passou a operar sob domínios próprios `*.gumovibetech.com.br` com monitoramento centralizado de uptime e versão pelo Cockpit interno.
- **Decisão:**
  - Adotar `gumo.manifest.json` (`schemaVersion: "1.0"`) como contrato de metadados do produto, sincronizado com `package.json` (`1.5.0`) e `GET /api/health`.
  - Expor `GET /api/health` público retornando `{ status, product, version, domain, timestamp }` sem dados sensíveis.
  - Automatizar verificações de governança e testes via `scripts/gumo-guard.mjs` e `.github/workflows/gumo-guard.yml`.
- **Consequências:** Sincronização automática de versão entre o produto em produção e o monitoramento central da Gumô Vibe Tech, além de proteção contínua em cada Pull Request.

---

## ADR-006 — Telemetria Agregada de Consumo da Gumô IA para o Gumô Núcleo

- **Contexto:** O Gumô Núcleo precisa acompanhar o consumo mensal de mensagens da Gumô IA por empresa cliente no Gumô Flow para gestão de cota (200 msgs/mês) e alertas proativos (>= 80%), sem acessar dados operacionais ou conversas privadas.
- **Decisão:** Expor `GET /api/internal/ai-usage` autenticado por `Authorization: Bearer <NUCLEO_SYNC_TOKEN>` (comparação em tempo constante, fail-closed quando o secret não estiver configurado), agregando apenas contagens de `ai_usage_logs` por `company_id` e `month_key`.
- **Consequências:** Privacidade preservada (zero conteúdo de conversa ou credenciais na resposta) e visibilidade operacional consolidada no Portal de Governança do Núcleo.

---

## ADR-007 — Origem fixa para links de e-mail, seed sem senha padrão e convite sem tomada de conta

- **Contexto:** A auditoria pré-piloto apontou três riscos P0: senha padrão do seed (`admin@vendafacil.com`) e dados demo em produção; links com token montados a partir de `X-Forwarded-Host` (host forjável pelo cliente → envenenamento do link de redefinição); e convite para e-mail existente reativando a conta e gerando token/`inviteUrl`, permitindo que o admin de uma empresa assumisse a conta de usuário de outra empresa.
- **Decisão:** (1) o seed só cria o admin com `SEED_PASSWORD` explícito e não semeia dados demo em produção sem `SEED_DEMO_DATA=1`; (2) links enviados por e-mail usam exclusivamente `env.APP_ORIGIN` (https) ou `https://flow.gumovibetech.com.br`, nunca cabeçalhos do cliente — o Google OAuth segue com a origem da própria requisição; (3) convite para e-mail existente nunca gera token, nunca reativa e nunca devolve `inviteUrl`; apenas o dono da plataforma vincula conta existente a outra empresa.
- **Consequências:** Bancos novos sem `SEED_PASSWORD` nascem sem conta inicial (o owner existente no D1 de produção não é afetado). Ambientes de homologação precisam definir `APP_ORIGIN` para que os links apontem para o próprio domínio. Usuários existentes trocam a senha apenas por "Esqueci minha senha".

---

## ADR-008 — Breakpoints mobile-first e paridade visual com o Gumô Bid

- **Contexto:** Em `390×844` o login cortava o botão **Entrar** na borda inferior, a topbar acumulava marca, "Gumô IA", logo, avatar e "Sair", e os KPIs empilhados empurravam a lista de pedidos para fora da primeira dobra. O Gumô Bid já resolve essas telas com cabeçalho de marca compacto e topbar enxuta.
- **Decisão:** (1) mobile do login e das páginas é `< 768px` — o split 50/50 do login passa de `620px` para `768px`; (2) KPIs viram faixa horizontal `< 640px`; (3) a topbar mobile tem só `☰` + marca e IA (ícone) + avatar, e "Sair" vai para o menu do avatar e o rodapé do menu lateral; (4) todas as mudanças são regras `max-width`, sem alterar o desktop, e o texto curto dos botões usa `.gf-label-long` (com `aria-label` completo).
- **Consequências:** Janelas entre 620px e 767px passam a ver o login empilhado em vez do split. Leitores de tela continuam ouvindo "Novo orçamento"/"Importar planilha".

---

## ADR-009 — Cabeçalho compacto só por opt-in (`.gf-page-head-compact`)

- **Contexto:** A v1.6.2 aplicou no mobile o layout "título + botão na mesma linha" a todo `.page-head`, usando `display: contents` no bloco do título. Em subpáginas com várias ações e selo de status (`/pedidos/[id]`), os itens caíram soltos na grade: o título sumiu e o selo ficou sob os botões.
- **Decisão:** O layout compacto passa a ser opt-in, pela classe `.gf-page-head-compact`, usada apenas nas listas com 1 ação simples. O padrão mobile de `.page-head` é um bloco empilhado com as ações em grade flex.
- **Consequências:** Novas páginas nascem com o cabeçalho seguro (empilhado). Para usar o compacto, a página precisa ter no máximo 1 ação simples e nenhum selo ao lado do título.

---

## ADR-010 — Sessões com hash SHA-256, rate limit por e-mail+IP e retry na numeração de pedidos

- **Contexto:** A revisão P1/P2 apontou: `sessions.token` em texto puro no D1 (quem lê o banco assume qualquer sessão); rate limit do login só por e-mail (um atacante bloqueava a conta de outra pessoa errando a senha); `/recuperar` sem rate limit e aceitando conta inativa; `MAX(number)+1` gerando número repetido em pedidos simultâneos; o convite legado por link convivendo com o convite por e-mail; `orders.share_token` ausente em bancos zerados; e células CSV interpretadas como fórmula.
- **Decisão:** (1) o D1 guarda só `sha256(token)`; como token e hash têm o mesmo formato (64 hex) e não há como distinguir linhas antigas, as sessões existentes são encerradas uma única vez na migração `v4` (`app_meta.migration_v4`), em vez de manter uma comparação dupla; (2) o login conta tentativas em três chaves — e-mail+IP (5), e-mail (30) e IP (20) — e o sucesso limpa as duas primeiras; `/recuperar` segue o mesmo modelo (5/10/20) e exige `active = 1`; (3) a numeração continua `MAX+1` por empresa, com retry no conflito `UNIQUE`, apoiada no `db.batch` transacional do D1 (sem tabela de contador nova); (4) só o convite por e-mail (Resend) cria acesso; `/convite/[token]` vira tela informativa e convites legados pendentes são marcados como usados; (5) colunas de `orders`/`products` entram depois do rebuild das sequências por empresa; (6) CSV passa por `lib/csv-safe.js`.
- **Consequências:** Após o deploy da v1.6.5 todos os usuários entram de novo uma vez. Um ataque distribuído ainda pode travar um e-mail por 15 minutos após 30 erros (limite global proposital). Em pico extremo de pedidos simultâneos (> 5 colisões seguidas) o usuário vê "Tente salvar de novo". Links de convite antigos deixam de funcionar; o admin reenvia pelo e-mail.

---

## ADR-011 — Login com Microsoft OAuth 2.0 + PKCE e e-mail verificado por tenant

- **Contexto:** Clientes B2B usam Outlook / Microsoft 365 e pediram login sem senha, no mesmo padrão do Google OAuth (sem cadastro aberto). O endpoint `common` aceita contas pessoais e de qualquer tenant Entra ID, e nesses tenants a claim `email` (e o campo `mail` do Graph) pode ser definida pelo admin do tenant sem verificação — um tenant malicioso poderia se passar por um e-mail convidado ("nOAuth").
- **Decisão:** (1) fluxo authorization code com `state` + PKCE `S256` em cookies `HttpOnly` de uso único, `client_secret` só no servidor e o mesmo `createD1Session` do Google; (2) o e-mail só é aceito quando é verificável: claim `email` do `oidc/userinfo` apenas para o tenant de consumidor (`9188040d-…`), `email_verified` ou `xms_edov`; caso contrário, `userPrincipalName` do `v1.0/me` (sempre num domínio verificado do tenant), com `mail` só se estiver no mesmo domínio do UPN, e UPN `#EXT#` recusado; (3) núcleo testável em `lib/oauth-microsoft.js` com `fetch` injetável e timeout de 15 s; (4) `MICROSOFT_CLIENT_ID`/`MICROSOFT_CLIENT_SECRET` como secrets do Worker — `wrangler.jsonc` não muda.
- **Consequências:** Usuários corporativos cujo UPN difere do e-mail cadastrado (ex.: UPN `c.souza@` e cadastro `carla@` em outro domínio) precisam ter o cadastro igual ao UPN ou ao `mail` do mesmo domínio. Antes de ativar, o dono registra o app no Entra ID (contas de qualquer diretório + pessoais) com o redirect `https://flow.gumovibetech.com.br/api/auth/microsoft/callback` e roda `wrangler secret put` para as duas variáveis.

## ADR-012 — Onboarding híbrido sem biblioteca externa e sem migração D1

- **Contexto:** Contas novas caíam no painel vazio sem saber por onde começar. Tours prontos (Shepherd, Driver.js, Intro.js) somam peso ao bundle e não conhecem o layout do Flow (sidebar vira drawer abaixo de 961px, barra inferior fixa, topbar com `backdrop-filter`).
- **Decisão:** (1) 1 tela de boas-vindas + Spotlight opcional de 4 passos + checklist vivo, em componentes React próprios com portal em `#gf-app-root`; (2) alvos marcados com `data-tour` e escolha do 1º alvo realmente visível (fora da tela = ignorado), com bottom-sheet abaixo de 1024px; (3) conclusão calculada pelos dados reais (`COUNT` por `company_id`); (4) estado de "visto/ocultado/fechado" no `localStorage` com chave por usuário + empresa — dispensa coluna/tabela nova no D1.
- **Consequências:** O estado não acompanha a pessoa entre navegadores/dispositivos (no novo aparelho o boas-vindas pode aparecer uma vez se ainda houver passos pendentes). "Rever guia inicial" reabre tudo a qualquer momento. Contas já completas (4/4) nunca veem o boas-vindas automaticamente.

## ADR-013 — Tabela de preço por cliente em centavos, resolvida no servidor

- **Contexto:** Clientes B2B pedem preço diferenciado por cliente (preço fixo ou % de desconto por produto, além de um desconto padrão) e ajustes pontuais de negociação no pedido, sem mexer no catálogo.
- **Decisão:** (1) tabela `cliente_produto_precos` com índice único `(company_id, cliente_id, produto_id)` e `pricing_mode IN ('fixed','discount_pct')`; o preço fixo é gravado em **`fixed_price_cents INTEGER`** (e não `REAL` em reais), seguindo o padrão do sistema (`price_cents`, `unit_price_cents`) para evitar erro de arredondamento em ponto flutuante; (2) precedência única em `lib/pricing.js` (`resolveUnitPrice`), usada pela prévia da tela e pelo servidor — o servidor sempre recalcula; (3) a "unidade" do produto reaproveita `products.unit`, já existente, em vez de uma coluna `unidade` duplicada; (4) a edição pontual só é aceita de quem pode mexer em preço (`canManageCompany`, papel dono) e fica marcada no item (`price_source = 'manual'`), com o preço de catálogo do momento em `list_price_cents`; (5) desconto padrão e preços especiais são política de preço: só o dono altera.
- **Consequências:** Itens já gravados antes da v1.12.0 ficam com `price_source` nulo (tratados como catálogo). Ao editar um orçamento, as linhas automáticas são recalculadas com a tabela vigente do cliente; as editadas no pedido mantêm o valor. Vendedor vê os preços aplicados, mas não os altera.

## ADR-014 — Contato da Receita como sugestão e Google Places sem cache, com trava diária

- **Contexto:** O telefone cadastrado na Receita Federal muitas vezes é do escritório de contabilidade e era autopreenchido no cliente. A Google Places API (New) ajuda a achar o telefone comercial, mas os Termos de Uso da Google Maps Platform proíbem armazenar o conteúdo retornado e exigem atribuição; a cota gratuita do Text Search Enterprise é de 1.000/mês. Padrão definido primeiro no Gumô Núcleo (ADR-010 de lá).
- **Decisão:** (1) `lib/cnpj-lookup.js` sincronizado com o Núcleo (aditivos `contato_sugerido`, `email_sugerido`, `telefone_sugerido`); em `/clientes` o telefone da Receita só entra por "Usar este contato", com o aviso "Dados da Receita — confirme se não é o contato do contador."; (2) `POST /api/cnpj/[cnpj]/google-places` monta a busca no servidor a partir dos dados da Receita, com `GOOGLE_PLACES_API_KEY` só no Worker; (3) trava rígida de 30/dia (fuso de Brasília) numa tabela D1 própria criada sob demanda (`CREATE TABLE IF NOT EXISTS`, sem `PRAGMA`), reservada antes da chamada com `UPDATE … WHERE count < 30`; sem D1 ou sem chave, não chama o Google; (4) nenhum dado do Places em D1/KV/Cache API/navegador, `no-store` e "Fonte: Google Maps" sempre visível. Sem botão para gravar o telefone do Places: a pessoa liga ou copia.
- **Consequências:** A trava é global (todas as empresas do Flow somadas), não por tenant. Cada clique consome uma vaga, mesmo repetindo o CNPJ (sem cache por regra de ToS).

## ADR-015 — Atacado por quantidade concorre com a tabela do cliente; embalagem só sugere

- **Contexto:** Distribuidores vendem com preço progressivo por volume e em caixa fechada/pedido mínimo, e já têm preços especiais por cliente (ADR-013).
- **Decisão:** (1) `produto_faixas_preco` guarda preço absoluto por faixa em **`unit_price_cents INTEGER`** (não `unit_price REAL`), pelo mesmo motivo do ADR-013; (2) a faixa não soma com descontos: concorre com o preço 1º–3º do cliente e vence apenas se for **estritamente menor** — o cliente sempre recebe a condição mais vantajosa e a tela mostra a economia; a edição pontual do dono segue acima de tudo; (3) `min_qty`/`pack_multiple` são **avisos com ajuste em 1 clique**, não validação bloqueante no servidor (Lei de Postel), para permitir negociação de unidade avulsa; (4) uma dica por linha (embalagem antes de degrau) para não poluir a leitura.
- **Consequências:** Mudar o preço do catálogo não move as faixas (são valores absolutos). Uma faixa mais cara que o preço do cliente simplesmente nunca é aplicada. Pedidos fora da caixa são possíveis e ficam visíveis na tela de edição.

## ADR-016 — Telemetria de atividade por empresa para o Health Score do Núcleo

- **Contexto:** O Gumô Núcleo passou a mostrar a saúde de uso dos clientes piloto (Ativo / Atenção / Em risco), mas o `GET /api/internal/ai-usage` só trazia consumo de IA e apenas das empresas que usaram IA no mês. `products` não tinha data de criação/edição.
- **Decisão:** (1) `SCHEMA_VERSION = 8` (`migrateV8`, idempotente, sem pragma): `products.updated_at` (NULL em produtos antigos; o SQLite não aceita `DEFAULT datetime('now')` em `ADD COLUMN`), gravado na criação/edição do catálogo e na importação, e índices `idx_orders_company_updated` / `idx_products_company_updated`; (2) o mesmo endpoint e o mesmo `NUCLEO_SYNC_TOKEN` ganham `activity[]` (aditivo) com todas as empresas; (3) "ação" = pedido ou produto criado/alterado na janela de 7 dias (um registro alterado várias vezes conta uma vez); cada valor vem de subconsulta por `company_id` nos índices (MAX = uma leitura; COUNT só percorre a janela), limitado a 500 empresas.
- **Consequências:** Produtos antigos só passam a contar quando forem editados. Movimentos manuais de estoque e cadastro de clientes não contam como atividade. Nenhum nome de cliente/produto ou valor sai do Flow.

## ADR-017 — PDF comercial desenhado com pdf-lib no Worker; conversão com checagem atômica de estoque

- **Contexto:** O PDF precisava de layout editorial (miniaturas grandes, blocos, totais, assinaturas) e paginação sem cortar itens. O Flow roda no Cloudflare Workers (plano Free), sem navegador headless para imprimir HTML.
- **Decisão:** (1) continuar com **pdf-lib** e desenhar o layout em pontos A4, num módulo puro (`lib/order-pdf-layout.js`) testável em Node; o "break-inside: avoid" é feito medindo cada bloco antes de desenhar; Helvetica padrão (WinAnsi) com filtro de caracteres sem glifo (emoji) para nunca quebrar a geração; (2) frete e serviços em **centavos** (`frete_cents`, `servicos_cents`, padrão do ADR-013) e validade como data `AAAA-MM-DD` (`valid_until`), sem backfill: o valor ausente vale 7 dias após a criação; (3) "Converter em Pedido" = `orcamento → aprovado` via `changeOrderStatusCore` com `requireStock`, que reaproveita o predicado de saldo da separação dentro do mesmo `UPDATE` (atômico) mas não baixa estoque; (4) WhatsApp: Web Share de arquivo só em toque (`pointer: coarse`) com o PDF pré-carregado, para não perder o gesto do usuário; no desktop, `wa.me` abre no mesmo clique (sem bloqueio de pop-up) e o PDF é baixado para anexar — o `wa.me` não aceita anexos.
- **Consequências:** Tipografia do PDF é Helvetica (Plus Jakarta Sans exigiria embutir a fonte e `fontkit`, aumentando o bundle do Worker). O total do pedido passa a incluir frete e serviços, inclusive nos relatórios que somam `total_cents`. Converter um orçamento sem saldo é recusado com mensagem; a baixa continua na separação.

## ADR-018 — Condição de pagamento com parcelas geradas na confirmação; estoque mínimo reaproveitado

- **Contexto:** Lojas B2B vendem a prazo (30/60/90) e no fiado e precisavam acompanhar o que têm a receber, além de saber a comissão de cada vendedor. O pedido pedia `estoque_minimo` em produtos, mas `products.min_stock` já existe desde a v1 com exatamente essa regra (cadastro, edição, importação, backup, filtro "Estoque baixo" e selo do menu).
- **Decisão:** (1) `SCHEMA_VERSION = 10` (`migrateV10`, idempotente, `sqlite_master`, sem pragma): `orders.payment_terms` (chaves fixas `A_VISTA_PIX`, `30_DIAS`, `30_60`, `30_60_90`, `FIADO`; NULL em pedidos antigos = à vista), `orders.vendedor_nome`, `orders.comissao_pct REAL DEFAULT 0` e a tabela `pedido_parcelas` com `CHECK (status IN ('pendente', 'pago', 'atrasado'))`. O valor da parcela é `valor_cents INTEGER` (centavos, ADR-013), não `valor` em ponto flutuante; (2) **não** criar `estoque_minimo`: uma segunda coluna com a mesma regra divergiria de `min_stock`; o selo "Estoque baixo" usa `stock <= min_stock`; (3) parcelas nascem na **confirmação** (status `aprovado`), não no orçamento: divisão em centavos com `floor` nas primeiras e o resto na última (soma sempre exata), vencimentos a partir da data de confirmação no fuso de Brasília; Fiado = 1 parcela em 30 dias; (4) geração idempotente por `INSERT OR IGNORE` + índice único `(pedido_id, numero_parcela)`, chamada depois da guarda atômica de status (inclusive na aprovação pública); (5) parcela paga nunca é reescrita: editar um pedido aprovado só refaz as parcelas se nenhuma foi paga, e cancelar apaga só as em aberto; (6) comissão = `comissao_pct` sobre os itens (total − frete − serviços), arredondada ao centavo; só o dono define a comissão e vê Financeiro e comissões.
- **Consequências:** Pedidos confirmados antes da v1.15.0 não ganham parcelas retroativas. "Atrasado" é gravado de forma preguiçosa (ao abrir o Financeiro); a tela sempre calcula a situação pela data. O QR Pix do PDF (que cobra o total) só aparece em À vista Pix ou em pedidos sem condição; em 30d, 30/60, 30/60/90 e Fiado o PDF mostra apenas a condição em "Condições". A página pública `/p/[token]` não mudou.

## ADR-019 — Foto do produto com IA: duas etapas com cota da empresa e armazenamento R2 com fallback D1

- **Contexto:** O cadastro por foto precisava padronizar a imagem em estúdio (#FFFFFF 1:1, rótulo preservado), sugerir os dados da embalagem sem atropelar o que a pessoa já digitou, respeitar a cota de IA da empresa e guardar as fotos de forma mais leve que BLOB no D1. O `wrangler.jsonc` só pode mudar com revisão humana (regra 7 do AGENTS.md), e declarar um bucket R2 inexistente quebra o deploy.
- **Decisão:** (1) duas chamadas separadas à Gemini `generateContent` — imagem (`GEMINI_IMAGE_MODEL`, padrão `gemini-2.5-flash-image`) e leitura em JSON com `responseSchema` (`GEMINI_VISION_MODEL`, padrão `gemini-2.5-flash`) —, para mostrar etapas reais ("Removendo fundo…" → "Lendo embalagem…") e repetir só a que falhou; (2) cada chamada **bem-sucedida** registra 1 uso em `ai_usage_logs` com `company_id`, e a cota (`companies.ai_monthly_limit` ou `GUMO_IA_MONTHLY_LIMIT`, mais o teto por login do ADR-004) é conferida **antes** de chamar; respeita `GUMO_IA_ENABLED`; (3) 1 retry automático em 503/429/500/rede e, persistindo, resposta `retryable` com mensagem amigável (sem texto técnico da API); cota esgotada e IA desligada não oferecem "Tentar novamente"; (4) a resposta da IA vira texto simples no servidor (`sanitizeSuggestionText`: tira Markdown, HTML e controle) e vai só em `value` de inputs; unidade normalizada para os códigos do catálogo; (5) regra de sugestão: campo vazio é preenchido, campo preenchido pede confirmação, nada vazio apaga nada (`planSuggestions`); (6) nada é gravado antes da escolha na prévia Antes vs. Depois; no cadastro, a foto escolhida segue no próprio formulário (input file preenchido via `DataTransfer`); (7) armazenamento: R2 quando o binding `PRODUCT_PHOTOS` existir (chave por SHA-256, cache imutável, D1 só com metadados), senão BLOB no D1 como antes; o código não altera `wrangler.jsonc`; (8) a foto final é JPEG 1024px ≤ 900 KB gerada no navegador (cabe no limite de 1 MB das Server Actions e o PDF comercial embute; WebP só na entrada da IA).
- **Consequências:** Até o bucket ser criado e o binding adicionado (revisão humana), as fotos novas continuam no D1, só que menores. Ao ativar o R2, fotos antigas seguem no D1 até serem trocadas (leitura híbrida, sem migração em lote). Excluir um login apaga as linhas de `product_images`, mas não os objetos no R2 (limpeza por prefixo `empresas/{id}/` fica como tarefa separada). Um fluxo completo gasta 2 usos da cota.

## ADR-020 — Catálogo em PDF com prévia exata e link leve gerado na hora

- **Contexto:** Lojistas precisam mandar o catálogo no WhatsApp, às vezes com a tabela de um cliente, sem preço ou só uma categoria. Catálogos grandes geram PDFs pesados para anexo, e a pessoa precisa saber o que vai sair antes de gerar.
- **Decisão:** (1) layout puro com pdf-lib (`lib/catalog-pdf-layout.js`), reaproveitando o texto seguro e os cantos arredondados do PDF comercial; grade de 2 colunas (card 116 pt com foto 1:1 de 92 pt contida em moldura branca) ou lista compacta (50 pt); título de categoria nunca fica sozinho no pé da página; (2) capa e sumário são inseridos **depois** do conteúdo (`insertPage`), para o sumário trazer o número real da página; (3) a prévia da tela simula o mesmo layout com as mesmas medidas (`CATALOG_METRICS` em `lib/catalog-export.js`), então "~N páginas" bate com o PDF (coberto por teste); (4) preço do cliente pela engine oficial `resolveUnitPrice` (regra do produto → desconto padrão → catálogo), com o preço de catálogo riscado quando maior; o custo nunca é lido; (5) acima de 80 itens a tela sugere enviar por categoria ou o **link leve**: `/c/[token]` guarda só as opções (JSON) e gera o PDF na hora, com preços atuais, por 30 dias, com os headers de privacidade de `/p`; (6) WhatsApp: no celular com Web Share de arquivo, o 1º toque gera o PDF e o 2º compartilha (o navegador exige gesto do usuário); no desktop, `wa.me` abre no mesmo clique (com o número do cliente no modo cliente) e o PDF é baixado para anexar; (7) `companies.whatsapp` (só dígitos) alimenta a capa; ordem alfabética em pt-BR com acentos (`Intl.Collator`), não `COLLATE NOCASE`.
- **Consequências:** Quem tiver um link leve com tabela de cliente vê esses preços até o link expirar (não há revogação manual nesta versão). O PDF é gerado no Worker a cada pedido (sem cache), o que mantém os preços atuais mas custa CPU em catálogos grandes; o teto é 600 itens por PDF.

## ADR-021 — Catálogo online público: vitrine sem login, preço server-side, cliente anônimo e rate limit reaproveitado

- **Contexto:** Lojistas queriam uma vitrine pública acessível 24h pelo celular, sem exigir cadastro do comprador, onde o cliente monta um carrinho e o pedido cai diretamente no Flow como rascunho de orçamento. Decisões relevantes: (a) onde guardar as configurações da vitrine; (b) como identificar o comprador sem criar contas; (c) como impedir que o browser adultera preços; (d) rate limit do endpoint público sem nova tabela.
- **Decisão:**
  - (1) **Configurações da vitrine** em 4 colunas novas em `companies` (`catalogo_ativo`, `catalogo_slug`, `catalogo_exibir_preco`, `catalogo_ocultar_sem_estoque`), com índice único parcial `WHERE catalogo_slug IS NOT NULL`. O slug identifica a loja publicamente (`/loja/[slug]`) e é único por empresa.
  - (2) **Comprador anônimo:** no checkout pedimos apenas nome e WhatsApp (obrigatórios) e Empresa/CNPJ e Observações (opcionais). Um cliente temporário é criado no D1 com esses dados para montar o pedido normalmente. Os dados do comprador real ficam também em `catalogo_pedidos` (ligação 1-para-1 com `orders`), separados do cliente gerado, para não sujar a lista de clientes.
  - (3) **Preço sempre server-side:** `createCatalogoDraft` em `lib/catalogo-online.js` ignora qualquer campo de preço enviado pelo browser e usa `resolveUnitPrice` de `lib/pricing.js` com `override = null` e sem tabela de cliente (comprador anônimo recebe preço de catálogo ou faixa de atacado, o que for menor). Nunca `REAL` em banco — `unit_price_cents INTEGER`.
  - (4) **Rate limit sem tabela nova:** reaproveitamos `auth_rate_limits` com chave prefixada `cat:<slug>:<hash_ip>` (5 tentativas por 60 min). O hash do IP é determinístico mas não criptográfico — suficiente para diferenciar origens sem guardar o IP bruto.
  - (5) **`origin = 'catalogo_online'`** em `orders.origin` e badge discreto na lista e no detalhe do pedido para a equipe revisar antes de converter em pedido.
  - (6) **Vitrine fora de indexação:** `noindex/nofollow` e `Referrer-Policy: no-referrer` via `next.config.js`, mesmo padrão de `/p/[token]` e `/c/[token]`.
- **Consequências:** A vitrine não tem autenticação do comprador — qualquer pessoa com o link acessa. Para proteção, o catálogo pode ser desativado a qualquer momento. O cliente criado anonimamente aparece na lista de clientes com o nome e WhatsApp fornecidos; uma limpeza manual ou automática futura pode unificar esses clientes com os já cadastrados pelo CNPJ. A faixa de atacado funciona normalmente (o comprador anônimo não tem desconto de cliente). A tabela `catalogo_pedidos` permite futuramente exibir um histórico de compras pelo WhatsApp sem expor o restante do sistema.

## ADR-022 — Radar de abertura contado pelo navegador e aceite do cliente sem conversão automática

- **Contexto:** O vendedor manda o orçamento no WhatsApp e não sabe se o cliente abriu. A página `/p/[token]` já tinha aprovação, mas ela mudava o status para `aprovado` e gerava parcelas na hora, sem conferir estoque nem registrar quem aprovou. Prévias de link do WhatsApp e robôs baixam a página e gerariam aberturas falsas.
- **Decisão:**
  - (1) **Contagem por aviso do navegador** (`POST /p/[token]/visita`), não na renderização: robôs e prévias só baixam o HTML, e o Server Component não enxerga o método `HEAD`. O servidor ainda filtra por User-Agent, cabeçalhos de prefetch e sessão da equipe. Só orçamento aberto conta.
  - (2) **Debounce de 60s** com `INSERT ... ON CONFLICT DO UPDATE ... WHERE ... RETURNING` em `quote_view_hits`: acessos simultâneos contam uma vez. A janela começa na última abertura contada.
  - (3) **IP só como SHA-256 com `SESSION_SECRET`**: sem segredo, o espaço de IPv4 é pequeno e o hash poderia ser revertido por tentativa. O rate limit usa o mesmo hash.
  - (4) **O aceite não converte.** `client_approved_*` é gravado com o status em `orcamento`; o vendedor converte com 1 clique pelo fluxo atômico já existente (ADR-017), que confere o estoque e gera as parcelas.
  - (5) **O aceite vale para a versão vista:** editar o orçamento aberto apaga o aceite. Depois da conversão, o registro é mantido.
  - (6) **ntfy é best-effort:** roda depois da resposta (`after`), com timeout de 2,5s e sem lançar erro. O tópico funciona como senha: mínimo de 8 caracteres, mascarado na tela e fora das rotas públicas. O aviso leva só o número do orçamento e o link do painel, porque o ntfy.sh é um serviço externo.
  - (7) **Abrir o link não altera `orders.updated_at`**, para não contar como atividade da empresa no Health Score (ADR-016).
- **Consequências:** Cliente com JavaScript desligado não é contado e não aprova pelo link. Links criados antes da v1.19.0 aparecem como "Não aberto" até a próxima abertura, porque não havia registro. Pessoas diferentes atrás do mesmo IP contam uma vez por minuto. A equipe só é reconhecida quando está logada no mesmo navegador. Pedidos aprovados pelo link antes desta versão seguem com status `aprovado`, sem nome de quem aprovou.

## ADR-023 — Radar de clientes sem comprar calculado na leitura e repetição de pedido pelo motor de preços

- **Contexto:** A equipe não via quais clientes pararam de comprar, e "Duplicar" copia os preços antigos, o que é arriscado meses depois. "Inativo" já significava cliente desativado em `/clientes`.
- **Decisão:**
  - (1) **Radar calculado na consulta**, sem tabela nem rotina agendada: último pedido efetivado (`SOLD_STATUSES`) por cliente ativo, sempre com `company_id`. Na tela o nome é "Clientes sem comprar", para não confundir com cliente desativado.
  - (2) **Data da compra** = criação do pedido ou, se mais recente, a criação das parcelas (confirmação). Um orçamento antigo convertido ontem não aparece como cliente parado.
  - (3) **Contato registrado por rota com `keepalive`**, não por Server Action: no celular, o navegador vai para segundo plano ao abrir o WhatsApp. O registro marca o clique, não a mensagem enviada.
  - (4) **Repetir usa `createOrderCore`**: só produto e quantidade saem do original; o preço vem da tabela atual. Preço editado à mão no original também é recalculado. Condição de pagamento, vendedor, comissão, frete e serviços são mantidos; frete e serviços não têm tabela para recalcular, então o aviso pede conferência. Observações não são copiadas, porque aparecem no PDF e costumam valer só para aquela entrega.
  - (5) **Aviso gravado com o orçamento** (`repeat_notice`), na mesma transação e com os preços que foram gravados. Recalcular na leitura mudaria o aviso quando o catálogo mudasse.
  - (6) **"Duplicar" continua igual**, para refazer um documento com os mesmos preços.
- **Consequências:** Pedidos sem parcelas (confirmados antes da v1.15.0 ou com total zero) usam a data de criação. O aviso descreve o momento da repetição: não muda se o vendedor editar o orçamento e some quando ele vira pedido. A lista mostra até 200 clientes por vez; as contagens são completas. Cliente desativado não pode ter pedido repetido.

## ADR-024 — Vitrine pública: nada sensível no HTML, limite atômico e cliente único por telefone

- **Contexto:** A auditoria pós-sprint mostrou preço no HTML de lojas "Sob consulta", imagens atrás do login, hash de IP reversível (ADR-021, item 4), um cliente novo a cada pedido e pedidos anônimos contando como uso no Health Score.
- **Decisão:**
  - (1) **O padrão de `loadPublicProducts` é não expor preço.** Quem quer mostrar passa `exibirPreco: true`.
  - (2) **Imagens públicas por slug**, conferindo loja ativa e produto à mostra. As rotas da área logada continuam exigindo sessão.
  - (3) **Substitui o item 4 do ADR-021:** o IP usa `hashVisitorIp` (SHA-256 com `SESSION_SECRET`). Contar e decidir ficam no mesmo `INSERT ... ON CONFLICT ... RETURNING`. O teto por loja só conta quem passou pelo limite do próprio IP.
  - (4) **Cliente reaproveitado por empresa + telefone**, comparando só dígitos, com ou sem 55. O cadastro não é alterado, porque o comprador não é autenticado; o nome digitado fica em `catalogo_pedidos`.
  - (5) **Pedido da vitrine conta como atividade só depois de tratado** (`updated_at > created_at`).
- **Consequências:** Um ataque com muitos IPs pode esgotar o teto e pausar os pedidos da loja por até uma hora, o que é melhor que encher o painel. Quem digitar o telefone de um cliente tem o pedido ligado a ele, então a equipe confere antes de converter. Imagens com `?v=` podem ficar no cache do navegador depois que a loja é desligada.

## ADR-025 — Foto com IA: motivo do provedor no log e etapas independentes

- **Contexto:** 429, 500, 503 e falha de rede viravam o mesmo `503 transient`, sem log. Não dava para saber se era sobrecarga ou cota, e a tela pedia para tentar de novo mesmo quando não adiantava.
- **Decisão:**
  - (1) **Uma linha JSON por tentativa com falha** em `console.error`, com o texto do provedor limpo de chave e base64 e cortado em 500 caracteres. O texto técnico não vai para a tela.
  - (2) **429 é separado pelo corpo do erro:** `quotaId` diário, `limit: 0` ou mensagem de cota/faturamento sem limite por minuto viram `provider_quota`; o resto segue `transient`. O retry automático vale para todo 429.
  - (3) **`provider_quota` não é `quota`:** `quota` é a cota mensal da empresa no Gumô Flow; `provider_quota` é a da conta na Gemini.
  - (4) **Etapas independentes** (`lib/product-ai-steps.js`): complementa o ADR-019. A leitura usa a foto original e outro modelo, então não depende do fundo.
- **Consequências:** Se o Google mudar o texto ou os `quotaId`, um 429 pode ser classificado errado, mas o log mantém o motivo original. Se o fundo falhar, a leitura ainda usa 1 crédito quando dá certo. `GEMINI_IMAGE_MODEL` e `GEMINI_VISION_MODEL` continuam trocando os modelos sem novo código.

---

## ADR-026 — PWA do lojista: identidade fixa, zero cache e vitrine fora do app

- **Contexto:** O painel precisa instalar bem no Android e no iPhone e servir de base para uma TWA na Play Store. A vitrine e o pedido público dividem o mesmo domínio, mas são do cliente final.
- **Decisão:**
  - (1) **`id: "/pedidos"` com `start_url: "/"`.** Sem `id`, a identidade do app é a `start_url`, e trocá-la duplicaria o app de quem já instalou. O `id` não deve mudar.
  - (2) **Service worker sem Cache Storage.** Só trata navegação do painel e, sem rede, responde a tela "Sem conexão" embutida no próprio `sw.js`. Um `/offline.html` em cache falharia: a Cloudflare o redireciona para `/offline`, e o navegador recusa resposta redirecionada em navegação. O status é 200 porque a TWA encerra o app em erro offline.
  - (3) **`/loja` e `/p` não anunciam o manifest** (`CLIENT_PAGE_METADATA`), e `/loja`, `/p` e `/c` não registram nem passam pelo service worker.
  - (4) **`beforeinstallprompt` é escutado no módulo**, não em `useEffect`, porque pode disparar antes da hidratação.
- **Consequências:** Sem internet não há consulta a dados, só o aviso. Para publicar a TWA falta `public/.well-known/assetlinks.json`, que depende do nome do pacote e da impressão SHA-256 da chave de assinatura do Play Console.

---

## ADR-027 — Pacote de venda: página em `/`, equipe, prévia do link e desfazer pagamento

- **Contexto:** Para vender faltavam uma página pública, a gestão de vendedores pelo lojista, uma prévia decente do link no WhatsApp, documentos legais e a volta de um pagamento marcado por engano.
- **Decisão:**
  - (1) **`start_url` continua `/`.** Quem já instalou o app também abre em `/`, então mudar o manifest não bastaria. No modo instalado o CSS esconde a página de venda desde o primeiro quadro e o cliente segue para `/pedidos`.
  - (2) **`COMMERCIAL_WHATSAPP` é secret, não `vars`.** `wrangler.jsonc` é protegido e, sem `keep_vars`, um deploy apaga variáveis criadas no painel da Cloudflare; secrets ficam. Sem número válido o botão usa o e-mail oficial.
  - (3) **Remover da equipe apaga só o vínculo** com a empresa. O login pode pertencer a outras lojas e os pedidos guardam o autor. Donos e sócios não saem por essa tela.
  - (4) **A prévia do orçamento não leva cliente, valor nem itens**, porque aparece na conversa sem abrir o link. As URLs usam a origem oficial, nunca o `Host` da requisição.
  - (5) **Desfazer pagamento** devolve a parcela a pendente ou atrasada pelo vencimento. Em pedido cancelado ela é removida, como as demais em aberto.
- **Consequências:** Quem foi removido e precisa voltar depende do suporte, porque o convite do lojista não vincula contas existentes (F-P0-3). O WhatsApp guarda a prévia por um tempo, então uma logo nova pode demorar a aparecer. Os textos legais têm trechos a preencher e não valem como versão final.

---

## ADR-028 — Vários donos e permissões por módulo

- **Contexto:** Só havia dono e vendedor. Sócio não era gerenciável pela loja, quem saía só voltava pelo suporte e a Gumô IA recebia o faturamento de qualquer login.
- **Decisão:**
  - (1) **Três perfis em `company_users.role`** (`dono`, `vendedor`, `personalizado`), com a lista de módulos em `permissions` (JSON) só no personalizado. As regras ficam em `lib/permissions.js`, sem banco, e **o padrão é negar**. A migração v16 só acrescenta colunas: ninguém muda de papel.
  - (2) **Módulos:** Financeiro (baixas e comissão), Relatórios (faturamento), Catálogo (produtos, custo, preço, desconto e estoque) e Equipe. Configurações da empresa, Pix, tema, backup e ativação de clientes seguem só com o dono.
  - (3) **`companies.user_id` é o titular e é sempre um dono ativo.** Só ele muda o próprio acesso; ao sair, a titularidade passa a um sócio na mesma transação. Arquivar a empresa continua só com ele.
  - (4) **Último dono:** convite pendente ou acesso desativado não conta como dono ativo. A conferência também está na escrita, para dois donos saindo ao mesmo tempo.
  - (5) **Quem só gerencia equipe** não cria dono, não concede módulo que não tem, não mexe em quem tem mais acesso nem em si mesmo.
  - (6) **Desativar é por empresa** (`company_users.active`), nunca `users.active`, que é do login inteiro. Substitui o item 3 do ADR-027. Convidar de novo não reativa: a F-P0-3 continua valendo.
  - (7) **Gumô IA:** sem Relatórios nem Financeiro, as consultas de total não rodam. Uma instrução ao modelo sozinha não bastaria.
  - (8) **Rotas devolvem 403; páginas redirecionam e Server Actions recusam** sem executar. O `forbidden()` do Next ainda é experimental.
- **Consequências:** Quem foi removido antes desta versão teve o vínculo apagado e ainda depende do suporte. O vendedor continua vendo o valor de cada pedido e o CSV de `/pedidos/exportar`, porque trabalha com eles, e portanto consegue somá-los por conta própria.

---

## ADR-029 — Backup JSON por empresa e restauração sem apagar o que é novo

- **Contexto:** A planilha de backup não podia ser restaurada, e a recuperação do D1 volta todas as lojas juntas.
- **Decisão:**
  - (1) **Restaurar não apaga registros novos.** Produtos, clientes e pedidos do arquivo voltam ao que eram; o que foi criado depois continua. Voltar a um retrato exato apagaria vendas feitas depois do backup.
  - (2) **Nenhum id do arquivo é gravado.** Produtos casam por id ou código, clientes por id ou dados de cadastro, pedidos por número, sempre com `company_id` da empresa ativa. Um id alheio no arquivo vira, no máximo, um registro novo na própria empresa.
  - (3) **Só na empresa de origem.** Quem tem várias lojas não consegue sobrepor uma com o backup da outra.
  - (4) **Duas etapas:** a prévia só lê e devolve um código calculado do arquivo e do plano. Aplicar exige esse código e a confirmação; se algo do plano mudou, responde 409.
  - (5) **Um único `db.batch`** com as linhas em parâmetros JSON (`json_each`): poucas instruções, atômico e repetível.
  - (6) **As movimentações de estoque dos pedidos entram no arquivo**, porque o cancelamento devolve estoque lendo essas linhas. O estoque final é o do backup menos o que saiu em pedidos posteriores.
  - (7) **Ficam fora do arquivo** senhas, sessões, equipe, link público do pedido, hash de IP, tópico do ntfy e fotos dos produtos. CNPJ e endereço da loja online não são restaurados, por serem únicos entre empresas.
- **Consequências:** Limite de 15 MB. Pedido recriado precisa de um novo link público e fica com quem restaurou como autor. Pagamentos registrados depois do backup, em pedidos que estão nele, deixam de constar; a prévia mostra quantos.

---

## ADR-030 — Aviso de erro 5xx por e-mail

- **Contexto:** Uma falha em produção só era conhecida quando o cliente reclamava.
- **Decisão:**
  - (1) **Resend com `ALERT_EMAIL`**, sem serviço nem biblioteca nova. Os dois são secrets, porque um deploy apaga variáveis criadas no painel.
  - (2) **Lista do que entra, e não do que sai:** ambiente, padrão da rota (`/p/[token]`, nunca o endereço visitado), método, status, erro, requestId e horário. A mensagem ainda perde e-mails, documentos, telefones, credenciais, links e textos entre aspas; da pilha ficam função, arquivo e linha.
  - (3) **Cooldown de 15 minutos por rota + erro** no D1, com memória do isolate como reserva quando a falha é o próprio banco. Teto de 10 avisos por hora, porque a cota do Resend também serve aos convites.
  - (4) **`env.DB` direto**, sem `getDB()`, que pode ser a origem do erro.
- **Consequências:** Um nome próprio solto, sem aspas, dentro de uma mensagem de erro não é reconhecido pelo filtro. Erros só do navegador e falhas das consultas externas de CNPJ e Google Maps não geram aviso.
