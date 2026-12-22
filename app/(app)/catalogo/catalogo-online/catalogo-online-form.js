"use client";

import { useState, useTransition } from "react";
import { generateSlugAction } from "./actions";

export function CatalogoOnlineForm({
  saveAction,
  initialAtivo,
  initialSlug,
  initialExibirPreco,
  initialOcultarSemEstoque,
  companyName,
}) {
  const [ativo, setAtivo] = useState(initialAtivo);
  const [slug, setSlug] = useState(initialSlug);
  const [exibirPreco, setExibirPreco] = useState(initialExibirPreco !== 0 ? "1" : "0");
  const [ocultarSemEstoque, setOcultarSemEstoque] = useState(initialOcultarSemEstoque);
  const [feedback, setFeedback] = useState(null);
  const [copied, setCopied] = useState(false);
  const [isPending, startTransition] = useTransition();
  const [isGenerating, startGenerating] = useTransition();

  const lojaUrl = slug ? `/loja/${slug}` : null;
  const lojaFullUrl = slug ? `https://flow.gumovibetech.com.br/loja/${slug}` : null;

  function handleCopyLink() {
    if (!lojaFullUrl) return;
    navigator.clipboard.writeText(lojaFullUrl).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }

  function handleGenerateSlug() {
    startGenerating(async () => {
      const result = await generateSlugAction();
      if (result.ok) setSlug(result.slug);
    });
  }

  async function handleSubmit(formData) {
    startTransition(async () => {
      formData.set("catalogo_ativo", ativo ? "1" : "0");
      formData.set("catalogo_ocultar_sem_estoque", ocultarSemEstoque ? "1" : "0");
      const result = await saveAction(formData);
      if (result.ok) {
        setFeedback({ type: "ok", message: "Configurações salvas." });
        if (result.slug) setSlug(result.slug);
      } else {
        setFeedback({ type: "error", message: result.error });
      }
      setTimeout(() => setFeedback(null), 4000);
    });
  }

  return (
    <form action={handleSubmit} className="card stack">
      <section>
        <h2>Ativação</h2>
        <label className="gf-toggle-label">
          <input
            type="checkbox"
            checked={ativo}
            onChange={(e) => setAtivo(e.target.checked)}
            aria-label="Ativar catálogo online"
          />
          <span>Ativar catálogo online</span>
        </label>
        <p className="muted small">
          Quando ativado, sua loja fica disponível no link público abaixo.
        </p>
      </section>

      <section>
        <h2>Link da loja</h2>
        <div className="gf-slug-row" style={{ display: "flex", alignItems: "center", gap: "0.25rem", flexWrap: "wrap" }}>
          <span className="muted small" style={{ whiteSpace: "nowrap" }}>
            flow.gumovibetech.com.br/loja/
          </span>
          <input
            type="text"
            name="catalogo_slug"
            value={slug}
            onChange={(e) => setSlug(e.target.value)}
            placeholder="minha-loja"
            maxLength={40}
            className="input"
            aria-label="Slug da loja"
            style={{ flex: "1 1 180px" }}
          />
        </div>
        <p className="muted small" style={{ marginTop: "0.25rem" }}>
          Apenas letras minúsculas, números e hífens (3–40 caracteres).
        </p>
        <div style={{ marginTop: "0.5rem", display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
          <button
            type="button"
            className="btn btn-sm"
            onClick={handleGenerateSlug}
            disabled={isGenerating}
          >
            {isGenerating ? "Gerando…" : "Gerar automaticamente"}
          </button>
          {lojaUrl && (
            <>
              <button
                type="button"
                className="btn btn-sm"
                onClick={handleCopyLink}
              >
                {copied ? "Copiado!" : "Copiar link"}
              </button>
              <a
                href={lojaUrl}
                target="_blank"
                rel="noreferrer"
                className="btn btn-sm"
              >
                Abrir prévia
              </a>
            </>
          )}
        </div>
        {lojaUrl && (
          <p className="muted small" style={{ marginTop: "0.5rem" }}>
            <a href={lojaUrl} target="_blank" rel="noreferrer" className="gf-inline-link">
              {lojaFullUrl}
            </a>
          </p>
        )}
      </section>

      <section>
        <h2>Preços</h2>
        <label className="gf-toggle-label">
          <input
            type="radio"
            name="catalogo_exibir_preco"
            value="1"
            checked={exibirPreco === "1"}
            onChange={() => setExibirPreco("1")}
            aria-label="Exibir preços"
          />
          <span>Exibir preços</span>
        </label>
        <label className="gf-toggle-label" style={{ marginTop: "0.5rem" }}>
          <input
            type="radio"
            name="catalogo_exibir_preco"
            value="0"
            checked={exibirPreco === "0"}
            onChange={() => setExibirPreco("0")}
            aria-label="Exibir como Sob consulta"
          />
          <span>Sob consulta (oculta o preço)</span>
        </label>
      </section>

      <section>
        <h2>Estoque</h2>
        <label className="gf-toggle-label">
          <input
            type="checkbox"
            checked={ocultarSemEstoque}
            onChange={(e) => setOcultarSemEstoque(e.target.checked)}
            aria-label="Ocultar produtos sem estoque"
          />
          <span>Ocultar produtos sem estoque</span>
        </label>
        <p className="muted small">
          Quando marcado, produtos com estoque zerado não aparecem na loja.
        </p>
      </section>

      {feedback && (
        <p className={feedback.type === "ok" ? "ok" : "alert"} role="status">
          {feedback.message}
        </p>
      )}

      <div className="actions">
        <button type="submit" className="btn btn-primary" disabled={isPending}>
          {isPending ? "Salvando…" : "Salvar configurações"}
        </button>
      </div>
    </form>
  );
}
