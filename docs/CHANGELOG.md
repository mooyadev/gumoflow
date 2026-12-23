# Changelog — Gumô Flow

Todas as mudanças relevantes do **Gumô Flow** (`mooyadev/gumoflow`) são registradas neste arquivo seguindo Versionamento Semântico.

---

## [Não lançado]

### Adicionado
- **Aviso de erro 5xx por e-mail** para quem opera o Flow (`ALERT_EMAIL`, via Resend), sem dados pessoais e no máximo um a cada 15 minutos por rota e erro. Sem configuração, só o log JSON. Ver ADR-030.
- **Backup completo em JSON e restauração** em Conta > Empresa, só para donos: prévia, confirmação e aplicação em uma única transação, apenas na empresa de origem. Ver ADR-029.
- **Página de venda em `/`**, com botão de WhatsApp vindo de `COMMERCIAL_WHATSAPP`. Sem número válido, o botão vira "Falar por e-mail". Quem está logado ou abre o app instalado vai direto ao painel.
- **Tela "Equipe"** (`/equipe`): convidar pessoas, ver convites pendentes e desativar o acesso à empresa. O login e os pedidos da pessoa continuam.
- **Vários donos e permissões por módulo:** ao convidar ou editar, o dono escolhe Dono / Sócio, Vendedor ou Personalizado e liga Financeiro, Relatórios, Catálogo e Equipe por pessoa. Ver ADR-028.
- **Reativar membro** desativado direto na Equipe, com o mesmo perfil de antes, sem chamado no suporte.
- **Trava do último dono:** a empresa nunca fica sem dono ativo.
- **Prévia do link no WhatsApp** com nome e logo da loja em `/loja` e `/p`. A do orçamento não cita cliente nem valor.
- **Desfazer pagamento** no Financeiro e na tela do pedido, para quem tem o módulo Financeiro.
- **`/termos` e `/privacidade`** em rascunho, com aviso de revisão jurídica pendente e fora de buscadores. Substituem as janelas de uma frase do login.
- **Convite "Instalar app"** no topo do painel, só no celular e quando o navegador oferece a instalação. Pode ser dispensado (`localStorage`) e não aparece no app instalado. O caminho continua em Minha conta e no menu do avatar; no iPhone, ali fica a dica "Compartilhar > Adicionar à Tela de Início".
- **Tela "Sem conexão"** ao abrir o painel sem internet, sem guardar nenhuma resposta do servidor no aparelho.
- **Ícone maskable 192×192.**

### Corrigido
- **Faturamento na Gumô IA:** o contexto enviado à IA incluía o total vendido, ticket médio e rankings para qualquer pessoa. Agora só vai para quem tem Relatórios ou Financeiro; para os demais, os totais nem são consultados.
- **Totais da empresa em `/pedidos`:** os cartões do topo mostram contagens, e não valores somados, para quem não vê faturamento.
- **403 de verdade** em `/relatorios/export` e `/conta/backup`, que antes redirecionavam.
- **Tema trocando em `/conta?secao=empresa`:** o formulário aplicava o modo da empresa por cima de "Minha aparência". A preferência pessoal vale em todas as telas; a prévia de modo só aparece para quem segue o padrão da empresa.
- **Ícones do app fora do padrão 04A:** os PNGs de `public/brand/` tinham os dois quadrantes superiores com o arco invertido. Foram gerados de novo a partir dos 4 paths oficiais.
- **iPhone:** `apple-mobile-web-app-capable` não chegava ao HTML, porque o Next só emite `mobile-web-app-capable`.
- **Vitrine `/loja` e pedido `/p`** ofereciam ao cliente final a instalação do painel do lojista. Não anunciam mais o manifest nem registram o service worker.
- **Topo e menu lateral** respeitam o recorte da tela (`safe-area-inset`).
- **Rádios e caixas de seleção gigantes no celular** ("Minha aparência" e "Catálogo online"): a regra global de campos de texto também valia para eles.
- **Zoom automático do iPhone** ao tocar em busca, preço, desconto e CNPJ: todo campo do painel tem 16px no celular.
- **Alvos de toque** de filtros, chips, seções expansíveis, links de ação e "Buscar CNPJ" com pelo menos 40px.
- **Caixas de texto longo** respeitam o número de linhas previsto; em Importar planilha aparecia só uma.
- **Título "Catálogo" cortado** no celular: os três botões vão para a linha de baixo. Cartões de Conta e Importar deixam de ficar colados.

### Alterado
- **`npm run build` gera o Worker do OpenNext** (`scripts/build.mjs`), e não só o build do Next. O preview da Cloudflare nos branches publica com `wrangler versions upload`, que precisa de `.open-next/` pronto.
- **Interface sem emojis:** `✨`, `✓` e `✕` viram ícones SVG em traço fino (`components/icons.js`). Regra permanente no `AGENTS.md`.
- **Manifest:** `start_url` passa a `/`, com `id` fixo em `/pedidos` para não duplicar o app de quem já instalou. Ver ADR-026. Testes em `tests/pwa.test.mjs`.

---

## [1.20.2] — Diagnóstico da Foto com IA

### Corrigido
- **Erro da Gemini na foto com IA não deixava rastro:** cada tentativa com falha gera um `console.error` em JSON (`event: "gemini_generate_content_error"`) com `model`, `upstreamStatus`, `upstreamCode`, `upstreamMessage`, `quotaIds`, `attempt` e `durationMs`. Chave de API e base64 são removidos do texto.
- **Falha em "Removendo fundo" travava "Lendo embalagem":** a leitura segue com a foto original. Tentar o fundo de novo não relê nem cobra a leitura outra vez. Se a recusa vale para as duas etapas (cota da empresa, IA desligada, sessão), a leitura aparece como "não executada".
- **Edição do produto:** "Salvar esta foto" continua disponível quando a padronização falha.

### Alterado
- **Códigos distintos no 503:** `transient` (sobrecarga ou limite por minuto, com "Tentar novamente"), `provider_quota` (cota diária, plano sem cota ou faturamento no provedor) e `model_unavailable` (404 do modelo). Os dois últimos não oferecem "Tentar novamente". O 404 antes saía como `502 ai_error`.
- Ver ADR-025. Versão sincronizada para `1.20.2`. Testes em `tests/product-photo-ai.test.mjs`.

---

## [1.20.1] — Hardening da Vitrine Pública e do Upgrade de Schema

### Corrigido
- **Upgrade v14 → v15 criava empresa fantasma:** o caminho incremental parava na v13, então um banco na v14 repetia a migração inteira e cada vendedor convidado sem empresa própria ganhava uma. O limite agora é `SCHEMA_VERSION`, e um teste percorre todas as versões a partir da v3.
- **"Sob consulta" vazava preço:** preço e faixas de atacado iam no HTML da vitrine. Agora não saem do servidor.
- **Foto e logo da vitrine** pediam login. Novas rotas públicas `/loja/[slug]/foto/[id]` e `/loja/[slug]/logo` (runtime `nodejs`), só para loja ativa e produto à mostra.
- **Layout da vitrine:** as classes não tinham CSS. Novo `app/loja/[slug]/loja.css`, pensado para 390px, com barra fixa, gaveta do carrinho e checkout.
- **Confirmação do pedido** sumia ao enviar, porque fechava junto com a gaveta. O total do carrinho também passa a aplicar a faixa de atacado ao somar o mesmo produto.
- **Links do WhatsApp** da vitrine e do comprador duplicavam o 55. A máscara do checkout aceita o `+55` do preenchimento automático.

### Alterado
- **Rate limit do pedido público:** IP em SHA-256 com `SESSION_SECRET`, contagem atômica (5 por hora por IP) e novo teto de 60 pedidos por hora por loja.
- **Pedido da vitrine reaproveita o cliente** ativo da empresa com o mesmo telefone, sem alterar o cadastro.
- **Health Score:** pedido da vitrine ainda não tratado pela equipe deixa de contar como atividade.
- Ver ADR-024. Versão sincronizada para `1.20.1`. Testes em `tests/loja-hardening.test.mjs`.

---

## [1.20.0] — Radar de Clientes Inativos + Repetir Pedido em 1 Clique

