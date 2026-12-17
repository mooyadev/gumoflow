# Gumô Flow — documento de contexto

Versão do documento: 1.0 · Data: 10/12/2026
Uso: material para alimentar uma IA central. Descreve o produto, a estrutura e o código.

---

## 1. O que é o Gumô Flow

**Gumô Flow** é um web app de vendas e estoque para pequenos e médios negócios de qualquer ramo.
Ele resolve um problema simples: o vendedor precisa montar um orçamento na frente do cliente,
enviar em PDF e controlar o que saiu do estoque — sem planilha e sem sistema pesado.

O produto é **multi-nicho** (lanternas, parafusos, construção, ferramentas, elétrica e outros).
Não existe cadastro fixo de segmento: o catálogo é livre, com categoria, código, unidade,
preço e estoque mínimo.

Nome do produto: **Gumô Flow**. "Gumô" é a marca-mãe. "Flow" é o produto.
O nome aparece sempre junto: símbolo + "Gumô" em negrito + "Flow" logo abaixo.

### Frase de posicionamento
> Orçamento, catálogo e estoque no mesmo lugar. Rápido de usar, no computador e no celular.

### Principais usuários
- Dono ou gerente da loja: cadastra produto, cliente, acompanha pedidos e estoque.
- Vendedor no balcão: monta orçamento, salva, gera PDF e avança o pedido.
- Equipe de separação: marca o pedido como "Separação" e o estoque baixa.

### O que o app faz
1. Login por e-mail e senha. Sessão em cookie por 30 dias.
2. Lista de pedidos com filtro por status e contagem por etapa.
3. Novo orçamento: busca de produto por nome, código ou categoria, carrinho com quantidade,
   total em tempo real e cadastro rápido de cliente sem sair da tela.
4. PDF do orçamento e PDF do pedido, gerados no servidor.
5. Catálogo: criar, editar e desativar produto, ajustar estoque com motivo e alerta de estoque mínimo.
6. Foto do produto: enviar, trocar e remover. A foto aparece no catálogo, na busca do orçamento,
   no detalhe do pedido e nos PDFs.
7. Clientes: criar, editar, desativar/reativar e buscar, com contagem de pedidos por cliente.
   Cliente desativado não aparece em orçamento novo, mas continua no histórico e nos pedidos antigos.
8. Etapas do pedido com baixa e estorno de estoque automáticos.
9. Conta: troca de senha e encerramento das outras sessões.
10. Empresa do cliente: nome e logo, enviados em Conta → Sua empresa. A logo aparece no rodapé do
    menu, sem competir com a marca Gumô Flow. Nos PDFs sai só a logo da empresa; o rodapé diz
    "Arquivo gerado pelo Gumô Flow".

11. Clientes do Gumô Flow: o dono do produto cria um convite em **Usuários**, manda o link e o
    cliente define a senha e a empresa dele. Só o dono vê essa tela. O link vale 30 dias e
    serve uma vez. No convite, o dono escolhe criar uma empresa nova ou colocar a pessoa numa
    empresa que já existe, para uma loja com mais de um vendedor.

12. Backup: em Conta → Backup dos dados, um botão baixa uma planilha CSV da empresa em uso,
    com clientes, catálogo, pedidos e itens dos pedidos. Serve para guardar uma cópia ou abrir
    no Excel e no Google Planilhas.

13. Editar e duplicar: o pedido muda até a aprovação, com outro cliente ou outras quantidades.
    Depois da separação o estoque já saiu, então só resta **Duplicar**, que cria um orçamento
    novo com os mesmos itens.

14. Enviar no WhatsApp: em Pedido, o botão **Criar link para WhatsApp** gera um endereço público
    do PDF. Quem recebe abre o arquivo sem login. O link leva um código longo e aleatório.

15. Importar planilha: clientes e catálogo entram por CSV, com modelo para baixar. Linha com nome
    ou código que já existe é pulada. Até 500 linhas por vez.

