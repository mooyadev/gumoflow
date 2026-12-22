<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

# AGENTS.md — Regras Permanentes da Gumô Vibe Tech (`mooyadev/gumoflow`)

Este documento define as diretrizes permanentes e inegociáveis para qualquer pessoa ou agente de IA que atue no repositório **`mooyadev/gumoflow`** (**Gumô Flow** — SaaS público de orçamentos, pedidos, catálogo e estoque com **Gumô IA integrada**).

---

## 1. Arquitetura Híbrida Gumô Vibe Tech

- A Gumô Vibe Tech opera em **arquitetura híbrida**:
  - **Borda / Nuvem (Cloudflare Workers + OpenNext + D1):** entrega global com latência mínima, sem servidores tradicionais.
  - **Local-First / PWA:** experiência instalável (`app/manifest.js`, `public/sw.js`) pronta para uso em balcão e celular.
- Neste repositório (`gumoflow`):
  - **Stack:** Next.js 16 (App Router), React 19, JavaScript puro (`.js`), `@opennextjs/cloudflare` e banco relacional **Cloudflare D1** (`gumo-flow-db`, binding `DB`).
  - **Isolamento multi-tenant:** todas as queries operacionais (`clients`, `products`, `orders`, `order_items`, `stock_movements`) DEVEM filtrar rigorosamente por `company_id`.
  - **Health público:** `GET /api/health` responde HTTP `200` em JSON público sem dados sensíveis, sincronizado com `gumo.manifest.json` e `package.json`.

---

## 2. Identidade Visual — Paleta Oficial v2.7

Preserve rigorosamente os tokens oficiais da paleta **v2.7** e o sistema de temas personalizáveis WCAG AA (`lib/themes.js`):

| Token / Cor | Hex | Uso |
| --- | --- | --- |
| `--noite` | `#09090F` | Fundo principal escuro / tinta principal sobre claro |
| `--noite-card` | `#12131F` | Superfície de cards e modais no tema escuro |
| `--claro` | `#F7F8FC` | Fundo principal claro do aplicativo |
| `--claro-card` | `#FFFFFF` | Cards sobre fundo claro |
| `--azul-flow` | `#2563EB` (`#93C5FD` light) | **Acento oficial do Gumô Flow** |
| `--violeta` | `#7C3AED` (`#C4B5FD` light) | **Gumô Vibe Tech** / peça em L do `GumoIaMark` |
| `--ciano` | `#06B6D4` (`#67E8F9` light) | **Gumô IA** / gradiente da estrela 4 pontas |
| `--esmeralda` | `#10B981` | **Gumô Bid** / estados de sucesso e aprovação |
| `--ambar` | `#D97706` | **Gumô Radar** / alertas e estoque baixo |
| `--fucsia` | `#DB2777` | Token reservado da paleta v2.7 |

- **Tipografia oficial:** `Plus Jakarta Sans` (display/UI) e `JetBrains Mono` (códigos, preços, métricas tabulares e chaves Pix).
- **Sem emojis na interface:** Proibido usar emojis Unicode na interface do produto (botões, badges, títulos, labels e estados vazios); usar sempre ícones SVG monocromáticos do design system (`components/icons.js`).

---

## 3. Símbolo Oficial 04A — 4 Paths Exatos (Intocáveis)

O símbolo modular **04A** (`viewBox="0 0 100 100"`) possui **exatamente 4 `<path>`**. Nunca simplifique, arredonde, substitua ou altere sua geometria em `app/(app)/brand-logo.js`, `app/icon.svg`, `public/favicon.svg`, `public/brand/*` ou na tela de login:

1. **Quadrante superior esquerdo:**
   ```text
   M 0 45.50 A 45.50 45.50 0 0 1 45.50 0 L 45.50 18.50 A 27.00 27.00 0 0 0 18.50 45.50 Z
   ```
2. **Quadrante superior direito:**
   ```text
   M 100 0 A 45.50 45.50 0 0 1 54.50 45.50 L 54.50 27.00 A 27.00 27.00 0 0 0 81.50 0 Z
   ```
3. **Quadrante inferior esquerdo:**
   ```text
   M 0 54.50 A 45.50 45.50 0 0 1 45.50 100 L 27.00 100 A 27.00 27.00 0 0 0 0 73.00 Z
   ```
