# Changelog — Gumô Flow

Todas as mudanças relevantes do **Gumô Flow** (`mooyadev/gumoflow`) são registradas neste arquivo seguindo Versionamento Semântico.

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