16. Papéis: o dono da empresa manda em preço, catálogo, empresa, backup e relatórios. Quem foi
    convidado para a empresa entra como **vendedor**: monta orçamento, muda etapa, cadastra
    cliente e vê o catálogo, mas não muda preço nem estoque.

17. Relatórios: total vendido, número de pedidos, ticket médio, produtos mais vendidos e os
    maiores clientes, por período de 30 dias, 90 dias, 12 meses ou tudo. Só pedido aprovado em
    diante conta como venda.

18. Arquivar empresa: sai do menu e dos pedidos novos sem apagar nada. Volta com **Restaurar**.
    Pelo menos uma empresa ativa fica sempre.

### O que o app não faz (por escolha de escopo)
- Não apaga cliente, produto ou pedido. Cliente e produto podem ser desativados; os dados antigos ficam.
- O pedido só muda até a aprovação. Depois da separação, o estoque já saiu e a saída é duplicar.
- Tem dois papéis: dono da empresa e vendedor. Só o dono do Gumô Flow vê a tela Usuários.
- Não tem emissão fiscal, boleto, pagamento ou integração com ERP.
- Não tem aplicativo nativo. O app é instalável como PWA pelo navegador.

---

## 2. Identidade da marca

- Marca-mãe: **Gumô**. Cor oficial da marca-mãe: violeta.
- Produto: **Gumô Flow**. Cor do produto: **azul royal `#2563EB`**.
  Motivo: violeta é da marca-mãe; esmeralda, ciano e âmbar já são usados por outros produtos.
- Símbolo: peça oficial 04A. Quatro formas em L ao redor de um centro vazio.
  No arquivo do Flow, três peças são pretas (`#09090F`) e a peça inferior direita é azul (`#2563EB`).
- Bloco da marca:
  - símbolo à esquerda;
  - "Gumô" em Bold;
  - "Flow" em Regular, azul, logo abaixo;
  - "Flow" tem 76% do tamanho do "Gumô".
- Tipografia: Plus Jakarta Sans (texto) e JetBrains Mono (números e códigos).
- Guia completo: `gumo_brand_design_system_3.md` v2.6, pasta "BRAND KIT GUMO" no Google Drive.

Arquivos de marca no projeto:
- `public/brand/gumo-simbolo-flow.svg` — símbolo do Flow, com a peça azul.
- `public/brand/gumo-simbolo.svg` — símbolo oficial violeta, sem alteração.
- `public/brand/favicon.svg`.

---

## 3. Stack e arquitetura

| Camada | Escolha |
| --- | --- |
| Framework | Next.js 16.4.6 (App Router, Server Components, Server Actions) |
| UI | React 19, CSS puro em um arquivo (`app/globals.css`), sem biblioteca de componentes |
| Banco | Cloudflare D1 (SQLite gerenciado), acessado por SQL direto |
| PDF | `pdf-lib` no servidor (rota de API) |
| Senha | PBKDF2-SHA256, 100.000 voltas, WebCrypto |
| Hospedagem | Cloudflare Workers com OpenNext (`@opennextjs/cloudflare` 1.20.12) |
| Fontes | `next/font/google` (Plus Jakarta Sans, JetBrains Mono) |

Decisões que importam:
- **Sem ORM.** O projeto usa SQL direto com helpers `all`, `get`, `run` e `db.batch`.
- **Sem estado global no cliente.** Só o formulário de novo orçamento tem estado local.
- **Tudo no servidor.** Páginas são Server Components; as mutações são Server Actions.
- **Um só código para celular e computador.** O layout muda por CSS (media query em 900px):
  barra lateral no computador, barra superior e barra de abas inferior no celular.
- **Dados em centavos.** Preço e total são inteiros (`price_cents`, `total_cents`). Formatação só na saída.

