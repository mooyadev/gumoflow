"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { AccessPicker } from "./access-picker";

/** Botões de uma pessoa da equipe: editar acesso, desativar e reativar. */
export function MemberControls({ companyId, person, isSelf = false, limitTo = null }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [profile, setProfile] = useState({ role: person.role, permissions: person.permissions });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function send(change, done) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/equipe/${person.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ companyId, ...change }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(data?.error || "Não foi possível salvar. Tente de novo.");
        return;
      }
      setNotice(data?.message || done);
      setOpen(false);
      router.refresh();
    } catch {
      setError("Sem conexão. Nada foi alterado.");
    } finally {
      setBusy(false);
    }
  }

  function toggleEditor() {
    setProfile({ role: person.role, permissions: person.permissions });
    setError("");
    setNotice("");
    setOpen((value) => !value);
  }

  function deactivate() {
    const message = isSelf
      ? "Desativar o seu próprio acesso a esta empresa? Você sai agora e só outro dono pode reativar."
      : `Desativar o acesso de ${person.name} a esta empresa? Os pedidos feitos por essa pessoa continuam salvos e você pode reativar quando quiser.`;
    if (window.confirm(message)) send({ active: false }, "Acesso desativado.");
  }

  function save() {
    const losesOwnership = person.role === "dono" && profile.role !== "dono";
    if (isSelf && losesOwnership && !window.confirm("Você vai deixar de ser dono desta empresa. Só outro dono pode desfazer. Continuar?")) return;
    send(profile, "Acesso atualizado.");
  }

  return (
    <div className="gf-member-controls">
      <div className="row-actions">
        {person.active ? (
          <>
            <button type="button" className="btn btn-sm" onClick={toggleEditor} aria-expanded={open} disabled={busy}>
              {open ? "Fechar" : "Editar acesso"}
            </button>
            <button type="button" className="btn btn-sm btn-danger-ghost" onClick={deactivate} disabled={busy}>
              Desativar
            </button>
          </>
        ) : (
          <button type="button" className="btn btn-sm" onClick={() => send({ active: true }, "Acesso reativado.")} disabled={busy}>
            {busy ? "Reativando…" : "Reativar"}
          </button>
        )}
      </div>

      {open && person.active && (
        <div className="gf-member-editor">
          <AccessPicker value={profile} onChange={setProfile} limitTo={limitTo} disabled={busy} />
          <button type="button" className="btn btn-primary" onClick={save} disabled={busy}>
            {busy ? "Salvando…" : "Salvar acesso"}
          </button>
        </div>
      )}

      {error && <p className="alert" role="alert">{error}</p>}
      {notice && <p className="ok" role="status">{notice}</p>}
    </div>
  );
}
