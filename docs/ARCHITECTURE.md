# Arquitetura — Gumô Flow

> **Produto:** Gumô Flow (`gumoflow`) · **Categoria:** SaaS Público  
> **Produção:** `https://flow.gumovibetech.com.br` · **Health:** `https://flow.gumovibetech.com.br/api/health`  
> **Repositório:** `mooyadev/gumoflow` · **Suporte:** `suporte@gumovibetech.com.br`

---

## 1. Visão Geral

O **Gumô Flow** é o SaaS público de vendas, orçamentos, catálogo e controle de estoque da **Gumô Vibe Tech**, equipado com co-piloto contextual **Gumô IA** (Add-on Pro). A aplicação roda integralmente na borda da **Cloudflare Workers** via `@opennextjs/cloudflare` sobre **Next.js 16 (App Router)**, **React 19** e banco relacional **Cloudflare D1** (`gumo-flow-db`).

---

## 2. Stack e Infraestrutura

| Camada | Tecnologia | Localização |
| --- | --- | --- |
| Framework web | Next.js 16 (App Router, Server Components + Server Actions) | `app/` |
| Runtime de borda | Cloudflare Workers via `@opennextjs/cloudflare` | `wrangler.jsonc`, `open-next.config.ts` |
| Banco de dados | Cloudflare D1 (`binding: DB`, `gumo-flow-db`, zero `PRAGMA `) | `lib/db.js` |
| PDF nativo | `pdf-lib` (geração vetorial com fotos de produto e QR Pix) | `lib/order-pdf.js` |
| Pix BR Code & QR | Gerador EMVCo/BCB puro + QR ISO/IEC 18004 puro (zero libs nativas) | `lib/pix.js`, `lib/qr.js` |
| Inteligência Artificial | Gemini Interactions API v1 (`gemini-4-hydrogen`, retry 503/429) + padronização de foto | `lib/gumo-ia.js`, `app/api/ai/chat/route.js`, `app/api/produtos/padronizar-foto/route.js` |
| PWA | Web App Manifest + Service Worker | `app/manifest.js`, `app/pwa.js`, `public/sw.js` |
| Governança & CI | Manifesto + Gumô Guard + GitHub Actions | `gumo.manifest.json`, `scripts/gumo-guard.mjs`, `.github/workflows/gumo-guard.yml` |

---

## 3. Mapa de Rotas