### Por que Cloudflare
O app foi feito para rodar com banco persistente num endereço público e barato.
D1 guarda os dados; Workers servem as páginas; R2 guarda o cache do Next.
Limites que moldaram o código:
- D1 não aceita `exec` com muitos comandos numa linha só; o schema é montado com **um comando por linha**.
- Cloudflare recusa PBKDF2 com mais de 100.000 voltas.
- Next 16.5 quebra no adapter OpenNext 1.20.12 (`ReferenceError: e is not defined`). Por isso a versão é 16.4.6.

### Endereços
- Produção: https://gumo-flow-d2ed8m.freebuff.site
- Prévia: https://gumo-flow-d2ed8m-preview.freebuff.site

---

## 4. Estrutura de arquivos

```
.
├── app/
│   ├── layout.js                  Layout raiz: fontes, metadados, ícones, PWA
│   ├── manifest.js                Manifesto do app (nome, ícones, cor, standalone)
│   ├── pwa.js                     Registra o service worker no navegador
│   ├── globals.css                Todo o estilo, tokens e responsividade
│   ├── page.js                    Redireciona "/" para "/pedidos"
│   ├── login/
│   │   ├── page.js                Tela de login com o bloco da marca
│   │   └── actions.js             login() e logout()
│   └── (app)/                     Área autenticada (layout com menu)
│       ├── layout.js              Sidebar, topbar, tabbar, usuário, sair
│       ├── nav.js                 Links de navegação com ícone e estado ativo
│       ├── pedidos/
│       │   ├── page.js            Lista de pedidos e filtro por status
│       │   ├── actions.js         createOrder, createClientQuick, changeStatus
│       │   ├── novo/
│       │   │   ├── page.js        Carrega clientes e produtos
│       │   │   └── new-order-form.js  Formulário com busca, carrinho e total
│       │   └── [id]/
│       │       ├── page.js        Detalhe do pedido, itens, cliente, movimentos
│       │       └── pdf/route.js   Gera o PDF (orçamento ou pedido)
│       ├── catalogo/
│       │   ├── page.js            Grade de produtos, criar, editar, ajustar
│       │   ├── product-photo.js   Envio e remoção da foto (reduz no navegador)
│       │   └── actions.js         createProduct, updateProduct, adjustStock, saveProductPhoto
│       ├── clientes/
│       │   ├── page.js            Grade de clientes, criar, editar, buscar
│       │   └── actions.js         createClient, updateClient
│       ├── conta/
│       │   ├── page.js            Empresas, senha, código de recuperação e backup
│       │   ├── company-form.js    Nome e envio da logo (reduz no navegador)
│       │   ├── backup/route.js    Baixa a planilha CSV da empresa em uso
│       │   └── actions.js         changePassword, saveCompany, logo, archiveCompany
│       ├── relatorios/page.js     Vendas por período (só o dono da empresa)
│       ├── importar/
│       │   ├── page.js            Importa clientes ou catálogo
│       │   ├── import-form.js     Escolhe o arquivo, lê e envia
│       │   ├── actions.js         importClients, importProducts
│       │   └── modelo/route.js    Baixa o modelo CSV vazio
│       └── p/[token]/pdf/route.js PDF público do pedido (link do WhatsApp)
│       ├── empresa/logo/
│       │   └── route.js           Serve a logo da empresa, guardada no D1
│       └── produtos/[id]/foto/
│           └── route.js           Serve a foto enviada, guardada no D1
├── lib/
│   ├── db.js                      Conexão D1, schema, seed e helpers
│   ├── auth.js                    getUser, requireUser, nome do cookie
│   ├── password.js                hashPassword, verifyPassword (PBKDF2)
│   ├── stock.js                   Comandos de estoque + movimento
│   ├── status.js                  Status do pedido, rótulos e próxima etapa
│   ├── format.js                  Moeda, data e número do pedido
│   ├── photo.js                   Endereço da foto do produto
│   ├── company.js                 Empresas do login, empresa ativa, cookie "empresa"
│   ├── roles.js                   Papel na empresa: dono ou vendedor
│   ├── csv.js                     Lê planilha CSV simples
│   ├── backup.js                  Monta a planilha de backup
│   ├── order-pdf.js               Monta o PDF do pedido (sessão ou link público)
│   └── seed.js                    Produtos, clientes e pedidos de exemplo
├── public/brand/                  Símbolos, favicon e ícones do app (192, 512, maskable, Apple)
├── public/sw.js                   Service worker mínimo (permite instalar o app)
├── public/produtos/               Fotos dos 18 produtos de exemplo
├── next.config.js                 OpenNext no dev, origens do Server Action
├── freebuff.wrangler.jsonc        Gerado pela hospedagem (D1, R2, DO)
├── freebuff.open-next.config.ts   Gerado pela hospedagem
├── package.json
└── jsconfig.json                  Alias "@/*" para a raiz
```

