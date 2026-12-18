import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  ACCOUNT_COMPANY_HREF,
  ACCOUNT_PROFILE_HREF,
  companyLabel,
  resolveAccountSection,
} from "../lib/account-sections.js";

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");
const layout = read("app/(app)/layout.js");
const sidebar = read("app/(app)/sidebar-nav.js");
const userMenu = read("app/(app)/user-menu.js");
const conta = read("app/(app)/conta/page.js");
const actions = read("app/(app)/conta/actions.js");

test("/conta: seções Empresa × Meu perfil e senha com fallback compatível", () => {
  assert.equal(ACCOUNT_COMPANY_HREF, "/conta?secao=empresa");
  assert.equal(ACCOUNT_PROFILE_HREF, "/conta?secao=perfil");
  assert.equal(resolveAccountSection("perfil", true), "perfil");
  assert.equal(resolveAccountSection("empresa", false), "empresa");
  assert.equal(resolveAccountSection(undefined, true), "empresa");
  assert.equal(resolveAccountSection(undefined, false), "perfil");
  assert.equal(resolveAccountSection(["perfil"], true), "perfil");
  assert.equal(resolveAccountSection("xyz", true), "empresa");
  assert.match(conta, /className="gf-account-tabs"/);
  assert.match(conta, /<strong>Empresa<\/strong>/);
  assert.match(conta, /<strong>Meu perfil e senha<\/strong>/);
});

test("empresa sem nome aparece como \"Minha empresa\"", () => {
  assert.equal(companyLabel(""), "Minha empresa");
  assert.equal(companyLabel("   "), "Minha empresa");
  assert.equal(companyLabel(null), "Minha empresa");
  assert.equal(companyLabel(" Loja X "), "Loja X");
  assert.doesNotMatch(layout, /Sem nome/);
  assert.doesNotMatch(conta, /Sem nome/);
});

test("sidebar: Configurações abre a empresa; card do perfil abre menu de conta", () => {
  assert.match(sidebar, /href=\{ACCOUNT_COMPANY_HREF\}/);
  assert.match(layout, /<UserMenu\s+variant="sidebar"/);
  assert.doesNotMatch(layout, /<Link href="\/conta" className="user-card/);
  assert.match(userMenu, /Minha conta e senha/);
  assert.match(userMenu, /href=\{ACCOUNT_PROFILE_HREF\}/);
  assert.match(userMenu, /\{showUsers && \(/);
  assert.doesNotMatch(userMenu.slice(userMenu.indexOf("gf-user-menu-panel")), />\s*Configurações\s*</);
  assert.match(userMenu, /"Escape"/);
});

test("ações de senha voltam para o perfil; ações da empresa para a empresa", () => {
  assert.match(actions, /redirect\("\/conta\?secao=perfil&ok=senha"\)/);
  assert.match(actions, /redirect\("\/conta\?secao=perfil&erro=atual"\)/);
  assert.match(actions, /redirect\("\/conta\?secao=empresa&ok=tema#tema"\)/);
  assert.doesNotMatch(actions, /redirect\("\/conta\?(?!secao=)/);
});