4. **Peça "L" inferior direita (acento dinâmico do produto, padrão `#2563EB` no Gumô Flow):**
   ```text
   M 81.50 54.50 L 100 54.50 L 100 100 L 54.50 100 L 54.50 81.50 L 81.50 81.50 Z
   ```

---

## 4. `GumoIaMark`, Markdown Seguro e Retry 503/429

- **`GumoIaMark` (`components/gumo-ia-drawer.js`):** preserve integralmente os 3 paths oficiais da marca **Gumô IA** (`viewBox="0 0 36 36"`):
  - Arco modular do G (`currentColor`): `M27.6 10.4A12.5 12.5 0 1 0 22.8 29.5`
  - Peça modular em L (`#7C3AED`): `M20 18.2H29.5V25.2C29.5 27.6 27.6 29.5 25.2 29.5H23.8`
  - Estrela diamante de 4 pontas (gradiente `#7C3AED` → `#06B6D4`): `M17.5 11.8L18.85 16.15L23.2 17.5L18.85 18.85L17.5 23.2L16.15 18.85L11.8 17.5L16.15 16.15L17.5 11.8Z`
- **Markdown seguro na IA:** respostas da Gumô IA devem ser renderizadas exclusivamente via parser declarativo (`lib/markdown.js` → elementos React), bloqueando protocolos inseguros (`javascript:`, `data:`) e com **ZERO `dangerouslySetInnerHTML`**.
- **Retry automático 503/429:** chamadas à Gemini Interactions API v1 (`lib/gumo-ia.js`) devem preservar o retry automático para erros transitórios HTTP `503` e `429`, a flag `GUMO_IA_ENABLED` e o controle de cota mensal por usuário em `ai_usage_logs` no D1.

---

## 5. Domínios e E-mails Oficiais

- **Domínios oficiais:** utilize exclusivamente `*.gumovibetech.com.br` — produção oficial do Gumô Flow: `https://flow.gumovibetech.com.br` e health: `https://flow.gumovibetech.com.br/api/health`.
- **Bloqueio de `.workers.dev`:** é **proibido** manter URLs hardcoded `*.workers.dev` no código de produção ou configuração. Qualquer exceção estritamente necessária (ex.: fallback legado de transição) precisa estar comentada com `legacy-fallback`.
- **E-mail oficial de suporte:** utilize `suporte@gumovibetech.com.br` em interfaces públicas, termos e metadados. Não exponha contas pessoais `@gmail.com` no aplicativo.
- **Fallback de autenticação:** nunca quebre o fluxo dinâmico de Google OAuth (`origin` da requisição) nem a conta seed/owner já existente no banco D1.

---

## 6. Banco de Dados Cloudflare D1 e Segurança

- **ZERO `PRAGMA `:** é **estritamente proibido** usar `PRAGMA ` (ou `pragma_table_info`) em SQL, migrations ou JS/TS — Cloudflare D1 rejeita comandos `PRAGMA`. Use `app_meta` e `sqlite_master`.
- **ZERO `dangerouslySetInnerHTML`:** proibido em todo o repositório. Renderize SVGs (como QR Code Pix) e Markdown com elementos JSX nativos e seguros.
- **Comunicação em pt-BR:** toda interface, feedback e documentação deve estar em Português do Brasil claro e objetivo.

---

## 7. Proteção de `wrangler.jsonc`

- **NUNCA** altere, renomeie ou remova bindings (`DB`, `ASSETS`), `name` (`gumo-flow`), `vars` ou `keep_vars` (quando presente) em `wrangler.jsonc`.
- Qualquer alteração de infraestrutura exige revisão humana explícita no Pull Request.

---

## 8. Governança de Git, Versões e CI

- **Fluxo obrigatório:** crie sempre uma branch descritiva a partir de `main` e abra **1 Pull Request** direcionado a `main`.
- **ZERO auto-merge:** **NUNCA** faça auto-merge, push direto ou `force-push` em `main`.
- **Sincronização de versão:** `gumo.manifest.json` (`version`), `package.json` (`version`) e `GET /api/health` (`version`) devem estar sempre idênticos.
- **Documentação viva:** mantenha `docs/ARCHITECTURE.md`, `docs/CHANGELOG.md` e `docs/DECISIONS.md` atualizados com o código real.
- **CI Guard obrigatório:** toda mudança deve passar em `npm run guard`, `npm test` e no workflow `.github/workflows/gumo-guard.yml`.