### Adicionado
- **Radar "Clientes sem comprar"** (`/clientes/inativos`): clientes ativos com pelo menos 1 pedido efetivado e nenhuma compra há 30, 45 ou 60 dias, ordenados por dias sem comprar ou pelo valor do último pedido. Mostra data e valor do último pedido, quantidade de pedidos e ticket médio. Orçamento aberto e pedido cancelado não contam como compra.
- **Atalhos para o radar:** card em `/pedidos` (só quando há clientes parados há 30 dias ou mais) e pílula **Sem comprar** em `/clientes`.
- **Reativar no WhatsApp:** `wa.me` com mensagem pronta (nome do cliente e da empresa, sem preços). O clique grava `clients.last_contacted_at` e mostra o selo "Contatado há Xd".
- **Repetir pedido** no radar, na ficha do cliente e em `/pedidos/[id]`: cria um orçamento com os preços recalculados no servidor pela tabela atual (cliente, volume e catálogo), sem mexer em estoque nem gerar parcelas. Item inativo ou excluído é pulado; se nenhum estiver disponível, nada é criado.
- **Aviso no orçamento repetido:** itens que mudaram de preço (de/para), itens que ficaram de fora e frete/serviços mantidos do original.
- `POST /api/clientes/[id]/contato` (runtime `nodejs`, sessão e `company_id`).
- Testes em `tests/inactive-repeat.test.mjs`.

### Alterado
- `SCHEMA_VERSION = 15` (`migrateV15`, aditiva e idempotente, zero `PRAGMA`): `clients.last_contacted_at`, `orders.repeated_from_order_id`, `orders.repeat_notice` e índice `idx_orders_company_client`. Ver ADR-023.
- Versão sincronizada para `1.20.0` em `gumo.manifest.json`, `package.json`, `package-lock.json`, `lib/health.js` e `tests/governance.test.mjs`.
- Os testes da migração v14 exigem a versão mínima que cobrem, em vez do `SCHEMA_VERSION` atual.

---

## [1.19.0] — Radar "Quem abriu o orçamento" + Aprovação Digital via WhatsApp

### Adicionado
- **Radar de abertura:** a página pública `/p/[token]` avisa `POST /p/[token]/visita` ao abrir num navegador, e o orçamento guarda `viewed_at`, `last_viewed_at` e `view_count`. Não contam robôs e prévias de link (WhatsApp, Meta, Telegram, Slack, Discord, Googlebot, Applebot, curl), `HEAD`, prefetch, a própria equipe logada e acessos repetidos do mesmo IP em até 60 segundos.
- **Aprovação digital:** "Aprovar orçamento" pede o nome de quem aprova (sugere o do cliente) e uma observação opcional, com confirmação na tela e "Avisar no WhatsApp". `POST /p/[token]/aprovar` tem limite de 10 tentativas por hora por IP, recusa orçamento vencido, convertido ou cancelado e é idempotente.
- **"Pedir ajuste no WhatsApp"** na página pública, quando a empresa tem WhatsApp cadastrado.
- **Página pública** mostra subtotal e condição de pagamento.
- **Painel:** selos "Aprovado pelo cliente", "Visto Nx · há 5 min" e "Não aberto" em `/pedidos` e `/pedidos/[id]`; filtros **Vistos** e **Aprovados pelo cliente** (também no CSV); no detalhe, quem aprovou, quando, a observação e "Converter em Pedido" em 1 clique.
- **Avisos no celular (ntfy, opcional, só dono)** em Configurações da empresa: 1ª abertura e aprovação. O tópico aparece mascarado e o aviso leva só o número do orçamento.
- Testes em `tests/quote-radar.test.mjs`.

### Alterado
- **A aprovação pelo link público não converte mais o orçamento.** Antes ela mudava o status para Aprovado e gerava as parcelas; agora registra o aceite e o vendedor converte no painel, com conferência de estoque.
- Editar um orçamento já aprovado pelo cliente apaga o aceite: o cliente precisa aprovar a nova versão.
- `SCHEMA_VERSION = 14` (`migrateV14`, aditiva e idempotente, zero `PRAGMA`): `orders.viewed_at`, `last_viewed_at`, `view_count`, `client_approved_by`, `client_approved_note`, `client_approved_ip_hash`; `companies.ntfy_topic`; tabela `quote_view_hits`. Ver ADR-022.
- Versão sincronizada para `1.19.0` em `gumo.manifest.json`, `package.json`, `package-lock.json`, `lib/health.js` e `tests/governance.test.mjs`.
- Testes que fixavam a aprovação antiga (`tests/onda1-flow.test.mjs`, `tests/receivables.test.mjs`) seguem a nova regra.

---

## [1.18.0] — Catálogo Online com Carrinho → Rascunho no Flow + WhatsApp

### Adicionado
- **Vitrine pública (`/loja/[slug]`):** página instalável sem login, com busca por nome/SKU (debounce 300ms), filtro por categoria em chips, grid responsivo (1 coluna < 640px, 2 ≥ 640px, 3 ≥ 1024px), foto do produto, badge "Estoque baixo" (`stock ≤ min_stock`), badge "Atacado a partir de N" e controle de quantidade com MOQ/múltiplo. Fora de indexação (`noindex`, `no-referrer`).
- **Carrinho flutuante:** barra bottom no mobile, drawer no desktop. Lista de itens com quantidade editável (MOQ/múltiplo), subtotal calculado em centavos (exibido em R$), dica de próxima faixa de atacado e total geral.
- **Checkout modal:** campos Nome*, WhatsApp* (máscara 11 dígitos), Empresa/CNPJ (opcional) e Observações (opcional). Validação client-side + server-side. Em sucesso exibe número do orçamento e botão "Enviar no WhatsApp" (`wa.me/55{whatsapp}`).
- **`POST /api/loja/[slug]/pedido`:** endpoint público com rate limit (5 tentativas/60min por slug+IP usando `auth_rate_limits`), recálculo 100% server-side dos preços via `lib/pricing.js` (nunca confia em preços do browser), `origin = 'catalogo_online'` nos metadados do pedido e inserção em `catalogo_pedidos`. Retorna `{ ok, orderNumber, companyWhatsapp }`.
- **`lib/catalogo-online.js`:** `loadCompanyBySlug` (slug → empresa ativa), `loadPublicProducts` (ativos, sem `cost_cents`, respeitando `ocultar_sem_estoque`), `generateUniqueSlug` (sufixo numérico em conflito), `createCatalogoDraft` (cliente anônimo + pedido + `catalogo_pedidos`).
- **`lib/catalog-rate-limit.js`:** `checkCatalogRateLimit` / `incrementCatalogRateLimit` usando `auth_rate_limits` com chave prefixada `cat:`.
- **`lib/format-money.js`:** `formatMoney(cents)` via `Intl.NumberFormat` BRL.
- **Configuração do catálogo online (`/catalogo/catalogo-online`, só dono):** toggle ativar/desativar, campo slug com geração automática e validação, select de exibição de preço, toggle ocultar sem estoque, link de prévia com "Copiar link" e "Abrir prévia".
- **Badge "Catálogo online"** na lista de pedidos (`/pedidos`) e no detalhe (`/pedidos/[id]`), com nome e link WhatsApp do comprador na seção de cliente.

### Alterado
- `SCHEMA_VERSION = 13` (`migrateV13`, idempotente, `sqlite_master`, zero `PRAGMA`): `companies.catalogo_ativo`, `catalogo_slug`, `catalogo_exibir_preco`, `catalogo_ocultar_sem_estoque`; `orders.origin`; tabela `catalogo_pedidos`; índice único parcial `idx_companies_catalogo_slug WHERE catalogo_slug IS NOT NULL`. Ver ADR-021.
- `next.config.js`: headers `noindex/nofollow` e `no-referrer` adicionados para `/loja/:slug*`.
- Versão sincronizada para `1.18.0` em `gumo.manifest.json`, `package.json`, `lib/health.js` e `tests/governance.test.mjs`.
- Testes em `tests/catalogo-online.test.mjs` (migração v13, slug inativo/inexistente, isolamento entre empresas, recálculo server-side, faixas de volume, MOQ, criação de rascunho, produto de outra empresa, produto inativo, rate limit, helpers de slug/whatsapp, ocultar sem estoque).
- Testes das migrações v4 a v10 exigem a versão mínima que cobrem, em vez do `SCHEMA_VERSION` atual (o valor exato fica só em `tests/catalogo-online.test.mjs`).