Regra de organização: página = leitura e HTML. `actions.js` = escrita e validação.
`lib/` = regra que mais de uma tela usa.

---

## 5. Modelo de dados

Onze tabelas. Todas com `id INTEGER PRIMARY KEY AUTOINCREMENT`, menos `product_images` e `app_meta`.

**users** — `name`, `email` (único), `password_hash`, `is_owner` (1 = dono do produto), `created_at`.
**invites** — `token` (chave), `email`, `name`, `company_name`, `company_id`, `created_by`,
`created_at`, `used_at`. Um convite cria um login novo. Com `company_id` vazio, o login cria uma
empresa nova; com `company_id`, ele entra como membro dessa empresa. Depois de usado, `used_at`
ganha a data e o link morre.
**sessions** — `token` (chave primária), `user_id`, `expires_at`.
**companies** — `user_id` (dono), `name`, `mime`, `logo` (BLOB), `archived_at`, `created_at`,
`updated_at`. Um login pode ter várias empresas. A empresa ativa fica no cookie `empresa`.
Empresa com `archived_at` preenchido sai da lista e do menu.
**company_users** — `company_id`, `user_id`, `role` (`dono` ou `vendedor`), `created_at`
(chave: empresa + login). Dá acesso a uma empresa para quem foi convidado e não é o dono dela.
Convite novo grava `vendedor`.
**clients** — `company_id`, `name`, `phone`, `document`, `address`, `active` (1 ou 0), `created_at`.
Cliente desativado (`active = 0`) não entra em orçamento novo, mas os pedidos antigos continuam.
**products** — `company_id`, `name`, `code` (único por empresa), `category`, `unit`, `price_cents`, `stock`, `min_stock`, `active`,
`image_url` (foto de exemplo; pode ser nulo).
**product_images** — `product_id` (chave), `mime`, `bytes` (BLOB), `updated_at`. Guarda a foto enviada.
**app_meta** — `key`, `value`. Controle interno; marca que as fotos de exemplo já foram ligadas.
**company** — tabela antiga, de uma linha só (`id = 1`). Fica no banco só para migrar a logo antiga.
**orders** — `company_id`, `number` (único por empresa), `client_id`, `status`, `total_cents`, `share_token`, `created_by`, `created_at`, `updated_at`. `share_token` é o código do link público do PDF.
**order_items** — `order_id`, `product_id`, `description`, `unit`, `quantity`, `unit_price_cents`.
**stock_movements** — `product_id`, `delta`, `reason`, `order_id`, `created_by`, `created_at`.

Pontos importantes:
- Cada empresa tem seu próprio catálogo, clientes, estoque e pedidos. Todas as leituras filtram por
  `company_id`; toda escrita grava o `company_id` da empresa ativa.
- O pedido guarda a empresa que o criou. O PDF usa essa empresa, mesmo depois de trocar de perfil.
- Ao migrar um banco antigo, a empresa do cliente vira "Minha empresa" (ou o nome já salvo) e todos
  os dados ficam nela.
