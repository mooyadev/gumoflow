"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { AccessPicker, SELLER_PROFILE } from "../equipe/access-picker";

// `fixedCompanyId`: tela Equipe, em que o convite vale só para a empresa aberta.
// `limitTo`: acesso de quem convida, quando não é dono (o servidor confere de novo).
export function EmailInvitePanel({ companies = [], defaultOpen = false, fixedCompanyId = null, limitTo = null }) {
  const router = useRouter();
  const [open, setOpen] = useState(defaultOpen);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [companyId, setCompanyId] = useState(fixedCompanyId ? String(fixedCompanyId) : "");
  const [companyName, setCompanyName] = useState("");
  const [profile, setProfile] = useState(SELLER_PROFILE);
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState(null);

  async function handleSubmit(e) {
    e.preventDefault();
    setFeedback(null);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/invite", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          email: email.trim().toLowerCase(),
          companyId: companyId ? Number(companyId) : null,
          companyName: companyName.trim(),
          ...(companyId ? profile : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data?.error || "Não foi possível enviar o convite." });
      } else {
        setFeedback({
          type: data?.emailSent ? "ok" : "warn",
          text: data?.message || "Convite processado.",
          inviteUrl: data?.inviteUrl || "",
        });
        setName("");
        setEmail("");
        setCompanyName("");
        setProfile(SELLER_PROFILE);
        router.refresh();
      }
    } catch {
      setFeedback({ type: "error", text: "Erro de conexão ao enviar convite por e-mail." });
    } finally {
      setLoading(false);
    }
  }

  return (
    <div style={defaultOpen ? undefined : { marginTop: 14, paddingTop: 14, borderTop: "1px solid var(--border, #e5e7eb)" }}>
      {!defaultOpen && (
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
        >
          {open ? "Fechar envio por e-mail" : "Convidar / Enviar link de acesso por e-mail"}
        </button>
      )}

      {open && (
        <form onSubmit={handleSubmit} className="form-grid" style={defaultOpen ? undefined : { marginTop: 12 }}>
          <label className="field">
            <span>Nome da pessoa</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ex.: Maria Souza"
              maxLength={80}
            />
          </label>
          <label className="field">
            <span>E-mail de acesso</span>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="maria@empresa.com.br"
              required
            />
          </label>
          {!fixedCompanyId && (
            <label className="field span-all">
              <span>Empresa</span>
              <select value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
                <option value="">Criar empresa nova</option>
                {companies.map((company) => (
                  <option key={company.id} value={company.id}>
                    {company.name || "Sem nome"} · {company.email}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!companyId && (
            <label className="field span-all">
              <span>Nome da empresa nova (opcional)</span>
              <input
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                placeholder="Ex.: Casa do Verde Materiais"
                maxLength={80}
              />
            </label>
          )}
          {companyId && (
            <div className="span-all">
              <AccessPicker value={profile} onChange={setProfile} limitTo={limitTo} disabled={loading} />
            </div>
          )}
          <div className="span-all">
            <button type="submit" className={defaultOpen ? "btn btn-primary" : "btn btn-primary btn-sm"} disabled={loading}>
              {loading ? "Enviando..." : "Enviar link de acesso (48h)"}
            </button>
          </div>
        </form>
      )}

      {feedback && (
        <div
          className={feedback.type === "error" ? "alert" : "ok"}
          style={{ marginTop: 10, fontSize: "0.85rem" }}
          role="status"
        >
          <div>{feedback.text}</div>
          {feedback.inviteUrl && (
            <div style={{ marginTop: 6, wordBreak: "break-all", fontFamily: "monospace", fontSize: "0.78rem" }}>
              {feedback.inviteUrl}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