### Corrigido
- `POST /api/loja/[slug]/pedido` passa a usar o runtime `nodejs`, como as demais rotas: com `edge`, o worker do OpenNext respondia 500 em todo pedido do catálogo.

---

## [1.17.0] — Catálogo de produtos em PDF para o WhatsApp

### Adicionado
- **Exportar catálogo** (`/catalogo/exportar`, botão no Catálogo): categorias (todas ou escolhidas), "Apenas produtos em estoque", preço padrão, preço personalizado de um cliente (mesma engine da tabela do cliente) ou sem preço, capa com logo/WhatsApp, sumário por categoria e layout em grade (2 colunas) ou lista compacta.
- **Prévia instantânea** de produtos, categorias e páginas antes de gerar, calculada com as mesmas medidas do PDF.
- **PDF do catálogo**: fotos 1:1 em moldura branca, nome, unidade/embalagem (caixa e pedido mínimo), SKU discreto e preço em destaque (preço de catálogo riscado na tabela do cliente); rodapé "Página X de Y".
- **Aviso de catálogo grande** (> 80 itens) com "Enviar por categoria" e **link leve** (`/c/[token]`, 30 dias, PDF gerado na hora com os preços atuais).
- **Baixar PDF** e **Enviar no WhatsApp** (Web Share de arquivo no celular; `wa.me` + download no desktop, com o número do cliente quando há tabela de cliente).
- Campo **WhatsApp da empresa** em Configurações (`companies.whatsapp`), usado na capa.

### Alterado
- `SCHEMA_VERSION = 12` (`migrateV12`, idempotente): `companies.whatsapp` e tabela `catalogo_links` (ADR-020). Excluir um login apaga também os links de catálogo das empresas dele.
- Testes de migração passam a comparar com `SCHEMA_VERSION` em vez de um número fixo.
- Versão sincronizada para `1.17.0` em `gumo.manifest.json`, `package.json`, `lib/health.js` e `tests/governance.test.mjs`.
- Testes em `tests/catalog-export.test.mjs`, incluindo layout com 10 e 60 produtos (grade e lista).

---

## [1.16.0] — Cadastro de produto por foto com IA (estúdio #FFFFFF 1:1 e leitura da embalagem)

### Adicionado
- **Padronizar foto com IA** no cadastro e na edição do produto (só dono): foto de estúdio com fundo branco `#FFFFFF`, 1:1 e centralizada, preservando rótulo e proporções. Prévia **Antes vs. Depois** para aprovar a padronizada ou manter a original antes de salvar.
- **Leitura da embalagem** (`POST /api/produtos/ler-embalagem`): sugestões de nome, descrição, marca, unidade e características em campos limpos (sem Markdown). Campo vazio é preenchido; campo já preenchido só muda com "Usar sugestão".
- **Feedback por etapas** ("Removendo fundo…" → "Lendo embalagem…") com skeleton na prévia, e **"Tentar novamente"** em erro transitório (503/429), sem perder o rascunho; "Pular leitura" se só a leitura falhar.
- Campos **Descrição** e **Características** no produto (`products.descricao`, `products.caracteristicas`), com a descrição no card do catálogo.
- **Armazenamento de fotos no R2** (`lib/product-photo-store.js`), ativado pelo binding `PRODUCT_PHOTOS`: chave por conteúdo (SHA-256), cache imutável e D1 só com metadados; sem o binding, segue no D1.

### Alterado
- Cada chamada de IA da foto conta 1 uso na cota mensal da empresa (`ai_monthly_limit`) e respeita `GUMO_IA_ENABLED`; antes, a padronização não contava cota nem tinha retry.
- Foto final otimizada no navegador: JPEG 1024px ≤ 900 KB; `/produtos/[id]/foto` com cache de 1 ano quando a URL é versionada (`?v=`). PDF comercial lê fotos do R2 ou do D1.
- `SCHEMA_VERSION = 11` (`migrateV11`, idempotente, `sqlite_master`): `products.descricao`, `products.caracteristicas`, `product_images.r2_key`, `content_hash`, `size_bytes` (ADR-019).
- Versão sincronizada para `1.16.0` em `gumo.manifest.json`, `package.json`, `lib/health.js` e `tests/governance.test.mjs`.
- Testes em `tests/product-photo-ai.test.mjs` (saneamento, sugestões, retry 503/429, cota da empresa, R2/D1 e isolamento por empresa).

---

## [1.15.0] — Condições de pagamento, recebíveis, estoque baixo e comissão por vendedor

### Adicionado
- **Condição de pagamento em chips** no orçamento/pedido (À vista Pix, 30d, 30/60, 30/60/90, Fiado), com prévia das parcelas (`lib/payment-terms.js`). Escolha em 1 toque (Lei de Hick); padrão À vista Pix.
- **Parcelas automáticas ao confirmar o pedido** (tela, "Converter em Pedido" ou aprovação pelo link público), com soma exata ao total — os centavos que sobram vão na última parcela (`lib/receivables.js`).
- **Financeiro / Recebíveis** (`/financeiro`, só dono): filtros Pendentes, Vencendo hoje, Atrasadas e Pagas, totais por filtro e **"Marcar como pago" em 1 clique**; o mesmo botão aparece nas parcelas do pedido. Selo no menu com o que vence hoje ou está atrasado.
- **Vendedor e comissão** por pedido (`vendedor_nome`, `comissao_pct`; comissão definida pelo dono) e **resumo de comissão por vendedor** no período em `/relatorios`.
- **Estoque baixo:** selo discreto no card do catálogo e lista no painel de relatórios (`stock <= min_stock`).
- **PDF comercial** mostra a condição de pagamento no bloco "Condições" (ex.: "30/60/90 dias · 3x (R$ 33,33 + R$ 33,33 + R$ 33,34)"). O bloco de QR Pix só aparece em À vista Pix (ou sem condição); em 30d, 30/60, 30/60/90 e Fiado fica oculto.

### Alterado
- `SCHEMA_VERSION = 10` (`migrateV10`, idempotente, `sqlite_master`): `orders.payment_terms`, `orders.vendedor_nome`, `orders.comissao_pct` e tabela `pedido_parcelas` (`valor_cents` em centavos). O estoque mínimo segue em `products.min_stock` (ADR-018).
- Cancelar um pedido remove as parcelas em aberto (as pagas ficam). "Duplicar" copia condição, vendedor e comissão. Excluir um login apaga também as parcelas das empresas dele.
- Versão sincronizada para `1.15.0` em `gumo.manifest.json`, `package.json`, `lib/health.js` e `tests/governance.test.mjs`.
- Testes em `tests/receivables.test.mjs` (divisão de centavos, geração idempotente, filtros, isolamento por empresa, cancelamento, comissão e migração v10).

---

## [1.14.0] — PDF comercial, envio no WhatsApp e "Converter em Pedido"

### Adicionado
- **Novo PDF comercial do Gumô Flow (`lib/order-pdf-layout.js`)** para orçamentos e pedidos, com identidade editorial própria: faixa de acento no topo, empresa (logo, nome, CNPJ) à esquerda e selo do documento + número à direita; faixa de metadados (emissão, validade ou situação, itens, total); cartão do cliente (nome/razão social, CNPJ/CPF, IE, contato, endereço e ponto de referência); itens em blocos horizontais com miniatura 68×68 (fundo branco, borda suave, imagem contida — sem foto, iniciais do produto), nome em destaque, SKU/marca/unidade discretos, quantidade, unitário (com o de catálogo riscado), desconto e subtotal; totais com subtotal, descontos, frete, serviços adicionais e total geral destacado; observações e condições; Pix (opcional) e assinaturas Emitente/Cliente; rodapé "Página X de Y" em todas as páginas.
- **Paginação sem cortar blocos** (equivalente a `break-inside: avoid`): item, totais, Pix e assinaturas medem a própria altura e vão inteiros para a próxima página, que repete o cabeçalho de continuação e as colunas.
- **Ações agrupadas no pedido:** "Gerar PDF" e "Enviar no WhatsApp" lado a lado; "Editar" e "Duplicar" em outro grupo. No celular com Web Share de arquivos, o próprio PDF é compartilhado com a mensagem; no desktop, abre `wa.me` com mensagem profissional (resumo, total e validade, link público quando ativo) e baixa o PDF para anexar (`?download=1`).
- **"Converter em Pedido"**: CTA primário único em orçamentos abertos. Orçamento → aprovado com a mesma guarda atômica de status e a conferência de saldo de estoque da separação, na mesma instrução (sem baixar). Validade vencida pede confirmação.
- **Validade, frete, serviços e observações** no orçamento/pedido (`orders.valid_until`, `frete_cents`, `servicos_cents`, `observacoes`): validade visível no formulário (padrão 7 dias); frete, serviços e observações em bloco recolhível. O total do documento passa a ser itens + frete + serviços. Página pública e detalhe do pedido mostram os novos valores.