- `order_items` guarda **cópia** de descrição, unidade e preço. Se o produto mudar depois, o pedido antigo não muda.
- `stock_movements` é o histórico. Todo ajuste entra como linha, com motivo e autor.
- O preço é sempre inteiro em centavos. `R$ 89,90` vira `8990`.
- O código do produto é salvo em maiúsculas e é único dentro da empresa. Duas empresas podem ter
  o mesmo código. O número do pedido também é único por empresa e começa em 1 em cada uma.

### Regra de estoque
O estoque **não** baixa ao criar o orçamento.
- Ao entrar em **Separação**: baixa a quantidade de cada item e grava movimento negativo.
- Ao **Cancelar** um pedido que já tinha saído: devolve a quantidade e grava movimento com motivo
  "Estorno de cancelamento".
- A baixa e o movimento vão juntos em `db.batch`, então nada fica pela metade.
- Se faltar estoque, a ação redireciona com `?erro=estoque` e nada muda.

### Fluxo do pedido
```
Orçamento → Aprovado → Separação → Enviado → Entregue
     ↘          ↘          ↘          ↘
                 Cancelado (devolve estoque, se já saiu)
```
`lib/status.js` define a ordem em `FLOW`. `nextStatus()` devolve a próxima etapa.
O servidor recusa pular etapa: só aceita a próxima ou "cancelado".

---

## 6. Rotas

| Rota | Tipo | O que faz |
| --- | --- | --- |
| `/` | página | Redireciona para `/pedidos` |
| `/login` | página | Formulário de entrada |
| `/pedidos` | página | Lista, filtro `?status=` |
| `/pedidos/novo` | página | Monta orçamento |
| `/pedidos/[id]` | página | Detalhe, mudar etapa, cancelar, movimentos |
| `/pedidos/[id]/editar` | página | Edita o pedido até a aprovação (orçamento ou aprovado) |
| `/pedidos/[id]/pdf?modelo=orcamento` | rota de API | Gera PDF do orçamento |
| `/pedidos/[id]/pdf?modelo=pedido` | rota de API | Gera PDF do pedido |
| `/catalogo` | página | Produtos, busca `?q=`, avisos `?ok=` e `?erro=`, foto |
| `/produtos/[id]/foto` | rota de API | Entrega a foto enviada (precisa de sessão) |
| `/clientes` | página | Clientes, busca `?q=`, desativar e reativar |
| `/conta` | página | Suas empresas: criar, trocar de perfil, nome e logo; troca de senha; código de recuperação; backup |
| `/conta/backup` | rota de API | Baixa a planilha CSV da empresa em uso (precisa de sessão) |
| `/usuarios` | página | Só para o dono: criar convite, ver convites e logins |
| `/convite/[token]` | página | Sem login: o cliente convidado cria a senha e a empresa |
| `/empresa/logo?id=` | rota de API | Entrega a logo de uma empresa do login (precisa de sessão) |
| `/relatorios?dias=` | página | Vendas por período. Só para o dono da empresa |
| `/importar?tipo=` | página | Importa clientes ou catálogo de uma planilha CSV |
| `/importar/modelo?tipo=` | rota de API | Baixa o modelo CSV vazio para preencher |
| `/p/[token]/pdf` | rota de API | PDF público do pedido, sem login (link do WhatsApp) |

Toda rota dentro de `app/(app)` chama `requireUser()`. Sem sessão válida, vai para `/login`.
A rota de PDF também exige sessão.

### Server Actions
- `createOrder(input)` — valida cliente, produtos e quantidades, calcula o total no servidor,
  gera o próximo número e grava pedido + itens em um `batch`. Devolve `{ ok, id }` ou `{ ok, error }`.
