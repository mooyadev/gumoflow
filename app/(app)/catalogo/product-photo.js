"use client";

// Foto do produto com IA (v1.16.0) — usado no cadastro (mode="create") e na edição
// (mode="edit"). Fluxo: escolher/tirar a foto → "Padronizar foto com IA" →
// etapas "Removendo fundo…" → "Lendo embalagem…" → prévia Antes vs. Depois →
// aprovar a padronizada ou manter a original. Nada é gravado antes da escolha.
//
// Sugestões da embalagem vão para os campos do formulário `targetFormId`:
// campo vazio é preenchido; campo já preenchido só muda com "Usar sugestão".
// Tudo é texto simples em inputs (o servidor já limpa qualquer Markdown).

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { planSuggestions } from "@/lib/product-ai-text";
import { removeProductPhoto, saveProductPhoto } from "./actions";

const MAX_SIDE = 1024;
const MAX_BYTES = 900_000; // abaixo do limite de 1 MB das Server Actions

const STEPS = [
  { key: "fundo", label: "Removendo fundo…", done: "Fundo branco 1:1 pronto" },
  { key: "embalagem", label: "Lendo embalagem…", done: "Embalagem lida" },
];

function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

/**
 * Reduz para no máximo 1024px e gera JPEG otimizado (≤ 900 KB). Com `square`, centraliza
 * a imagem num quadro 1:1 com fundo #FFFFFF (garante o padrão estúdio mesmo se a IA
 * devolver outra proporção). JPEG porque o PDF comercial não embute WebP.
 */
async function optimizePhoto(source, { square = false } = {}) {
  const bitmap = await createImageBitmap(source);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const side = Math.max(width, height);

  const canvas = document.createElement("canvas");
  canvas.width = square ? side : width;
  canvas.height = square ? side : height;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
  bitmap.close?.();

  let blob = null;
  for (const quality of [0.86, 0.8, 0.72, 0.64, 0.56]) {
    blob = await canvasToBlob(canvas, "image/jpeg", quality);
    if (blob && blob.size <= MAX_BYTES) break;
  }
  if (!blob) throw new Error("Sem imagem.");
  return new File([blob], square ? "foto-estudio.jpg" : "foto.jpg", { type: "image/jpeg" });
}

async function postPhoto(url, { file, productId }) {
  const form = new FormData();
  if (file) form.set("photo", file);
  else form.set("productId", String(productId));
  let response;
  try {
    response = await fetch(url, { method: "POST", body: form });
  } catch {
    return { ok: false, error: "Sem conexão com o servidor. Seu rascunho foi mantido.", retryable: true };
  }
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok || !payload?.ok) {
    return {
      ok: false,
      error: payload?.error || "Não foi possível processar a foto agora. Seu rascunho foi mantido.",
      retryable: payload ? Boolean(payload.retryable) : true,
    };
  }
  return payload;
}

function formField(formId, name) {
  const form = formId ? document.getElementById(formId) : null;
  const field = form?.elements?.namedItem(name);
  return field && "value" in field ? field : null;
}

function readFormValues(formId) {
  const values = {};
  for (const name of ["name", "descricao", "marca", "unit", "caracteristicas"]) {
    values[name] = formField(formId, name)?.value ?? "";
  }
  return values;
}

function writeFormValue(formId, name, value) {
  const field = formField(formId, name);
  if (!field) return false;
  field.value = value;
  field.closest("details")?.setAttribute("open", "");
  field.dispatchEvent(new Event("input", { bubbles: true }));
  return true;
}