### Alterado
- `SCHEMA_VERSION = 9` (`migrateV9`, idempotente, `sqlite_master`). Orçamentos antigos sem `valid_until` seguem a regra anterior (7 dias após a criação), calculada na leitura.
- Fotos do PDF carregadas em uma consulta (`IN`), sem N+1. "Duplicar" copia frete, serviços e observações e recebe validade nova.
- Versão sincronizada para `1.14.0` em `gumo.manifest.json`, `package.json`, `lib/health.js` e `tests/governance.test.mjs`. Decisão registrada no ADR-017.
- Testes em `tests/commercial-document.test.mjs`.

---

## [Não lançado] — Telemetria de atividade para o Health Score do Gumô Núcleo

### Adicionado
- **`GET /api/internal/ai-usage`:** campos aditivos `activity_window_days` (7) e `activity[]` com todas as empresas — `company_id`, `company_name`, `onboarded_at`, `last_activity_at`, `last_activity_kind` (`pedido` | `produto`) e `actions_7d`. O contrato antigo (`companies[]`) não muda (`lib/internal-ai-usage.js`, ADR-016).

### Alterado
- `SCHEMA_VERSION = 8` (`migrateV8`): `products.updated_at`, gravado ao criar/editar no catálogo e ao importar, e índices `(company_id, updated_at)` em `orders` e `products`.
- Testes em `tests/activity-telemetry.test.mjs` (inclui o plano de execução usando os índices).

## [Não lançado] — Contato da Receita e telefone comercial pelo Google Maps

### Adicionado
- **`GET /api/cnpj/[cnpj]`:** `lib/cnpj-lookup.js` sincronizado com o Gumô Núcleo — novos campos aditivos `contato_sugerido`, `email_sugerido` e `telefone_sugerido`.
- **`/clientes`:** o telefone da Receita deixa de ser autopreenchido; aparece como sugestão com o aviso "Dados da Receita — confirme se não é o contato do contador." e o botão "Usar este contato".
- **`POST /api/cnpj/[cnpj]/google-places` (autenticado):** botão "Buscar telefone comercial (Google Maps)" via Google Places API (New) Text Search, só sob demanda. Secret `GOOGLE_PLACES_API_KEY`; trava global de 30 consultas/dia em D1 (`google_places_daily_quota`, só dia + contador); resultado nunca gravado (`Cache-Control: no-store`) e exibido com "Fonte: Google Maps" (`lib/google-places.js`, ADR-014).
- Testes em `tests/google-places.test.mjs` e `tests/cnpj.test.mjs`.

---

## [1.13.0] — Atacado por quantidade e embalagem (caixa fechada / pedido mínimo)

### Adicionado
- **Faixas de preço por quantidade (`produto_faixas_preco`):** `company_id`, `produto_id`, `min_qty` (≥ 2) e `unit_price_cents`, com índice único `(company_id, produto_id, min_qty)`. A faixa alcançada pela quantidade da linha entra na engine de preços (`lib/pricing.js`) e **só vence quando é mais vantajosa** que o preço do cliente (regra específica, desconto padrão ou catálogo). Empate mantém a regra do cliente; preço editado no pedido continua acima de tudo.
- **Origem "Atacado"** (`price_source = 'volume'`): badge na linha e no detalhe do pedido, com a economia da linha e, quando superou uma regra do cliente, "vs preço fixo"/"vs desc. cliente". Tooltip mostra a faixa e o preço superado.
- **Embalagem e pedido mínimo (`products.min_qty`, `products.pack_multiple`):** sem bloqueio (Lei de Postel). Fora do múltiplo, a linha mostra "Caixa com 12 un · Ajustar para 24 un"; abaixo do mínimo, "Pedido mínimo: 10 un · Ajustar para 10 un" — ajuste em 1 clique. O produto entra no orçamento já na quantidade válida e os botões −/+ andam de caixa em caixa. O servidor aceita a quantidade digitada.
- **Dica de próximo degrau:** uma única dica por linha (embalagem tem prioridade) — "Leve +2 un para R$ 1,80/un" — respeitando a caixa fechada.
- **Cadastro do produto:** seção colapsável **"Atacado e Embalagem"** com pedido mínimo, múltiplo da embalagem e 3 faixas sugeridas (+ Faixa, até 10), mostrando o % sobre o catálogo. Selos "Atacado a partir de N" e "Caixa c/ N" no card do catálogo.

### Alterado
- `SCHEMA_VERSION = 7` (`migrateV7`, idempotente, `sqlite_master`). Bancos v3–v6 rodam só os passos incrementais. Decisão registrada no ADR-015.
- `loadCompanyProducts` traz as faixas na mesma consulta (sem N+1).
- Exclusão de login apaga as faixas das empresas removidas.
- Versão sincronizada para `1.13.0` em `gumo.manifest.json`, `package.json`, `lib/health.js` e `tests/governance.test.mjs`.
- Testes em `tests/volume-pricing.test.mjs` (faixas, precedência contra a tabela do cliente, múltiplos, pedido mínimo, migração v6→v7 e multi-empresa).

---

## [1.12.0] — Tabela de preço por cliente (B2B) e dados comerciais/fiscais

### Adicionado
- **Preços especiais por cliente (`cliente_produto_precos`):** regra por (empresa, cliente, produto) com `pricing_mode` `fixed` (preço fixo em centavos) ou `discount_pct` (% sobre o catálogo), índice único `(company_id, cliente_id, produto_id)` e `CHECK` de modo/faixa. Nova ficha **`/clientes/[id]`** com a seção **"Preços Especiais"**: busca rápida de produto (nome, código ou SKU), escolha entre "Preço fixo (R$)" e "Desconto (%)", prévia do preço final e remoção com confirmação. Só o dono grava/remove.
- **Precedência estrita no orçamento/pedido (`lib/pricing.js` → `resolveUnitPrice`):** 1º regra do produto para o cliente → 2º `default_discount_pct` do cliente sobre o catálogo → 3º preço do catálogo. O preço é sempre resolvido no servidor (`lib/order-workflow.js`); a tela só mostra a prévia.
- **Edição pontual na linha do pedido:** o dono ajusta preço unitário (R$) ou desconto (%) de um item sem alterar o catálogo nem a regra salva do cliente ("Voltar ao automático" desfaz). Vendedor não edita preço: o servidor ignora qualquer preço enviado sem permissão e, ao editar um pedido, preserva o preço que o dono ajustou.
- **Badge discreto de origem do preço** na linha do pedido e no detalhe interno: "Preço fixo", "Desc. cliente", "Editado no pedido" ou "Catálogo" (tooltip com preço de catálogo e % efetivo). Link público e PDF do cliente não mostram a origem.
- **Cliente:** `default_discount_pct` (só o dono define), `inscricao_estadual` e `ponto_referencia` em bloco expansível "Dados fiscais e comerciais".
- **Produto:** `sku`, `marca` e `ncm` (normalizado como `0000.00.00`) em bloco expansível "Dados comerciais e fiscais"; busca do catálogo também por SKU e marca. A unidade comercial continua em `products.unit` (padrão `un`).
- **Item do pedido:** `price_source`, `list_price_cents` (catálogo no momento) e `discount_pct` efetivo; duplicar pedido preserva esses dados.

### Alterado
- `SCHEMA_VERSION = 6` (`migrateV6`, idempotente, colunas checadas em `sqlite_master`, sem pragma). Bancos v3/v4/v5 rodam só os passos incrementais.
- `updateProduct` passa a filtrar também por `company_id`.
- Exclusão de login (`lib/user-deletion.js`) apaga os preços especiais das empresas removidas.
- Versão sincronizada para `1.12.0` em `gumo.manifest.json`, `package.json`, `lib/health.js` e `tests/governance.test.mjs`.
- Testes em `tests/client-pricing.test.mjs` (precedência, edição pontual com/sem permissão, índice único, migração v5→v6 e isolamento multi-empresa).