- `createClientQuick(input)` — cria cliente dentro da tela de orçamento e devolve o cliente.
- `updateOrder(id, input)` — edita o pedido em "Orçamento" ou "Aprovado".
  Recalcula o total com os preços do banco e troca os itens em um `batch`.
- `duplicateOrder(formData)` — cria um orçamento novo com os mesmos itens e cliente.
- `createShareLink(formData)` — gera o `share_token` do PDF público.
- `importClients(rows)` e `importProducts(rows)` — gravam uma planilha em `batch` e pulam o repetido.
- `archiveCompany`, `restoreCompany` — tiram e devolvem a empresa da lista.
- `changeStatus(formData)` — valida a transição, trata estoque e redireciona.
- `createProduct`, `updateProduct`, `adjustStock` — todos presos à empresa ativa.
- `addCompany(formData)` — cria outra empresa e já troca para ela.
- `setActiveCompany(formData)` — troca o perfil ativo e volta para `/pedidos`.
- `saveCompany`, `saveCompanyLogo`, `removeCompanyLogo` — só aceitam empresa do próprio login.
- `createClient`, `updateClient`.
- `changePassword` — confere a senha atual, grava o novo hash e apaga as outras sessões.
- `saveCompany`, `saveCompanyLogo`, `removeCompanyLogo` — nome e logo da empresa do cliente.
- `login`, `logout`.

Validação fica sempre no servidor. O formulário também valida, mas por conveniência.

---

## 7. Trechos de código que explicam o desenho

**Conexão e preparo do banco (lib/db.js).** Uma vez por instância, cria o schema e roda o seed.
O seed só roda se o usuário admin ainda não existir.

```js
let readyFor = null;

export async function getDB() {
  const { env } = await getCloudflareContext({ async: true });
  if (!env?.DB) throw new Error("Banco de dados (D1) não configurado.");
  if (readyFor !== env.DB) {
    readyFor = env.DB;
    await prepare(env.DB); // schema + seed
  }
  return env.DB;
}
```

**Estoque atômico (lib/stock.js).** Uma função devolve os dois comandos; quem chama junta com os demais
e envia em `db.batch`.

```js
export function stockStatements({ productId, delta, reason, orderId = null, userId = null }) {
  return [
    { sql: "UPDATE products SET stock = stock + ? WHERE id = ?", params: [delta, productId] },
    { sql: "INSERT INTO stock_movements (product_id, delta, reason, order_id, created_by) VALUES (?, ?, ?, ?, ?)",
      params: [productId, delta, reason, orderId, userId] },
  ];
}
```

**Criação do pedido em lote (app/(app)/pedidos/actions.js).** O total é recalculado no servidor
com o preço atual do banco. O cliente não decide o preço.

```js
totalCents += product.price_cents * quantity;
items.push({ ...product, quantity });

const number = (
  await get("SELECT COALESCE(MAX(number), 0) + 1 AS n FROM orders WHERE company_id = ?", [company.id])
).n;
const statements = [
  db.prepare("INSERT INTO orders (number, client_id, status, total_cents, created_by) VALUES (?, ?, 'orcamento', ?, ?)")
    .bind(number, clientId, totalCents, user.id),
  ...items.map((item) => db.prepare("INSERT INTO order_items (...) VALUES (...)").bind(...)),
];
await db.batch(statements);
```

**Senha (lib/password.js).** Formato salvo: `pbkdf2:100000:salt_hex:hash_hex`.
Comparação em tempo constante, byte a byte.

**PDF (app/(app)/pedidos/[id]/pdf/route.js).** `pdf-lib` monta a página A4 de cima para baixo.
Cores da marca, tabela de itens, total, validade de 7 dias no orçamento e linha de assinatura.
Se a empresa tem logo, o cabeçalho mostra só essa logo e o nome da empresa; sem logo, mostra
"Gumô Flow". O rodapé de todas as páginas diz "Arquivo gerado pelo Gumô Flow". Textos longos são
truncados com "...".
Cada item mostra a foto do produto em 22×22 pt, antes da descrição. A foto enviada vem do D1;
a foto de exemplo vem do arquivo em `public/produtos/`.