### Área Autenticada (`app/(app)/`)
- `/pedidos` — Lista operacional de orçamentos/pedidos com filtro, busca, avanço rápido de status, duplicação e alerta de orçamento parado (`app/(app)/pedidos/`).
- `/pedidos/novo` e `/pedidos/[id]` — Criação, edição (validade, frete, serviços, observações, **condição de pagamento em chips** — À vista Pix, 30d, 30/60, 30/60/90, Fiado —, vendedor e comissão do dono), parcelas do pedido com "Marcar como pago", histórico, **Converter em Pedido** (orçamento → aprovado com checagem atômica de estoque) e PDF comercial (`/pedidos/[id]/pdf`, `?download=1` para baixar; layout em `lib/order-pdf-layout.js`) com logo, miniaturas 68×68, totais, Pix e assinaturas. "Enviar no WhatsApp" usa Web Share de arquivo no celular e `wa.me` + download no desktop (`share-actions.js`).
- `/catalogo` — Catálogo de produtos com SKU, custo/margem (visível para dono), descrição e características, controle de estoque mínimo (selo discreto **Estoque baixo** quando `stock <= min_stock`) e foto do produto (`/produtos/[id]/foto`, cache imutável com `?v=`). **Foto com IA no cadastro e na edição** (`app/(app)/catalogo/product-photo.js`, só dono): enviar/tirar foto → **Padronizar foto com IA** com etapas "Removendo fundo…" (`POST /api/produtos/padronizar-foto`, estúdio #FFFFFF 1:1 com rótulo preservado) → "Lendo embalagem…" (`POST /api/produtos/ler-embalagem`, sugestões em JSON de nome, descrição, marca, unidade e características) → prévia **Antes vs. Depois** para aprovar a padronizada ou manter a original antes de gravar. Campo vazio é preenchido; campo já preenchido só muda com "Usar sugestão". Erros 503/429 mostram "Tentar novamente" sem perder o rascunho. Cada chamada conta 1 uso na cota mensal da empresa (`ai_monthly_limit`). Núcleo em `lib/product-ai.js` (+ `lib/product-ai-text.js`, puro) e armazenamento em `lib/product-photo-store.js`.
- `/catalogo/catalogo-online` — **Configuração do catálogo online** (só dono): toggle ativar/desativar, campo slug com geração automática e validação, select exibição de preço ("Mostrar preços" / "Sob consulta"), toggle ocultar produtos sem estoque, link de prévia com "Copiar link" e "Abrir prévia". Lógica em `app/(app)/catalogo/catalogo-online/`.
- `/catalogo/exportar` — **Catálogo de produtos em PDF** para o WhatsApp (`app/(app)/catalogo/exportar/`): categorias (todas ou escolhidas), "Apenas em estoque", preço padrão / do cliente (engine de `lib/pricing.js`) / sem preço, capa (logo + WhatsApp + CNPJ), sumário por categoria e layout em grade (2 colunas) ou lista compacta. A prévia conta na hora produtos, categorias e páginas com as mesmas medidas do PDF (`CATALOG_METRICS`). Acima de 80 itens sugere enviar por categoria ou o **link leve**. PDF em `/catalogo/exportar/pdf` (layout puro em `lib/catalog-pdf-layout.js`, dados em `lib/catalog-export.js`, render em `lib/catalog-pdf.js`); "Enviar no WhatsApp" usa Web Share de arquivo no celular (1º toque gera, 2º compartilha) e `wa.me` + download no desktop. O custo nunca entra.
- `/clientes` — Cadastro de clientes com ativação/desativação, dados fiscais em bloco expansível (IE, ponto de referência) e disparo rápido para WhatsApp (`lib/whatsapp.js`).
- `/clientes/[id]` — Ficha do cliente com **Preços Especiais** (preço fixo ou % por produto, `lib/pricing.js`) e desconto padrão sobre o catálogo.
- `/relatorios` — Métricas de faturamento, ticket médio, taxa de conversão, **comissão por vendedor** no período, **estoque baixo** (`stock <= min_stock`) e exportação CSV (`/relatorios/export`).
- `/financeiro` — **Recebíveis** (só dono): parcelas dos pedidos confirmados com filtros Pendentes (em aberto), Vencendo hoje, Atrasadas e Pagas, totais por filtro e **"Marcar como pago" em 1 clique** (`app/(app)/financeiro/`, `lib/receivables.js`). Selo no menu com parcelas vencendo hoje ou atrasadas.
- `/importar` — Importação em lote via CSV com download de modelo (`/importar/modelo`).
- `/conta` — Dados e logo da empresa (`/empresa/logo`), configuração Pix DICT com teste ao vivo (`pix-form.js`), personalização de tema WCAG AA (`theme-form.js`), chave de recuperação (`recovery-form.js`) e backup JSON (`/conta/backup`).
- `/usuarios` — Logins da empresa, papéis (`lib/roles.js`) e convite unificado por e-mail via Resend (`email-invite-controls.js` → `POST /api/auth/invite`). O convite legado por link (tabela `invites`) foi desativado na v1.6.5.
- **Shell mobile (≤ 960px):** topbar com `☰` + marca à esquerda e Gumô IA (ícone) + menu do avatar (`app/(app)/user-menu.js`: conta e sair) à direita; menu lateral em drawer (`mobile-drawer.js`) e barra inferior fixa. Abaixo de 768px o cabeçalho das listas marcadas com `.gf-page-head-compact` fica em 1 linha (as subpáginas, como `/pedidos/[id]`, empilham voltar → título + selo → metadados → ações em grade) e os filtros viram pills roláveis; abaixo de 640px os KPIs viram faixa horizontal com snap (regras ao fim de `app/(app)/app-upgrade.css`).

### Rotas Públicas
- `/login`, `/esqueci-senha`, `/redefinir-senha`, `/recuperar` — Autenticação no padrão **50/50 Split Login** a partir de 768px (canvas cinético 04A à esquerda, card limpo à direita; abaixo disso, cabeçalho de marca compacto de 184px acima do formulário) com Google OAuth 2.0 (`/api/auth/google`, `/api/auth/google/callback`), Microsoft OAuth 2.0 + PKCE S256 para Entra ID / Outlook / Microsoft 365 (`/api/auth/microsoft`, `/api/auth/microsoft/callback`, núcleo em `lib/oauth-microsoft.js`, segredos `MICROSOFT_CLIENT_ID`/`MICROSOFT_CLIENT_SECRET` via `wrangler secret put`; sem eles o botão leva a `/login?erro=microsoft_config`) e E-mail/Senha PBKDF2 (`lib/password.js`, `lib/auth-email.js`, `POST /api/auth/login`, `POST /api/auth/forgot-password`, `POST /api/auth/reset-password`, `POST /api/auth/invite`), disparo transacional via Resend (`lib/email-resend.js`) e sessões `HttpOnly` com suporte a assinatura HMAC-SHA256 (`lib/auth-session-core.js`). Sem cadastro público aberto — acesso exclusivo por convite/tenant. Links de convite e de redefinição usam origem fixa (`env.APP_ORIGIN` → `https://flow.gumovibetech.com.br`), nunca cabeçalhos do cliente; convite para e-mail já cadastrado não gera token. O cookie leva o token da sessão; o D1 guarda só o hash SHA-256 (`hashSessionToken`). Rate limit do login por e-mail+IP (5), por e-mail (30) e por IP (20) em 15 minutos; `/recuperar` (código de recuperação, `handleRecoveryCodeReset`) tem rate limit próprio e exige `active = 1`.
- `/convite/[token]` — Link legado desativado (v1.6.5): tela informativa, sem ler o token, com caminho para `/login` e `/esqueci-senha`.
- `/c/[token]` — **Link leve do catálogo** (`catalogo_links`, 30 dias): o PDF é gerado na hora com os preços atuais; empresa arquivada ou token expirado responde 404. Mesmos headers de `/p` (`no-referrer`, `noindex`).
- `/p/[token]` e `/p/[token]/pdf` — Página pública compartilhável do orçamento/pedido com aprovação online do cliente, download de PDF e pagamento via Pix BR Code (QR vetorial JSX seguro + Copia e Cola). Fora de indexação (`robots` noindex/nofollow, `X-Robots-Tag`) e com `Referrer-Policy: no-referrer` (`next.config.js`).
- `/sem-empresa`, `app/not-found.js` e `app/error.js` — Telas de status em pt-BR (`components/flow-status-screen.js`) para login sem empresa ativa (`requireCompany()`), 404 e erro inesperado.
- `/loja/[slug]` — **Vitrine pública do catálogo online** (sem login, `noindex/nofollow`, `Referrer-Policy: no-referrer`). Carrega empresa pelo slug; slug inexistente ou catálogo inativo devolve 404. Busca por nome/SKU (debounce 300ms), filtro por categoria em chips, grid responsivo (1–3 colunas), foto do produto, badges de estoque baixo e atacado, controle de quantidade com MOQ/múltiplo. Carrinho flutuante (bottom bar mobile / drawer desktop), drawer de itens e modal de checkout com Nome + WhatsApp obrigatórios. Em sucesso exibe número do orçamento e botão "Enviar no WhatsApp" (`wa.me/55{whatsapp}`). Dados serializados no Server Component (`app/loja/[slug]/page.js`) e UI toda no Client Component (`vitrine-page.js`, `carrinho-drawer.js`, `checkout-modal.js`). Ver ADR-021.
- `POST /api/loja/[slug]/pedido` — Endpoint público do carrinho: rate limit 5/60min por slug+IP (`lib/catalog-rate-limit.js`, reutiliza `auth_rate_limits`), recálculo 100% server-side dos preços via `lib/pricing.js` (`lib/catalogo-online.js` → `createCatalogoDraft`), `origin = 'catalogo_online'` em `orders.origin`. Retorna `{ ok, orderNumber, companyWhatsapp }`. Headers `Cache-Control: no-store`.
- `GET /api/health` — Endpoint público de saúde e versão (`lib/health.js`, `app/api/health/route.js`), retornando HTTP `200` JSON sem dados sensíveis.
- `GET /api/cnpj/[cnpj]` e `POST /api/cnpj/[cnpj]/google-places` — Consulta de CNPJ autenticada (BrasilAPI → Minha Receita → CNPJ.ws, cache 24 h; `lib/cnpj-lookup.js`) com `contato_sugerido`, `email_sugerido` e `telefone_sugerido` (o telefone da Receita só entra no cliente pelo botão "Usar este contato", com aviso de que pode ser do contador). Complemento opcional via Google Places API (New) Text Search (`lib/google-places.js`), só sob demanda: secret `GOOGLE_PLACES_API_KEY`, trava global de 30 consultas/dia em D1 (`google_places_daily_quota`, só dia + contador), resultado nunca gravado (`Cache-Control: no-store`) e atribuição "Fonte: Google Maps".

### Rotas Internas (Integração Gumô Núcleo)
- `GET /api/internal/ai-usage` — Endpoint protegido por `Authorization: Bearer <NUCLEO_SYNC_TOKEN>` (`lib/internal-ai-usage.js`, `app/api/internal/ai-usage/route.js`), retornando o agregado mensal de `ai_usage_logs` agrupado por empresa cliente (`company_id`, `company_name`, `month_key`, `messages_used`, `messages_limit`), sem expor conteúdo de conversas. **Aditivo (v8):** `activity_window_days` e `activity[]` com TODAS as empresas (`company_id`, `company_name`, `onboarded_at`, `last_activity_at`, `last_activity_kind` `pedido`|`produto`, `actions_7d`) para o Health Score dos pilotos no Gumô Núcleo — só agregados, via índices `(company_id, updated_at)` de `orders` e `products`.

---

## 4. Modelo de Dados (Cloudflare D1 — `lib/db.js`)

O schema é versionado em `app_meta` (`schema_version = 13`) e inspecionado via `sqlite_master` (**zero uso de `PRAGMA `**), com cache por isolate do Worker (`schemaReady` / `schemaPromise`):

- **Catálogo compartilhável:** `catalogo_links` (token de 32 hex, `company_id`, opções em JSON, `expires_at`) e `companies.whatsapp` (só dígitos, capa do catálogo).
- **Acesso & Multi-tenant:** `users` (com `password_hash`, `auth_provider`, `password_updated_at`, `active`), `password_reset_tokens` (apenas `token_hash` SHA-256, validade 1h/48h e uso único `used_at`), `sessions` (`token` = hash SHA-256 do token do cookie), `auth_rate_limits` (chaves por e-mail+IP, e-mail e IP, janela de 15 min; reaproveitado pelo rate limit do catálogo online com chave prefixada `cat:`), `companies` (com `catalogo_ativo`, `catalogo_slug`, `catalogo_exibir_preco`, `catalogo_ocultar_sem_estoque`; índice único parcial `idx_companies_catalogo_slug WHERE catalogo_slug IS NOT NULL`), `company_users`, `invites`, `app_meta`.
- **Operação comercial:** `clients` (com `default_discount_pct`, `inscricao_estadual`, `ponto_referencia`), `products` (com `sku`, `marca`, `ncm`, `min_qty`, `pack_multiple`, `descricao`, `caracteristicas`; unidade em `unit`), `product_images` (com `r2_key`, `content_hash`, `size_bytes`; bytes no R2 quando o binding `PRODUCT_PHOTOS` existe, senão BLOB no D1), `orders` (com `valid_until`, `frete_cents`, `servicos_cents`, `observacoes`, `payment_terms`, `vendedor_nome`, `comissao_pct`, `origin`; `total_cents` = itens + frete + serviços), `pedido_parcelas` (recebíveis: `numero_parcela`, `valor_cents`, `vencimento`, `status` `pendente`|`pago`|`atrasado`, `paid_at`; único por `pedido_id, numero_parcela`), `order_items` (com `price_source`, `list_price_cents`, `discount_pct`), `stock_movements`, `cliente_produto_precos` (preço especial por cliente+produto, único por `company_id, cliente_id, produto_id`), `produto_faixas_preco` (preço de atacado por quantidade, único por `company_id, produto_id, min_qty`).
- **Catálogo online (v1.18.0):** `catalogo_pedidos` (ligação 1-para-1 entre o rascunho de orçamento e os dados do comprador anônimo: `nome`, `whatsapp`, `empresa_cnpj`, `observacoes`; índice único em `order_id`). `orders.origin = 'catalogo_online'` identifica pedidos originados pela vitrine. Ver ADR-021.
- **Preço do item (`lib/pricing.js`):** edição pontual do dono → regra do produto para o cliente (fixo/desconto) → desconto padrão do cliente → catálogo; a faixa de atacado da quantidade vence quando é mais barata. Múltiplo de embalagem e pedido mínimo geram sugestão de ajuste na linha, sem bloquear. Resolvido no servidor em `lib/order-workflow.js`; a tela só faz a prévia.
- **Gumô IA (Add-on Pro):** `ai_usage_logs` (controle de cota mensal por `user_email` e `month_key` no fuso `America/Sao_Paulo`).

Todas as operações de catálogo, clientes, pedidos e snapshot da IA aplicam isolamento estrito por `company_id`.

- **Ordem das migrações:** colunas novas de `orders`/`products` entram depois de `rebuildForCompanySequences`, que recria essas tabelas. `orders.share_token` e `idx_orders_share` são aplicados por `migrateV4`; bancos na `v3` rodam só esse passo.
- **Numeração de pedidos:** `lib/order-number.js` (`insertOrderWithNumber`) lê `MAX(number)+1` por empresa e grava pedido + itens num `db.batch` (transação do D1); em conflito `UNIQUE (company_id, number)` repete com o próximo número (até 5 vezes).
- **Parcelas (`lib/payment-terms.js`, `lib/receivables.js`):** geradas ao confirmar o pedido (orçamento → aprovado pela tela, por "Converter em Pedido" ou pela aprovação no link público), com vencimentos contados da confirmação e soma exata ao total (centavos que sobram na última parcela). `INSERT OR IGNORE` + índice único tornam a geração idempotente. Editar um pedido aprovado refaz as parcelas se nenhuma foi paga; cancelar remove as em aberto e mantém as pagas. Pendente vencida é gravada como `atrasado` ao abrir o Financeiro.
- **Fotos de produto (`lib/product-photo-store.js`):** o navegador reduz para 1024px e gera JPEG ≤ 900 KB (a padronizada é centralizada em 1:1 com fundo #FFFFFF). Com o binding R2 `PRODUCT_PHOTOS`, o objeto vai para `empresas/{empresa}/produtos/{produto}/{sha256}.{ext}` com `Cache-Control: private, max-age=31536000, immutable` e o D1 guarda só metadados; a foto antiga é apagada do bucket na troca. Sem o binding, continua o BLOB no D1. Leitura (tela, PDF, IA) entende os dois formatos e sempre filtra por `company_id`. JPG/PNG apenas: o PDF (pdf-lib) não embute WebP.
- **Exportações CSV:** `lib/csv-safe.js` é o único montador de células CSV (relatórios e backup) e neutraliza fórmulas (`=`, `+`, `-`, `@`, tab, CR) com `'`.

---

## 5. Identidade Visual, Temas e Gumô IA

- **Símbolo oficial 04A:** 4 paths exatos em `app/(app)/brand-logo.js`, `app/icon.svg`, `public/favicon.svg`, `public/brand/` e na tela de login (`app/login/login-client.js`), com acento padrão `#2563EB` (**Azul Flow**).
- **Sistema de temas (`lib/themes.js`):** modos claro/escuro, 6 accents curados com contraste WCAG AA (>= 4.5:1) e 6 presets aplicados sem flash no layout.
- **Onboarding híbrido (`app/(app)/flow-onboarding.js`, `app/(app)/first-steps.js`, `lib/onboarding.js`, `lib/onboarding-data.js`):** boas-vindas de 1 tela no 1º acesso (portal em `#gf-app-root`), Spotlight opcional de 4 passos sobre alvos `data-tour` (popover com collision clamping ≥ 1024px; bottom-sheet acima da barra inferior abaixo disso) e checklist "Primeiros passos" no topo de `/pedidos`, concluído pelos dados reais do D1. Estado salvo só no `localStorage`, por usuário + empresa; "Rever guia inicial" no menu do perfil reabre tudo.
- **Gumô IA (`components/gumo-ia-drawer.js`, `lib/gumo-ia.js`, `lib/markdown.js`):**
  - Painel renderizado via portal em `#gf-app-root` (fora da topbar com `backdrop-filter`): drawer lateral de 470px no desktop e tela cheia (`100dvh`, cabeçalho fixo, conversa rolável, envio preso no rodapé) abaixo de 768px. O cabeçalho mostra o status `Conectada` e o contexto `Copiloto de Vendas e Estoque · <empresa>`, sem o nome técnico do modelo.
  - Marca oficial `GumoIaMark` (G modular + peça em L `#7C3AED` + estrela 4 pontas gradiente `#7C3AED` → `#06B6D4`).
  - Renderizador Markdown declarativo em React (`parseMarkdownBlocks`), com bloqueio de links inseguros e zero `dangerouslySetInnerHTML`.
  - Snapshot real em D1 isolado por `company_id`, retry automático em HTTP `503`/`429`, flag `GUMO_IA_ENABLED` e limite mensal configurável (`GUMO_IA_MONTHLY_LIMIT`, padrão 200).