---

## [1.11.0] — Provisionamento: várias empresas para o mesmo e-mail de dono

### Alterado
- **`POST /api/internal/provision-tenant` — nova regra de idempotência (`lib/provision-tenant.js`):** o mesmo e-mail pode ser dono de várias empresas, sem perder a proteção contra cliques duplicados.
  - **Com CNPJ:** o CNPJ identifica a empresa. Mesmo CNPJ ativo → devolve a empresa existente (200, sem duplicar e sem reenviar e-mail). CNPJ novo com e-mail já existente → cria a nova empresa (201) com o login existente como dono (`companies.user_id`), sem duplicar o usuário nem tocar em senha/nome/status, aplica o `ai_monthly_limit` na nova empresa e devolve o novo `companyId`. CNPJ e e-mail novos → fluxo de sempre (login + empresa + convite). Se o login já tem uma empresa **sem CNPJ e com o mesmo nome**, ela é adotada (recebe o CNPJ) em vez de duplicada.
  - **Sem CNPJ:** e-mail + nome da empresa normalizado (sem acento, caixa, pontuação e espaços extras). Mesmo nome → mesma empresa; nome diferente → nova empresa no mesmo login.
  - **Clique duplo:** a criação é atômica (`INSERT … SELECT … WHERE NOT EXISTS` pelo CNPJ ou, sem CNPJ, pelo nome no mesmo dono) e o login usa `INSERT OR IGNORE` — duas chamadas simultâneas resultam em uma única empresa e um único usuário.
  - **E-mails:** provisionamento repetido nunca envia e-mail (`inviteSkippedReason: "already_provisioned"`). Login sem senha → convite para criar a senha (se não houver um pendente). Login com senha que ganhou outra empresa → novo e-mail **"Nova empresa liberada"** (`buildCompanyAccessEmailTemplate`), que leva ao login.
  - **Resposta:** `alreadyExisted` passa a se referir à **empresa** (um login existente com empresa nova recebe 201); novos campos `ownerExisted`, `resolution` (`same_cnpj`, `same_name`, `adopted_unnamed_cnpj`, `new_company_existing_owner`, `new_owner_new_company`) e `companyAccessEmailSent`.
- Sem migração no D1 (usa `companies.cnpj`/`user_id` existentes) e sem mudança em `wrangler.jsonc`.
- Versão sincronizada para `1.11.0` em `gumo.manifest.json`, `package.json`, `lib/health.js` e `tests/governance.test.mjs`.
- Testes em `tests/provision-multi-company.test.mjs`; `tests/onda1-flow.test.mjs` atualizado para a nova regra (nome diferente cria outra empresa; repetição não reenvia e-mail).

---

## [1.10.0] — Autopreenchimento de dados empresariais por CNPJ

### Adicionado
- **`GET /api/cnpj/[cnpj]` (autenticado):** consulta sempre pelo backend (nunca direto do navegador, sem CORS nem abuso). Valida os 14 dígitos e os dígitos verificadores antes de qualquer chamada externa (400 em pt-BR se inválido).
  - Cascata de 3 provedores gratuitos com timeout de 4 s cada: BrasilAPI → Minha Receita → CNPJ.ws. Só avança em erro de rede, timeout, 429, 5xx ou resposta ilegível; um 404 real (CNPJ inexistente) encerra com 404; todos falhando → 503 amigável.
  - Cache de 24 h dos CNPJs encontrados (Cache API da Cloudflare + memória do isolate) e `Cache-Control: private, max-age=86400`.
  - Resposta normalizada igual nos 3 provedores: `cnpj`, `razao_social`, `nome_fantasia`, `situacao_cadastral`, `email`, `telefone`, `cep`, `logradouro`, `numero`, `complemento`, `bairro`, `cidade`, `uf`, `cnae_principal`, `source` (`lib/cnpj-lookup.js`, `lib/cnpj-format.js`).
- **Campo de CNPJ com busca (`app/(app)/cnpj-lookup-field.js`):** máscara automática, botão "Buscar CNPJ", busca automática com debounce ao completar 14 dígitos válidos, spinner discreto, selo da situação cadastral (verde `ATIVA`, amarelo `SUSPENSA`/`INAPTA`, vermelho `BAIXADA`/`NULA`). Preenche só os campos vazios; o que já foi digitado só muda pela ação "Atualizar com os dados da Receita". Falha ou indisponibilidade mostra aviso suave e deixa tudo liberado para preenchimento manual.
  - **`/clientes`** (novo e editar): campo CPF/CNPJ com máscara de CPF até 11 dígitos; a busca só dispara com CNPJ de 14 dígitos (nunca para CPF) e preenche nome, telefone e endereço vazios.
  - **`/conta` → Empresa em uso:** novo campo CNPJ (opcional) que sugere o nome da empresa e é gravado em `companies.cnpj` (coluna já existente desde a v1.9.0, sem migração). O mesmo CNPJ não pode ficar em duas empresas ativas (o provisionamento pelo Núcleo localiza a empresa pelo CNPJ).
- Testes em `tests/cnpj.test.mjs` (dígitos verificadores, normalização dos 3 provedores, cascata com mock de `fetch`, cache e mesclagem).

### Alterado
- Versão sincronizada para `1.10.0` em `gumo.manifest.json`, `package.json`, `lib/health.js` e `tests/governance.test.mjs`.

---

## [1.9.0] — Onda 1: estoque à prova de concorrência, link público revogável e provisionamento 1-clique

### Corrigido
- **Estoque duplo:** mudanças de status rodam num único `db.batch` com guarda atômica `UPDATE orders ... WHERE id = ? AND company_id = ? AND status = ?` conferida por `meta.changes` e trava `orders.status_lock`. Duplo clique, duas abas ou duas pessoas aplicam a separação (baixa) e o cancelamento (estorno) **uma única vez**. O estorno devolve exatamente o saldo líquido do pedido em `stock_movements` (`lib/order-workflow.js`).
- **Transições inválidas:** não cancela pedido já `cancelado` ou `entregue`, e só avança uma etapa por vez.
- **Estoque com linhas repetidas:** a conferência da separação soma as linhas do mesmo produto, na mesma transação da baixa.
- **Edição depois da separação:** bloqueada no servidor também na corrida (edição lida em "aprovado" não grava por cima de pedido que foi para separação).

### Adicionado
- **Link público:** botões **"Gerar novo link"** e **"Revogar link"** no pedido. A página `/p/[token]`, o PDF público e a aprovação do cliente respondem 404 com o link revogado, expirado ou com a empresa arquivada (`lib/share-link.js`).
- **Expiração automática do link público:** todo link criado ou trocado vale **30 dias** (`orders.share_expires_at`). O pedido mostra "Válido até dd/mm/aaaa"; expirado, avisa e oferece "Gerar novo link". Link expirado não entra no WhatsApp da lista nem do pedido. Links anteriores à v1.9.0 ganham 30 dias a partir da migração (não caem de uma vez no deploy).
- **Exclusão de login com confirmação digitada** (o e-mail exato). Os registros da Gumô IA das empresas apagadas somem junto; os de empresas compartilhadas ficam anonimizados e seguem na cota da empresa (`lib/user-deletion.js`).
- **Tema pessoal (Claro / Escuro / Automático)** em Conta → Minha aparência, para todos os papéis (inclusive vendedor), com `themeColor` dinâmico. O Automático acompanha o aparelho sem script inline (`app/(app)/theme-sync.js`).
- **`/pedidos`:** paginação de 50 em 50 no D1, filtro/busca/página sincronizados na URL (`?status=&q=&pagina=`) e **Exportar CSV** dos pedidos filtrados (`/pedidos/exportar`, UTF-8 com BOM, `;`, proteção contra fórmula).
- **`POST /api/internal/provision-tenant`** (Gumô Núcleo → Flow), espelho do `worker/provision.js` do Bid: `Authorization: Bearer` comparado em tempo constante com `FLOW_PROVISION_TOKEN` (se definido) ou `NUCLEO_SYNC_TOKEN`. Idempotente por e-mail e por CNPJ, cria empresa + dono sem senha (`password_hash = ''`) e envia o convite pelo Resend (48 h, um só convite pendente). Devolve o `company_id` real em `tenantId`/`companyId` (`lib/provision-tenant.js`).
  - `ai_monthly_limit` opcional (aliases `aiMonthlyLimit`/`messagesLimit`): inteiro > 0, teto 100.000, gravado em `companies.ai_monthly_limit`; ausente mantém a cota atual; inválido → 400. A resposta devolve o `ai_monthly_limit` em vigor (`null` = segue `GUMO_IA_MONTHLY_LIMIT`).