**Foto do produto (app/(app)/catalogo/product-photo.js).** O navegador reduz a imagem para no
máximo 900 px e converte para JPG. O servidor aceita JPG ou PNG de até 2 MB e grava o BLOB no D1.
A rota `/produtos/[id]/foto` entrega a imagem para as telas. A foto enviada tem prioridade sobre
a foto de exemplo.

**Logo da empresa (app/(app)/conta/company-form.js).** Mesmo caminho da foto: o navegador reduz para
no máximo 600 px e converte para PNG, para não perder o fundo transparente. O servidor aceita JPG ou
PNG de até 2 MB e grava o BLOB na tabela `company`. A rota `/empresa/logo` entrega a imagem ao menu
e ao PDF.

---

## 8. Interface

- **Computador (> 900px):** menu lateral fixo com a marca, Pedidos, Catálogo, Clientes e o cartão
  do usuário no pé. Conteúdo centralizado, largura máxima de 1080px.
- **Celular (≤ 900px):** barra superior com a marca e o avatar; barra de abas fixa no pé com
  Pedidos, Catálogo e Clientes. Alvos de toque maiores (44px). Tabelas viram cartões.
- **Cores:** fundo `#f7f8fc`, cartão branco, linha `#e5e7eb`, texto `#09090f`,
  azul de destaque `#2563EB`, verde para sucesso, âmbar para atenção, vermelho para erro.
- **Status:** orçamento (azul), aprovado (verde), separação (âmbar), enviado (índigo),
  entregue (cinza azulado), cancelado (vermelho).
- **Login:** cartão com duas colunas. Bloco da marca à esquerda, formulário à direita.
  No celular, uma coluna.
- **Empresa ativa:** cartão "Sua empresa" no pé do menu. Quando o login tem mais de uma empresa,
  ele abre a lista com "✓" na atual e "Gerenciar empresas". No celular, a troca fica em Conta →
  Suas empresas, com o botão "Usar".
- **App no celular (PWA):** o app pode ser instalado pela tela inicial. Abre sem a barra do
  navegador (`display: standalone`), com ícone azul `#2563EB`, fundo `#f7f8fc` e tema azul.
  O service worker não guarda páginas em cache: os dados vêm sempre do servidor.

---

## 9. Como rodar e publicar

Local, com D1 local em `.wrangler/state`:

```bash
npm install
npm run dev          # http://localhost:3000
```

Build de produção real, no runtime do Worker:

```bash
npm run build
npx wrangler dev --config freebuff.wrangler.jsonc --port 3000
```

Publicação: a hospedagem gera `freebuff-sites-build/manifest.json`.
O deploy envia esse manifesto e depois marca o site como publicado.

### Acesso inicial
- E-mail: `admin@vendafacil.com`
- A senha é definida em **Conta → Trocar senha**, com a senha atual.
- `SEED_PASSWORD` vale **só na primeira criação do banco**, quando o usuário admin ainda não
existe. Depois disso ela não muda a senha. Hoje o banco de produção não usa essa variável.
- Sem `SEED_PASSWORD` (mínimo 8 caracteres) a conta `admin@vendafacil.com` **não é criada** — não
existe senha padrão (v1.6.1).
- A senha não fica em arquivo nem em variável: o banco guarda só o hash (`users.password_hash`).

### Variáveis
- `SEED_PASSWORD` — opcional. Senha do usuário admin **na primeira criação do banco**. Não altera
  uma senha já existente. Sem ela, nenhuma conta inicial é criada.
- `SEED_DEMO_DATA` — opcional. `1` permite semear clientes/produtos/pedidos de exemplo em produção
  (fora de produção eles entram junto com o admin seed).
