// Pacote de venda: desfazer pagamento, equipe da loja, prévia do link, página de
// venda e documentos legais. SQLite real (node:sqlite) no formato do D1.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { ensureSchema } from "../lib/db.js";
import { listReceivables, markInstallmentPaid, undoInstallmentPayment } from "../lib/receivables.js";
import { listTeam, removeTeamMember } from "../lib/team.js";
import { loadPublicOrderLogo } from "../lib/share-link.js";
import { buildOrderPreview, buildStorePreview } from "../lib/share-preview.js";
import { resolveCommercialContact } from "../lib/commercial-contact.js";
import { PRIVACY_SECTIONS, TERMS_SECTIONS } from "../lib/legal-content.js";

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");

function createD1(sqlite = new DatabaseSync(":memory:", { enableForeignKeyConstraints: true })) {
  function prepare(sql) {
    let params = [];
    const stmt = {
      bind(...values) {
        params = values.map((v) => (typeof v === "boolean" ? Number(v) : v));
        return stmt;
      },
      async first() {
        return sqlite.prepare(sql).get(...params) ?? null;
      },
      async all() {
        return { results: sqlite.prepare(sql).all(...params) };
      },
      async run() {
        const info = sqlite.prepare(sql).run(...params);
        return { success: true, meta: { changes: Number(info.changes) } };
      },
      runSync() {
        const info = sqlite.prepare(sql).run(...params);
        return { success: true, meta: { changes: Number(info.changes) } };
      },
    };
    return stmt;
  }
  return {
    sqlite,
    prepare,
    async exec(text) {
      for (const line of String(text).split("\n")) if (line.trim()) sqlite.exec(line);
    },
    async batch(statements) {
      sqlite.exec("BEGIN");
      try {
        const out = statements.map((s) => s.runSync());
        sqlite.exec("COMMIT");
        return out;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

const TODAY = "2026-12-21";
const run = (db, sql, ...params) => Number(db.sqlite.prepare(sql).run(...params).lastInsertRowid);
const one = (db, sql, ...params) => db.sqlite.prepare(sql).get(...params);

async function freshDb() {
  const db = createD1();
  await ensureSchema(db, {});
  return db;
}

function addUser(db, email, { password = "h" } = {}) {
  return run(db, "INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)", email.split("@")[0], email, password);
}

function addCompany(db, ownerId, name = "Loja") {
  return run(db, "INSERT INTO companies (user_id, name) VALUES (?, ?)", ownerId, name);
}

function addMember(db, companyId, userId, role = "vendedor") {
  run(db, "INSERT INTO company_users (company_id, user_id, role) VALUES (?, ?, ?)", companyId, userId, role);
}

function addPaidInstallment(db, companyId, { due, status = "aprovado", number = 1 }) {
  const clientId = run(db, "INSERT INTO clients (company_id, name) VALUES (?, 'Cliente Sigiloso')", companyId);
  const orderId = run(
    db,
    "INSERT INTO orders (company_id, client_id, number, status, total_cents) VALUES (?, ?, ?, ?, 5000)",
    companyId, clientId, number, status,
  );
  const parcelaId = run(
    db,
    `INSERT INTO pedido_parcelas (company_id, pedido_id, numero_parcela, valor_cents, vencimento, status, paid_at)
     VALUES (?, ?, 1, 5000, ?, 'pago', datetime('now'))`,
    companyId, orderId, due,
  );
  return { orderId, parcelaId };
}

const installment = (db, id) => one(db, "SELECT status, paid_at FROM pedido_parcelas WHERE id = ?", id);

// ---------------------------------------------------------------------------
// Desfazer pagamento
// ---------------------------------------------------------------------------
test("desfazer pagamento: volta a pendente ou atrasada conforme o vencimento e limpa a data", async () => {
  const db = await freshDb();
  const companyId = addCompany(db, addUser(db, "dono@a.com"));
  const future = addPaidInstallment(db, companyId, { due: "2026-12-30", number: 1 });
  const dueToday = addPaidInstallment(db, companyId, { due: TODAY, number: 2 });
  const late = addPaidInstallment(db, companyId, { due: "2026-12-01", number: 3 });

  for (const { parcelaId } of [future, dueToday, late]) {
    assert.deepEqual(await undoInstallmentPayment(db, { companyId, parcelaId, today: TODAY }), { ok: true });
  }
  assert.deepEqual({ ...installment(db, future.parcelaId) }, { status: "pendente", paid_at: null });
  assert.deepEqual({ ...installment(db, dueToday.parcelaId) }, { status: "pendente", paid_at: null });
  assert.deepEqual({ ...installment(db, late.parcelaId) }, { status: "atrasado", paid_at: null });

  const { summary } = await listReceivables(db, { companyId, today: TODAY });
  assert.equal(summary.pagas.cents, 0);
  assert.equal(summary.pendentes.cents, 15000);
  assert.equal((await markInstallmentPaid(db, { companyId, parcelaId: late.parcelaId })).ok, true);
});

test("desfazer pagamento: não alcança parcela de outra empresa nem parcela em aberto", async () => {
  const db = await freshDb();
  const companyA = addCompany(db, addUser(db, "dono@a.com"));
  const companyB = addCompany(db, addUser(db, "dono@b.com"));
  const { parcelaId } = addPaidInstallment(db, companyA, { due: "2026-12-30" });

  assert.equal((await undoInstallmentPayment(db, { companyId: companyB, parcelaId, today: TODAY })).ok, false);
  assert.equal(installment(db, parcelaId).status, "pago");
  assert.equal((await undoInstallmentPayment(db, { companyId: companyA, parcelaId: "abc", today: TODAY })).ok, false);

  await undoInstallmentPayment(db, { companyId: companyA, parcelaId, today: TODAY });
  assert.deepEqual(await undoInstallmentPayment(db, { companyId: companyA, parcelaId, today: TODAY }), {
    ok: false,
    reason: "not_paid",
  });
});

test("desfazer pagamento de pedido cancelado: a parcela some, como as demais em aberto", async () => {
  const db = await freshDb();
  const companyId = addCompany(db, addUser(db, "dono@a.com"));
  const { parcelaId } = addPaidInstallment(db, companyId, { due: "2026-12-30", status: "cancelado" });
  assert.equal((await undoInstallmentPayment(db, { companyId, parcelaId, today: TODAY })).ok, true);
  assert.equal(installment(db, parcelaId), undefined);
});

test("desfazer pagamento: a ação confere se é o dono e as duas telas oferecem o botão", () => {
  const actions = read("app/(app)/financeiro/actions.js");
  const undo = actions.slice(actions.indexOf("export async function undoPaid"));
  assert.match(undo, /canManageCompany\(user\.id, company\.id\)/);
  for (const page of ["app/(app)/financeiro/page.js", "app/(app)/pedidos/[id]/page.js"]) {
    assert.match(read(page), /action=\{undoPaid\}/, page);
  }
});

// ---------------------------------------------------------------------------
// Equipe
// ---------------------------------------------------------------------------
async function teamDb() {
  const db = await freshDb();
  const owner = addUser(db, "dono@a.com");
  const seller = addUser(db, "vendedor@a.com");
  const pending = addUser(db, "convidado@a.com", { password: "" });
  const partner = addUser(db, "socio@a.com");
  const otherOwner = addUser(db, "dono@b.com");
  const companyId = addCompany(db, owner, "Loja A");
  const otherCompanyId = addCompany(db, otherOwner, "Loja B");
  addMember(db, companyId, seller);
  addMember(db, companyId, pending);
  addMember(db, companyId, partner, "dono");
  addMember(db, otherCompanyId, seller);
  return { db, owner, seller, pending, partner, otherOwner, companyId, otherCompanyId };
}

const isMember = (db, companyId, userId) =>
  Boolean(one(db, "SELECT 1 AS x FROM company_users WHERE company_id = ? AND user_id = ?", companyId, userId));

test("equipe: lista só as pessoas da empresa, dono primeiro, com convite pendente sinalizado", async () => {
  const t = await teamDb();
  const team = await listTeam(t.db, t.companyId);
  assert.deepEqual(
    team.map(({ email, role, pending }) => ({ email, role, pending })),
    [
      { email: "dono@a.com", role: "dono", pending: false },
      { email: "socio@a.com", role: "dono", pending: false },
      { email: "convidado@a.com", role: "vendedor", pending: true },
      { email: "vendedor@a.com", role: "vendedor", pending: false },
    ],
  );
  assert.ok(team.every((person) => !("password_hash" in person)));
});

test("equipe: remover vendedor tira só o acesso a esta empresa e mantém o login", async () => {
  const t = await teamDb();
  assert.deepEqual(await removeTeamMember(t.db, { companyId: t.companyId, actorId: t.owner, userId: t.seller }), { ok: true });
  assert.equal(isMember(t.db, t.companyId, t.seller), false);
  assert.equal(isMember(t.db, t.otherCompanyId, t.seller), true);
  assert.ok(one(t.db, "SELECT id FROM users WHERE id = ?", t.seller));
});

test("equipe: dono da empresa e sócio não podem ser removidos", async () => {
  const t = await teamDb();
  for (const userId of [t.owner, t.partner]) {
    assert.equal((await removeTeamMember(t.db, { companyId: t.companyId, actorId: t.owner, userId })).reason, "dono");
  }
  assert.equal(isMember(t.db, t.companyId, t.partner), true);
});

test("equipe: vendedor e dono de outra loja não removem ninguém", async () => {
  const t = await teamDb();
  for (const actorId of [t.seller, t.otherOwner, 0, null]) {
    const result = await removeTeamMember(t.db, { companyId: t.companyId, actorId, userId: t.pending });
    assert.equal(result.reason, "forbidden");
  }
  assert.equal(isMember(t.db, t.companyId, t.pending), true);
  const outsider = await removeTeamMember(t.db, { companyId: t.companyId, actorId: t.owner, userId: t.otherOwner });
  assert.equal(outsider.reason, "not_found");
});

test("equipe: tela só para o dono da loja e link no menu", () => {
  const page = read("app/(app)/equipe/page.js");
  assert.match(page, /getCompanyRole\(user, company\.id\)/);
  assert.match(page, /role !== "dono"\) redirect\("\/pedidos"\)/);
  assert.doesNotMatch(page, /FROM users/);
  assert.match(read("app/(app)/sidebar-nav.js"), /href="\/equipe"/);
});

// ---------------------------------------------------------------------------
// Prévia do link (Open Graph)
// ---------------------------------------------------------------------------
const ORIGIN = "https://flow.gumovibetech.com.br";
const TOKEN = "abcdef0123456789abcdef0123456789";

test("prévia da vitrine: nome e logo da loja, com URL absoluta", () => {
  const meta = buildStorePreview({
    company: { name: "Casa Verde", slug: "casa-verde", logoUrl: "/loja/casa-verde/logo?v=1" },
    origin: ORIGIN,
  });
  assert.equal(meta.title, "Casa Verde — Catálogo online");
  assert.equal(meta.openGraph.title, meta.title);
  assert.equal(meta.openGraph.siteName, "Casa Verde");
  assert.equal(meta.openGraph.images[0].url, `${ORIGIN}/loja/casa-verde/logo?v=1`);
});

test("prévia sem logo ou sem nome usa a marca Gumô Flow", () => {
  const meta = buildStorePreview({ company: { name: "", slug: "x", logoUrl: null }, origin: ORIGIN });
  assert.match(meta.openGraph.images[0].url, /^https:\/\/flow\.gumovibetech\.com\.br\/brand\/icone-512\.png/);
  assert.equal(meta.openGraph.siteName, "Gumô Flow");
});

test("prévia do orçamento: loja e número, sem cliente, valor ou token no texto", () => {
  const order = {
    number: 7, status: "orcamento", company_name: "Casa Verde", company_logo: [1],
    client_name: "Cliente Sigiloso", total_cents: 123456,
  };
  const meta = buildOrderPreview({ order, token: TOKEN, origin: ORIGIN });
  assert.match(meta.title, /^Orçamento nº 0*7 — Casa Verde$/);
  assert.equal(meta.openGraph.images[0].url, `${ORIGIN}/p/${TOKEN}/logo`);
  const text = JSON.stringify([meta.title, meta.description, meta.openGraph.title, meta.openGraph.description, meta.openGraph.url]);
  assert.doesNotMatch(text, /Sigiloso|1\.234|123456|abcdef/);
  assert.match(buildOrderPreview({ order: { ...order, status: "aprovado" }, token: TOKEN, origin: ORIGIN }).title, /^Pedido nº/);
});

test("logo pública do orçamento: só com link válido", async () => {
  const db = await freshDb();
  const companyId = addCompany(db, addUser(db, "dono@a.com"));
  const { orderId } = addPaidInstallment(db, companyId, { due: TODAY });
  run(db, "UPDATE orders SET share_token = ?, share_expires_at = datetime('now', '+1 day') WHERE id = ?", TOKEN, orderId);
  assert.equal(await loadPublicOrderLogo(db, TOKEN), null);

  run(db, "UPDATE companies SET logo = ?, mime = 'image/png' WHERE id = ?", new Uint8Array([1, 2, 3]), companyId);
  const logo = await loadPublicOrderLogo(db, TOKEN);
  assert.deepEqual([...logo.bytes], [1, 2, 3]);
  assert.equal(logo.mime, "image/png");

  run(db, "UPDATE orders SET share_expires_at = datetime('now', '-1 day') WHERE id = ?", orderId);
  assert.equal(await loadPublicOrderLogo(db, TOKEN), null);
});

test("vitrine e orçamento geram a prévia e continuam fora de buscadores", () => {
  for (const page of ["app/loja/[slug]/page.js", "app/p/[token]/page.js"]) {
    const source = read(page);
    assert.match(source, /export async function generateMetadata/, page);
    assert.match(source, /index: false, follow: false/, page);
  }
  assert.match(read("app/p/[token]/page.js"), /referrer: "no-referrer"/);
});

// ---------------------------------------------------------------------------
// Página de venda
// ---------------------------------------------------------------------------
test("contato comercial: COMMERCIAL_WHATSAPP válido vira link do WhatsApp", () => {
  for (const value of ["11987654321", "+55 (11) 98765-4321", "5511987654321"]) {
    const contact = resolveCommercialContact({ COMMERCIAL_WHATSAPP: value });
    assert.equal(contact.kind, "whatsapp");
    assert.match(contact.href, /^https:\/\/wa\.me\/5511987654321\?text=/);
  }
});

test("contato comercial: sem número, ou com número inválido, cai no e-mail oficial", () => {
  for (const value of [undefined, "", "  ", "123", "abc", "55119876543210000"]) {
    const contact = resolveCommercialContact({ COMMERCIAL_WHATSAPP: value });
    assert.equal(contact.kind, "email", String(value));
    assert.match(contact.href, /^mailto:suporte@gumovibetech\.com\.br/);
    assert.doesNotMatch(contact.label, /WhatsApp/);
  }
});

test("página de venda: logado vai ao painel no servidor; app instalado, no cliente e sem piscar", () => {
  const page = read("app/page.js");
  assert.match(page, /if \(await getUser\(\)\) redirect\("\/pedidos"\)/);
  assert.match(page, /<StandaloneRedirect \/>/);
  const client = read("app/standalone-redirect.js");
  assert.match(client, /isStandalone\(window\)/);
  assert.match(client, /location\.replace\("\/pedidos"\)/);
  assert.match(read("app/landing.css"), /@media \(display-mode: standalone\)/);
});

// ---------------------------------------------------------------------------
// Termos e Privacidade
// ---------------------------------------------------------------------------
test("termos e privacidade: rascunho sinalizado, fora de buscadores e ligados ao login", () => {
  assert.match(read("components/legal-page.js"), /Rascunho pendente de revisão jurídica/);
  for (const page of ["app/termos/page.js", "app/privacidade/page.js"]) {
    assert.ok(existsSync(new URL(`../${page}`, import.meta.url)), page);
    assert.match(read(page), /index: false/, page);
  }
  assert.match(read("app/page.js"), /<LandingFooter \/>/);
  for (const file of ["app/login/login-client.js", "components/landing-footer.js"]) {
    assert.match(read(file), /href="\/termos"/, file);
    assert.match(read(file), /href="\/privacidade"/, file);
  }
});

test("privacidade cita os serviços que recebem dados; razão social e CNPJ ficam a preencher", () => {
  const privacy = JSON.stringify(PRIVACY_SECTIONS);
  for (const name of ["Cloudflare", "Resend", "Gemini", "Microsoft", "ntfy", "suporte@gumovibetech.com.br"]) {
    assert.match(privacy, new RegExp(name.replace(/\./g, "\\.")), name);
  }
  for (const doc of [privacy, JSON.stringify(TERMS_SECTIONS)]) {
    assert.match(doc, /\[A preencher: razão social/);
    assert.match(doc, /\[A preencher: CNPJ/);
  }
});