- **Cota da Gumô IA por empresa (`company_id`):** `lib/gumo-ia.js` (`resolveAiQuota`) aplica `companies.ai_monthly_limit` ou, sem cota própria, `GUMO_IA_MONTHLY_LIMIT`, somando todos os logins da empresa. O controle por login (ADR-004) continua, com o mesmo teto. O drawer e o `GET /api/ai/chat` mostram o uso da empresa (`quotaScope`). Telemetria em `/api/internal/ai-usage` agregada por `company_id` com `limit_scope: "company"` e `limit_source` (`company`/`default`).

### Alterado
- **D1 / performance:** itens do pedido carregam os produtos com `WHERE id IN (...)` (sem N+1). A cota de IA usa `user_email = ?` com e-mail em minúsculas e aproveita o índice (`user_email`, `month_key`). Novos índices `idx_ai_usage_logs_company_month`, `idx_movements_order` e `idx_companies_cnpj`.
- **Schema v5** (`migrateV5`, idempotente, sem `PRAGMA`): `orders.status_lock`, `orders.share_expires_at`, `users.theme_mode`, `companies.cnpj`, `companies.ai_monthly_limit`, `ai_usage_logs.company_id` e normalização única do histórico da IA. Sem mudança em `wrangler.jsonc`.
- Versão sincronizada para `1.9.0` em `gumo.manifest.json`, `package.json`, `lib/health.js` e `tests/governance.test.mjs`.
- Testes em `tests/onda1-flow.test.mjs` (estoque duplo, concorrência, revogação de link, exclusão de login, lista/CSV, tema, cota de IA e provisionamento).

---

## [1.8.0] — Onboarding híbrido: boas-vindas, Spotlight e Primeiros passos

### Adicionado
- **Boas-vindas em 1 tela (1º acesso):** abre sozinho só no painel (`/pedidos`) quando não há flag salva para o par usuário + empresa **e** ainda há passos pendentes — contas já populadas não são interrompidas. Portal em `#gf-app-root` (fora da topbar com `backdrop-filter`), foco no botão primário, trap de `Tab`, fechamento por `Esc`, clique fora ou `×`. Botões **"Fazer tour rápido (30s)"** e **"Ir direto ao painel"**. Símbolo 04A com os 4 paths exatos e peça em L `#2563EB`.
- **Spotlight guiado (`app/(app)/flow-onboarding.js`), sem biblioteca externa:** 4 passos reais (Catálogo, Clientes, Novo pedido/orçamento, Gumô IA) apontados por `data-tour` na sidebar, barra inferior, cabeçalho do painel e topbar. Desktop (≥ 1024px): anel `#2563EB`, posição por `getBoundingClientRect()` com collision clamping (`placeSpotlightCard`), `scrollIntoView({ block: "nearest" })` e reposicionamento em `resize`/`scroll`. Abaixo de 1024px: nunca aponta para a sidebar fechada; destaca alvos visíveis (barra inferior, topbar, cabeçalho) e mostra o passo como bottom-sheet acima da barra inferior, ou centralizado sem alvo. "Passo X de 4", Voltar, Próximo, Pular, `Esc` e setas.
- **Checklist vivo "Primeiros passos" (`app/(app)/first-steps.js`)** no topo do painel: nome da empresa (≠ vazio/"Minha empresa"), 1º produto, 1º cliente e 1º orçamento, detectados pelos dados reais do D1 (`lib/onboarding-data.js`, uma consulta `COUNT` por `company_id`, cacheada por requisição). Barra de progresso, contador `X/4`, "Ocultar", banner de conclusão com "Fechar guia", grade 2×2 no desktop e 1 coluna no celular, alvos de toque ≥ 40px e contraste AA em Claro e Escuro.
- **"Rever guia inicial"** no popover do perfil (sidebar e avatar mobile): reabre o boas-vindas/Spotlight e restaura o checklist.
- Lógica pura em `lib/onboarding.js` e testes em `tests/onboarding.test.mjs` (conclusão dos 4 passos, persistência isolada por usuário + empresa, storage indisponível, clamping nos viewports 1366×768 e 1920×1080).

### Alterado
- Persistência só no `localStorage` (`gf:onboarding:v1:<userId>:<companyId>:welcome|checklist`): sem migração D1 e sem mudança em `wrangler.jsonc`. Ver ADR-012.
- Versão sincronizada para `1.8.0` em `gumo.manifest.json`, `package.json`, `lib/health.js` e `tests/governance.test.mjs`.

---

## [1.7.0] — Login com Microsoft (Entra ID / Outlook / Microsoft 365)

### Adicionado
- **`GET /api/auth/microsoft`:** inicia o OAuth 2.0 da Microsoft (`login.microsoftonline.com/common`) com escopos `openid profile email User.Read`, `state` aleatório e `code_verifier` PKCE (`S256`) em cookies `HttpOnly` de 10 minutos, e `redirect_uri` `<origin>/api/auth/microsoft/callback` com a mesma origem dinâmica do Google OAuth.
- **`GET /api/auth/microsoft/callback`:** valida `state` (comparação em tempo constante) e `code_verifier`, troca o `code` com `MICROSOFT_CLIENT_SECRET` e lê o e-mail em `graph.microsoft.com/oidc/userinfo`, com fallback para `graph.microsoft.com/v1.0/me`. Todas as chamadas usam `AbortSignal.timeout(15000)`. Os cookies do fluxo são apagados em qualquer resultado.
- **Zero cadastro aberto:** só entra quem já existe no D1 com `active = 1`; os demais voltam para `/login?erro=microsoft_sem_conta` com a mesma mensagem de conta não convidada do Google. A sessão usa o mesmo `createD1Session` (D1 guarda só `sha256(token)`).
- **Sem `MICROSOFT_CLIENT_ID`/`MICROSOFT_CLIENT_SECRET`:** o app segue no ar e o login mostra "O login com Microsoft ainda está sendo configurado neste ambiente".
- **`/login`:** botões **Google** e **Microsoft** lado a lado em 2 colunas compactas (ícone oficial de 4 quadrados), com nome acessível completo "Continuar com …" e selo "Último usado" no canto. O botão **Entrar** continua inteiro acima da dobra em `390×844`.
- Testes em `tests/microsoft-oauth.test.mjs` (início com PKCE + `state`, `state` inválido, e-mail não convidado, sessão com hash SHA-256, fallback `/me` e falha na troca do `code`).

### Segurança
- **E-mail verificado (risco "nOAuth"):** em contas corporativas a claim `email` pode ser editada pelo admin do tenant. Ela só é aceita para conta pessoal Microsoft (tenant de consumidor), `email_verified` ou `xms_edov`; senão vale o `userPrincipalName` do `/me` (sempre num domínio verificado do tenant) e `mail` só quando está no mesmo domínio do UPN. UPN de convidado (`#EXT#`) é recusado. Ver ADR-011.

### Alterado
- `auth_provider` passa a aceitar `microsoft` (conta sem senha que entrou pela Microsoft); com senha vira `both`. A redefinição de senha trata `microsoft` como SSO (`both`).
- Versão sincronizada para `1.7.0` em `gumo.manifest.json`, `package.json`, `lib/health.js` e `tests/governance.test.mjs`.

---

## [1.6.5] — Endurecimento P1/P2 (D1, autenticação, CSV e link público)

### Corrigido
- **`orders.share_token` em banco zerado:** a coluna e o índice `idx_orders_share` eram criados antes do rebuild de `orders` (`rebuildForCompanySequences`), que recriava a tabela sem eles. Agora são aplicados pela migração `v4` (`migrateV4` em `lib/db.js`), depois do rebuild, tanto em bancos novos quanto em bancos `v3` já existentes. `SCHEMA_VERSION` passa a `4`; bancos `v3` rodam só o passo incremental (sem `PRAGMA`).
- **Número de pedido em criações simultâneas:** `MAX(number)+1` podia gerar o mesmo número em duas requisições e estourar o `UNIQUE (company_id, number)`. Criar e duplicar pedido agora usam `insertOrderWithNumber` (`lib/order-number.js`): o pedido e os itens vão num `db.batch` (transação do D1) e, em conflito de número, o lote é desfeito e repetido com o próximo número (até 5 tentativas, com mensagem em pt-BR no limite).