- `APP_ORIGIN` — opcional. Origem `https://` usada nos links de convite e redefinição de senha.
  Padrão: `https://flow.gumovibetech.com.br`. Nunca é lida de cabeçalhos da requisição.
- `PREVIEW_HOST` — host da prévia, usado nas origens permitidas do Server Action.
- `DB` — binding do D1, definido no `freebuff.wrangler.jsonc`.

---

## 10. Limites conhecidos e próximos passos

Limites atuais:
- Há dois tipos de login: o dono do produto (vê Usuários) e os clientes. Só o dono cria logins,
  por convite. Na tela Usuários o dono cancela um convite pendente e apaga um login de cliente,
  com confirmação antes. Apagar o login apaga também clientes, catálogo e pedidos da empresa dele.
  O próprio login e o do dono não podem ser apagados.
- Não há exclusão de pedido. Até a aprovação ele pode ser editado; depois só duplicar.
- O link público do PDF não pode ser desligado nem trocado pela tela: o código fica no pedido.
- A importação aceita até 500 linhas por vez e não altera o que já existe.
- Não há paginação: as listas carregam tudo. Funciona bem até alguns milhares de linhas.
- O PDF usa fontes padrão (Helvetica), então acentos funcionam, mas não há fonte da marca embutida.
- A foto enviada fica no D1. Use imagens pequenas: o app reduz para 900 px antes de enviar.
- A logo da empresa também fica no D1, em PNG de até 600 px.
- Produto sem foto mostra um quadro azul com a inicial da categoria.
- O vendedor vê preço e estoque, mas não altera catálogo, empresa, backup nem relatórios. O
  servidor recusa a escrita mesmo que a pessoa chame a ação direto.
- A empresa ativa fica no cookie `empresa`. O servidor confere se ela pertence ao login.
- Código de produto e número de pedido são únicos por empresa, não no banco inteiro.
- Uma empresa pode ter vários logins: o dono e as pessoas convidadas. Todos veem e editam os
  mesmos dados. Apagar o login de um convidado só tira o acesso dele; os dados ficam.
- Apagar o login dono de uma empresa só funciona se ninguém mais usa essa empresa.
- Não há como apagar uma empresa, só arquivar. Arquivada, ela some do menu e dos pedidos novos;
  os dados continuam e voltam com Restaurar.
- Desativar cliente não apaga nada: some da escolha em orçamento novo, mas segue no histórico,
  no detalhe dos pedidos e nos PDFs. Dá para reativar na tela Clientes.
- A edição de orçamento mantém o cliente desativado se ele já é o cliente daquele orçamento.
- Não há envio de e-mail. A senha se recupera com um **código de recuperação**: em Conta o login
  gera um código de 12 caracteres, que aparece uma vez só. Na tela `/recuperar` ele troca a senha
  com e-mail + código. O código continua valendo até gerar outro. Quem não criar o código antes
  de esquecer a senha fica sem acesso.

Próximos passos citados e ainda não feitos:
- Trocar o e-mail de login pela tela de conta.
- Desligar o link público de um pedido já enviado.

---

## 11. Glossário

- **Orçamento:** pedido no primeiro status. Não baixa estoque.
- **Separação:** etapa em que os itens saem do estoque.
- **Estorno:** devolução ao estoque quando um pedido que já saiu é cancelado.
- **Movimento de estoque:** linha do histórico com quantidade, motivo, pedido e autor.
- **Estoque mínimo:** limite por produto. Quando o saldo chega nele, o catálogo mostra alerta.
- **Seed:** dados de exemplo criados junto com o banco na primeira execução.
- **D1:** banco SQLite da Cloudflare, usado pelo app em produção.
- **Server Action:** função que roda no servidor e é chamada por um formulário ou botão.

---

## 12. Resumo em uma frase

O Gumô Flow transforma o atendimento em um orçamento pronto para enviar e mantém o estoque
correto sem trabalho extra, com a identidade da Gumô e a cor azul do produto.