function StepList({ steps }) {
  return (
    <ol className="gf-ai-steps" aria-live="polite">
      {STEPS.map((step) => {
        const status = steps[step.key] ?? "idle";
        return (
          <li key={step.key} className={`gf-ai-step is-${status}`}>
            <span className="gf-ai-step-dot" aria-hidden="true" />
            <span>
              {status === "done" ? step.done : status === "error" ? `${step.label.replace("…", "")}: falhou` : step.label}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

export default function ProductPhotoForm({
  mode = "edit",
  id = null,
  hasPhoto = false,
  currentPhotoUrl = "",
  targetFormId = "",
}) {
  const router = useRouter();
  const pickerRef = useRef(null);
  const attachRef = useRef(null);
  const [pending, startTransition] = useTransition();
  const [running, setRunning] = useState(false);
  const [source, setSource] = useState(null); // { file, url } — foto nova (rascunho)
  const [steps, setSteps] = useState({});
  const [studio, setStudio] = useState(null); // { file, url } — versão padronizada
  const [plan, setPlan] = useState([]);
  const [drafts, setDrafts] = useState({});
  const [failure, setFailure] = useState(null); // { step, error, retryable }
  const [choice, setChoice] = useState(""); // "studio" | "original" (cadastro)
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  // Libera as URLs temporárias quando a foto muda ou o componente sai.
  useEffect(() => () => source?.url && URL.revokeObjectURL(source.url), [source]);
  useEffect(() => () => studio?.url && URL.revokeObjectURL(studio.url), [studio]);

  const busy = pending || running;
  const originalUrl = source?.url || currentPhotoUrl;
  const canUseAi = Boolean(source || (mode === "edit" && hasPhoto));

  // Cadastro: a foto escolhida vai junto com o formulário (input file oculto).
  function attachToForm(file) {
    const input = attachRef.current;
    if (!input) return;
    const transfer = new DataTransfer();
    if (file) transfer.items.add(file);
    input.files = transfer.files;
  }

  function resetAi() {
    setSteps({});
    setStudio(null);
    setPlan([]);
    setDrafts({});
    setFailure(null);
    setChoice("");
  }

  async function onPick(event) {
    const chosen = event.target.files?.[0];
    if (pickerRef.current) pickerRef.current.value = "";
    if (!chosen) return;
    setMessage("");
    setError("");
    resetAi();
    try {
      const file = await optimizePhoto(chosen);
      setSource({ file, url: URL.createObjectURL(file) });
      if (mode === "create") {
        attachToForm(file);
        setChoice("original");
      }
    } catch {
      setError("Não foi possível usar esta imagem. Tente JPG ou PNG.");
    }
  }

  function applyExtraction(suggestions) {
    const next = planSuggestions(readFormValues(targetFormId), suggestions);
    const filled = [];
    for (const item of next) {
      if (item.action === "fill" && writeFormValue(targetFormId, item.field, item.value)) {
        item.action = "filled";
        filled.push(item.label.toLowerCase());
      }
    }
    setPlan(next);
    setDrafts(Object.fromEntries(next.map((item) => [item.field, item.value])));
    return filled;
  }

  async function runFrom(startStep) {
    setError("");
    setMessage("");
    setFailure(null);
    setRunning(true);
    const input = source ? { file: source.file } : { productId: id };
    try {
      if (startStep === "fundo") {
        setSteps({ fundo: "running", embalagem: "idle" });
        const result = await postPhoto("/api/produtos/padronizar-foto", input);
        if (!result.ok) {
          setSteps({ fundo: "error", embalagem: "idle" });
          setFailure({ step: "fundo", error: result.error, retryable: result.retryable });
          return;
        }
        const blob = await (await fetch(result.image)).blob();
        const file = await optimizePhoto(blob, { square: true });
        setStudio({ file, url: URL.createObjectURL(file) });
        setSteps({ fundo: "done", embalagem: "running" });
      } else {
        setSteps((current) => ({ ...current, embalagem: "running" }));
      }

      // Lê a embalagem na foto original (o rótulo é mais nítido antes do recorte).
      const read = await postPhoto("/api/produtos/ler-embalagem", input);
      if (!read.ok) {
        setSteps((current) => ({ ...current, embalagem: "error" }));
        setFailure({ step: "embalagem", error: read.error, retryable: read.retryable });
        return;
      }
      setSteps((current) => ({ ...current, embalagem: "done" }));
      const filled = applyExtraction(read.suggestions);
      if (filled.length) setMessage(`Preenchido pela IA: ${filled.join(", ")}. Revise antes de salvar.`);
    } catch {
      setFailure({ step: startStep, error: "Algo deu errado ao processar a foto. Seu rascunho foi mantido.", retryable: true });
      setSteps((current) => ({ ...current, [startStep]: "error" }));
    } finally {
      setRunning(false);
    }
  }

  function startAi() {
    if (!canUseAi) {
      pickerRef.current?.click();
      return;
    }
    resetAi();
    // Cadastro: até a pessoa escolher, a foto anexada continua sendo a original.
    if (mode === "create" && source) setChoice("original");
    runFrom("fundo");
  }

  function useSuggestion(item) {
    const value = String(drafts[item.field] ?? "").trim();
    if (!value) return;
    writeFormValue(targetFormId, item.field, value);
    setPlan((current) => current.map((p) => (p.field === item.field ? { ...p, action: "filled", value } : p)));
  }

  function keepCurrent(item) {
    setPlan((current) => current.map((p) => (p.field === item.field ? { ...p, action: "kept" } : p)));
  }

  function saveFile(file, okMessage) {
    setError("");
    setMessage("");
    startTransition(async () => {
      const data = new FormData();
      data.set("id", String(id));
      data.set("photo", file);
      const result = await saveProductPhoto(data);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      resetAi();
      setSource(null);
      setMessage(okMessage);
      router.refresh();
    });
  }

  function chooseStudio() {
    if (!studio) return;
    if (mode === "create") {
      attachToForm(studio.file);
      setChoice("studio");
      setMessage("Foto padronizada escolhida. Ela será salva ao criar o produto.");
      return;
    }
    saveFile(studio.file, "Foto padronizada salva.");
  }

  function chooseOriginal() {
    if (mode === "create") {
      attachToForm(source?.file ?? null);
      setChoice("original");
      setMessage("Foto original mantida. Ela será salva ao criar o produto.");
      return;
    }
    if (source?.file) saveFile(source.file, "Foto original salva.");
    else {
      resetAi();
      setMessage("Foto original mantida.");
    }
  }

  function removePhoto() {
    setError("");
    setMessage("");
    if (mode === "create") {
      resetAi();
      setSource(null);
      attachToForm(null);
      return;
    }
    startTransition(async () => {
      const data = new FormData();
      data.set("id", String(id));
      const result = await removeProductPhoto(data);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      resetAi();
      setSource(null);
      setMessage("Foto removida.");
      router.refresh();
    });
  }

  const showCompare = Boolean(steps.fundo) && steps.fundo !== "error";
  const pendingSuggestions = plan.filter((item) => item.action === "confirm");
  const appliedSuggestions = plan.filter((item) => item.action === "filled");

  return (
    <div className="photo-form gf-ai-photo">
      {mode === "create" && <input ref={attachRef} type="file" name="photo" hidden tabIndex={-1} aria-hidden="true" />}
      <input
        ref={pickerRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        onChange={onPick}
        hidden
        tabIndex={-1}
        aria-hidden="true"
      />

      <div className="gf-ai-photo-head">
        <span className="gf-ai-photo-thumb" aria-hidden={!originalUrl}>
          {originalUrl ? <img src={choice === "studio" && studio ? studio.url : originalUrl} alt="Foto do produto" /> : <span>Sem foto</span>}
        </span>
        <div className="gf-photo-actions">
          <button type="button" className="btn btn-sm" onClick={() => pickerRef.current?.click()} disabled={busy}>
            {originalUrl ? "Trocar foto" : "Enviar ou tirar foto"}
          </button>
          <button type="button" className="btn btn-sm gf-ai-btn" onClick={startAi} disabled={busy}>
            {running ? "Processando…" : "✨ Padronizar foto com IA"}
          </button>
          {mode === "edit" && source && !steps.fundo && (
            <button type="button" className="btn btn-sm btn-primary" onClick={() => saveFile(source.file, "Foto atualizada.")} disabled={busy}>
              Salvar esta foto
            </button>
          )}
          {(hasPhoto || source) && (
            <button type="button" className="btn btn-sm btn-ghost" onClick={removePhoto} disabled={busy}>
              Remover foto
            </button>
          )}
        </div>
      </div>
      <span className="muted small">
        Fundo branco 1:1 com o rótulo preservado, e a IA sugere nome, marca, unidade e características. Cada etapa usa 1 crédito da cota de IA.
      </span>

      {Object.keys(steps).length > 0 && <StepList steps={steps} />}

      {failure && (
        <div className="alert small gf-ai-failure" role="alert">
          <span>{failure.error}</span>
          <span className="gf-ai-failure-actions">
            {failure.retryable && (
              <button type="button" className="btn btn-sm" onClick={() => runFrom(failure.step)} disabled={busy}>
                Tentar novamente
              </button>
            )}
            {failure.step === "embalagem" && (
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setFailure(null)} disabled={busy}>
                Pular leitura
              </button>
            )}
          </span>
        </div>
      )}

      {showCompare && (
        <div className="gf-ai-compare" role="region" aria-label="Prévia Antes vs. Depois">
          <div className="gf-ai-grid">
            <figure className="gf-ai-figure">
              <figcaption>Antes</figcaption>
              {originalUrl ? <img src={originalUrl} alt="Foto original do produto" /> : <div className="gf-ai-skeleton" />}
            </figure>
            <figure className="gf-ai-figure is-studio">
              <figcaption>Depois · fundo #FFFFFF 1:1</figcaption>
              {studio ? (
                <img src={studio.url} alt="Foto padronizada com IA" />
              ) : (
                <div className="gf-ai-skeleton" aria-label="Gerando foto de estúdio" />
              )}
            </figure>
          </div>
          {studio && (
            <div className="gf-ai-compare-actions">
              <button
                type="button"
                className={`btn btn-sm${choice === "studio" ? " btn-primary" : ""}`}
                onClick={chooseStudio}
                disabled={busy}
                aria-pressed={mode === "create" ? choice === "studio" : undefined}
              >
                {mode === "create" ? "Usar padronizada" : "Aprovar e salvar padronizada"}
              </button>
              <button
                type="button"
                className={`btn btn-sm${choice === "original" && mode === "create" ? " btn-primary" : ""}`}
                onClick={chooseOriginal}
                disabled={busy}
                aria-pressed={mode === "create" ? choice === "original" : undefined}
              >
                Manter original
              </button>
            </div>
          )}
        </div>
      )}

      {(pendingSuggestions.length > 0 || appliedSuggestions.length > 0) && (
        <div className="gf-ai-suggestions" role="region" aria-label="Sugestões da embalagem">
          <strong className="small">Sugestões da embalagem</strong>
          {pendingSuggestions.map((item) => (
            <div key={item.field} className="gf-ai-suggestion">
              <span className="small">
                <strong>{item.label}</strong> já preenchido: <em>{item.current}</em>
              </span>
              {item.field === "descricao" || item.field === "caracteristicas" ? (
                <textarea
                  rows={item.field === "caracteristicas" ? 4 : 2}
                  value={drafts[item.field] ?? ""}
                  onChange={(event) => setDrafts((d) => ({ ...d, [item.field]: event.target.value }))}
                  aria-label={`Sugestão para ${item.label}`}
                />
              ) : (
                <input
                  value={drafts[item.field] ?? ""}
                  onChange={(event) => setDrafts((d) => ({ ...d, [item.field]: event.target.value }))}
                  aria-label={`Sugestão para ${item.label}`}
                />
              )}
              <span className="gf-ai-suggestion-actions">
                <button type="button" className="btn btn-sm" onClick={() => useSuggestion(item)}>
                  Usar sugestão
                </button>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => keepCurrent(item)}>
                  Manter atual
                </button>
              </span>
            </div>
          ))}
          {appliedSuggestions.length > 0 && (
            <span className="muted small">
              Aplicado: {appliedSuggestions.map((item) => item.label).join(", ")}. Você pode editar nos campos.
            </span>
          )}
        </div>
      )}

      {error && <p className="alert small" style={{ margin: 0 }}>{error}</p>}
      {message && <p className="small strong">{message}</p>}
    </div>
  );
}