### Segurança
- **Convite legado desativado:** `/convite/[token]` vira uma tela informativa ("Este link de convite não vale mais"), sem ler o token; as ações `createInvite`, `cancelInvite` e `acceptInvite` da tabela `invites` foram removidas. `/usuarios` passa a usar só o convite unificado por e-mail (Resend). Convites legados pendentes são marcados como usados na migração `v4`.
- **Rate limit do login por `e-mail + IP`:** 5 erros por par e-mail+IP, 30 por e-mail (qualquer IP) e 20 por IP, em janela de 15 minutos. Um atacante não bloqueia mais a conta de outra pessoa errando a senha de outro IP.
- **`sessions.token` com hash SHA-256:** o D1 guarda só `sha256(token)`; o token fica apenas no cookie `HttpOnly`. Na migração `v4` as sessões antigas (token em texto puro) são encerradas uma única vez: **todos precisam entrar de novo uma vez após o deploy**, sem erro (o cookie antigo só leva ao `/login`).
- **`/recuperar` (código de recuperação):** passa a ter rate limit (5 por e-mail+IP, 10 por e-mail, 20 por IP) e só aceita contas com `active = 1`. A troca de senha encerra as sessões abertas.
- **CSV/formula injection:** relatórios (`lib/report-csv.js`) e backup (`lib/backup.js`) usam `lib/csv-safe.js`, que prefixa com `'` as células de texto que começam com `=`, `+`, `-`, `@`, tab ou CR.
- **Link público `/p/[token]`:** `robots: { index: false, follow: false }`, `referrer: no-referrer` e, no `next.config.js`, cabeçalhos `Referrer-Policy: no-referrer` e `X-Robots-Tag: noindex, nofollow` (também em `/p/[token]/pdf`).

### Alterado
- `package.json`: `name` passa de `venda-facil` para `gumoflow`.
- Testes novos em `tests/hardening-p1-p2.test.mjs` com SQLite real (`node:sqlite`) num adaptador no formato do D1.
- Versão sincronizada para `1.6.5` em `gumo.manifest.json`, `package.json`, `lib/health.js` e `tests/governance.test.mjs`.

---

## [1.6.4] — Auditoria visual mobile completa + cabeçalho de subpáginas

### Corrigido
- **`/pedidos/[id]` no celular:** a regra mobile de `.page-head` da v1.6.2 aplicava "título + botão na mesma linha" a todos os cabeçalhos. Com várias ações, o título `Pedido #0001` ficava com largura 0 (sumia) e o selo de status ficava embaixo dos botões `WhatsApp` e `PDF do pedido`. Agora o layout compacto vale só para cabeçalhos marcados com `.gf-page-head-compact` (Pedidos, Catálogo, Clientes, Relatórios, Usuários). Os demais empilham em bloco limpo: voltar → título + selo → metadados → ações em grade (ação principal em largura total, demais em 2 colunas com espaçamento uniforme).
- Subtítulos informativos de `/conta`, `/importar` e `/pedidos/[id]/editar` voltaram a aparecer inteiros no celular (eram cortados em 1 linha pela mesma regra).
- "+ Novo produto" / "+ Novo cliente" não quebram mais em duas linhas no cabeçalho do formulário recolhível.

### Alterado
- Versão sincronizada para `1.6.4` em `gumo.manifest.json`, `package.json`, `lib/health.js` e `tests/governance.test.mjs`.

---

## [1.6.3] — Gumô IA em tela cheia no mobile

### Corrigido
- **Painel da Gumô IA achatado no celular:** o drawer era renderizado dentro da topbar sticky, cujo `backdrop-filter` vira o "containing block" de `position: fixed` — em `390×844` o painel ficava com 58px de altura (a altura da topbar), com a tela de fundo aparecendo e o campo de mensagem flutuando. Agora o painel é renderizado via portal em `#gf-app-root` (mantém as variáveis de tema).

### Alterado
- **Mobile (< 768px):** a Gumô IA abre em tela cheia (`position: fixed; inset: 0; height: 100dvh`), fundo opaco com `z-index` acima da topbar, da barra inferior e do menu lateral; cabeçalho fixo no topo, conversa com `flex: 1; min-height: 0; overflow-y: auto` e formulário preso no rodapé com `env(safe-area-inset-bottom)`. A rolagem da página de fundo fica travada enquanto o painel está aberto. Campo com fonte de 16px (sem zoom do iOS). O drawer lateral do desktop segue igual.
- **Cabeçalho da Gumô IA:** o selo `Gemini Conectado` passa a ser `Conectada` (como no Gumô Bid) e o nome técnico do modelo (`gemini-...`) deixa de ser exibido — o subtítulo mostra `Copiloto de Vendas e Estoque · <empresa>`. O rodapé das respostas mostra `Gumô IA` no lugar do nome do modelo.
- Versão sincronizada para `1.6.3` em `gumo.manifest.json`, `package.json`, `lib/health.js` e `tests/governance.test.mjs`.

---

## [1.6.2] — Polimento mobile-first (paridade visual Gumô Bid)

### Alterado
- **Login mobile (< 768px):** o palco escuro vira um cabeçalho de marca compacto (184px) com o símbolo 04A + `Gumô Flow`, etiqueta `GESTÃO COMERCIAL E IA` e frase de valor em 2 linhas (`Mais clareza. Pedidos e clientes sob controle.`). Espaçamento do formulário recalibrado: em `390×844` o botão **Entrar** termina em `y≈624` (antes `770`, rente à dobra). Campos com fonte de 16px para evitar o zoom automático do iOS. O split 50/50 passa a valer a partir de `768px` (antes `620px`); o desktop segue idêntico. Vale também para `/esqueci-senha`, `/redefinir-senha` e as telas de status, que usam o mesmo palco.
- **Topbar mobile limpa:** apenas `☰` + marca à esquerda e, à direita, o botão quadrado só com o ícone `GumoIaMark` (38×38) + avatar, com 12px de respiro. O botão `Sair` solto e o logo da empresa saíram da topbar; "Sair" agora fica no menu do avatar (`app/(app)/user-menu.js`, com "Conta e senha" e "Sair da conta") e, rotulado, no rodapé do menu lateral.
- **Cabeçalho das páginas (< 768px):** título e botão principal na mesma linha (`+ Novo`, `Importar`, `Exportar CSV`), subtítulo reduzido a 1 linha com reticências.
- **KPIs (< 640px):** faixa horizontal deslizável com snap (cards de 168px de largura mínima e ~88px de altura, valores em `tabular-nums`); os primeiros pedidos aparecem na primeira dobra.
- **Filtros de status (< 768px):** pills individuais com borda própria, rolagem horizontal suave sem scrollbar e fade na borda direita — sem o contêiner fechado que cortava "Separação".
- Padding inferior da área de conteúdo considera a safe area do iPhone, para nenhum item ficar atrás da barra inferior.
- Versão sincronizada para `1.6.2` em `gumo.manifest.json`, `package.json`, `lib/health.js` e `tests/governance.test.mjs`.

### Corrigido
- O botão **Buscar** de Catálogo e Clientes estourava a largura da tela no celular (ficava oculto entre 382px e 462px pelo `overflow-x: clip`).
- O rótulo "Gumô IA" vazava do botão da topbar no celular (a regra de `.gf-ia-wordmark` sobrescrevia o `display: none`).

---

## [1.6.1] — Correções de segurança pré-piloto (P0)

### Segurança
- **F-P0-1 (`lib/db.js` → `lib/seed-admin.js`):** removida a senha padrão hardcoded do seed. Sem `SEED_PASSWORD` (mínimo 8 caracteres) a conta `admin@vendafacil.com` **não é criada**. Os dados demo (clientes, produtos, pedidos e fotos) não entram mais em produção, salvo opt-in explícito `SEED_DEMO_DATA=1`.
- **F-P0-2 (`lib/auth-session-core.js`):** `getRequestOrigin()` não lê mais `Host`/`X-Forwarded-Host`/`X-Forwarded-Proto`. Links de convite e de redefinição de senha usam origem fixa `env.APP_ORIGIN` (apenas `https://` sem caminho) com fallback estrito para `https://flow.gumovibetech.com.br`. O Google OAuth passa a usar `getOAuthRequestOrigin()` (`new URL(request.url).origin`), idêntico ao `redirect_uri` de `/api/auth/google`.
- **F-P0-3 (`lib/auth-email.js`):** convite para e-mail já cadastrado não reativa o usuário, não gera token de redefinição e não devolve `inviteUrl`. Admin de empresa recebe HTTP `409`; somente o dono da plataforma vincula a conta existente à empresa (sem token). `inviteUrl` só é devolvido quando um usuário novo acabou de ser criado.
- Removido o botão "Enviar link de acesso" da lista de logins em `/usuarios` (dependia do fluxo bloqueado); a troca de senha de logins existentes segue por "Esqueci minha senha".

### Adicionado
- **F-P1-1:** `app/not-found.js` (404) e `app/error.js` (erro inesperado com "Tentar novamente" e código para o suporte) em pt-BR no padrão visual do login (`components/flow-status-screen.js`, marca 04A inalterada).
- Tela `/sem-empresa`: `requireCompany()` redireciona para ela em vez de lançar erro e exibir "Application error".
- Suíte `tests/pre-pilot-p0.test.mjs` cobrindo F-P0-1, F-P0-2 (host forjado) e F-P0-3 (convite para e-mail de outra empresa).

### Alterado
- Versão sincronizada para `1.6.1` em `gumo.manifest.json`, `package.json`, `lib/health.js` e `tests/governance.test.mjs`.

---

## [1.6.0] — Autenticação Oficial E-mail/Senha (PBKDF2) + Resend Transacional

### Adicionado
- Criptografia nativa via Web Crypto API em `lib/password.js`: PBKDF2-SHA256 (`100000` iterações, salt 16 bytes, formato `pbkdf2_sha256$100000$<salt_hex>$<hash_hex>` com retrocompatibilidade para hashes legados), comparação constant-time, validação de força de senha (mínimo 8 caracteres, 1 letra e 1 número), gerador de token 32 bytes e `sha256Hex`.
- Migration D1 idempotente (`SCHEMA_VERSION = 3`, zero `PRAGMA `) em `lib/db.js`: colunas `auth_provider`, `password_updated_at` e `active` em `users`, tabela `password_reset_tokens` e tabela `auth_rate_limits`.
- Helper transacional `lib/email-resend.js` usando `fetch("https://api.resend.com/emails")` (sem SDK pesado), remetente padrão `Gumô Flow <suporte@gumovibetech.com.br>`, templates Brand Identity v2.7 (`#09090F` / `#2563EB`) para Convite/Primeiro Acesso (48h) e Recuperação de Senha (1h), e tratamento gracioso quando `RESEND_API_KEY` está ausente.
- Rotas de API de autenticação (`export const dynamic = "force-dynamic"`): `POST /api/auth/login` (rate limit 5 falhas / 15 min → HTTP 429, erro genérico anti-enumeração e cookie `HttpOnly` compartilhado com Google OAuth), `POST /api/auth/forgot-password` (resposta neutra HTTP 200 + token SHA-256 1h), `POST /api/auth/reset-password` (uso único + revogação de sessões) e `POST /api/auth/invite` (protegido para admin/owner + token 48h).
- Telas oficiais `/esqueci-senha` e `/redefinir-senha` e atualização de `/login` no padrão 50/50 Split Login (canvas cinético 04A à esquerda, card limpo à direita, botão Google no topo, divisor, campos E-mail/Senha, rodapé exclusivo por convite sem cadastro público).
- Botões discretos em `/usuarios` para "Convidar / Enviar link de acesso por e-mail" via `POST /api/auth/invite`.
- Suíte de testes automatizados `tests/auth-email-resend.test.mjs`.

### Alterado
- `public/sw.js` atualizado para excluir explicitamente `/api/*`, `/login`, `/esqueci-senha` e `/redefinir-senha`.
- Versão sincronizada para `1.6.0` em `gumo.manifest.json`, `package.json`, `lib/health.js` e `tests/governance.test.mjs`.

---

## [1.5.1] — Bloco 3: Telemetria Interna de Consumo da Gumô IA

### Adicionado
- Endpoint interno `GET /api/internal/ai-usage` (`app/api/internal/ai-usage/route.js` + `lib/internal-ai-usage.js`), protegido por `Authorization: Bearer <NUCLEO_SYNC_TOKEN>`, retornando o agregado mensal de `ai_usage_logs` agrupado por empresa cliente (`company_id`, `company_name`, `month_key`, `messages_used`, `messages_limit`), sem expor conteúdo de conversas.
- Suíte de testes `tests/internal-ai-usage.test.mjs` cobrindo autenticação Bearer (401 em ausência/erro/secret ausente) e agregação mensal por empresa.

### Alterado
- Versão sincronizada para `1.5.1` em `package.json`, `gumo.manifest.json` e `lib/health.js`.

---

## [1.5.0] — Bloco 1: Governança, Sincronização, `/api/health` e Gumô IA

### Adicionado
- Manifesto oficial `gumo.manifest.json` (`schemaVersion: "1.0"`, domínio oficial `https://flow.gumovibetech.com.br`, suporte `suporte@gumovibetech.com.br`).
- Regras permanentes da Gumô Vibe Tech em `AGENTS.md` (preservando os blocos do Next.js).
- Documentação viva baseada no código real: `docs/ARCHITECTURE.md`, `docs/CHANGELOG.md` e `docs/DECISIONS.md`.
- Endpoint público padronizado `GET /api/health` (`app/api/health/route.js` + `lib/health.js`) retornando HTTP `200` com `status`, `product`, `version`, `domain` e `timestamp`.
- Guardrail automatizado `scripts/gumo-guard.mjs` + workflow `.github/workflows/gumo-guard.yml` (rodando em `pull_request` e `push` para `main`), além dos scripts `npm run guard` e `npm test` em `package.json`.
- Suíte de testes de governança (`tests/governance.test.mjs`) validando manifesto, versão, `/api/health` e ausência total de `dangerouslySetInnerHTML`.

### Alterado
- Versão do `package.json` sincronizada para `1.5.0`.
- E-mail visível nos Termos de Uso da tela de login (`app/login/login-client.js`) atualizado para `suporte@gumovibetech.com.br`.
- Renderização de QR Code Pix em `app/p/[token]/page.js` e `app/(app)/conta/pix-form.js` migrada para JSX `<svg>` nativo via `qrMatrixToSvgParts` (`lib/qr.js`), eliminando 100% do uso de `dangerouslySetInnerHTML` no repositório.

### Entregas anteriores consolidadas na v1.5.0
- **PR #9:** Padronização da marca oficial `GumoIaMark` (G modular + peça em L `#7C3AED` + estrela de 4 pontas gradiente `#7C3AED` → `#06B6D4`).
- **PR #8:** Co-piloto contextual **Gumô IA** (Add-on Pro), cota mensal D1 (`ai_usage_logs`), retry automático em 503/429 e renderizador Markdown seguro (`lib/markdown.js`).
- **PR #7:** Otimização de navegação D1/App Router (cache de schema por isolate e índices compostos) e padronização do favicon oficial 04A Azul Flow (`#2563EB`).

---

## [1.4.0] — Ondas 2 a 4 (Pix, IA de Foto, Temas e Mobile)

- **PR #5:** Sidebar mobile convertida em drawer deslizante restaurando 100% da largura de conteúdo no celular.
- **PR #4 (Onda 4):** Sistema de temas personalizáveis (claro/escuro, 6 accents WCAG AA, 6 presets e preview ao vivo).
- **PR #3 (Onda 3):** Padronização de fotos de produtos com IA, custo/margem visível para o dono, taxa de conversão + exportação CSV em relatórios e seletor de tipo de chave Pix DICT.
- **PR #2 (Onda 2):** Pix BR Code EMV + QR Code vetorial nativo, página pública `/p/[token]` com aprovação do cliente, duplicação de pedidos e alerta de orçamento parado.
- **PR #1 (Onda 2):** Padronização de relatórios, integração WhatsApp, avanço rápido de status e refino mobile.

---

## [1.0.0] — Fundação

- Lançamento inicial do SaaS multi-tenant em Next.js + OpenNext Cloudflare + D1 com pedidos, catálogo, clientes, estoque, PDF nativo (`pdf-lib`), Google OAuth, convites e PWA.
