"use client";

// "Exportar catálogo" (v1.17.0): filtros simples, modo de preço, capa/sumário e
// layout, com prévia instantânea de quantos produtos entram (visibilidade do status).
// Compartilhar: Baixar PDF, Enviar no WhatsApp (Web Share de arquivo no celular,
// wa.me + download no desktop) e "link leve" para catálogos grandes.

import { useEffect, useMemo, useRef, useState } from "react";
import {
  catalogPreview,
  catalogQuery,
  catalogShareMessage,
  LARGE_CATALOG,
  LAYOUTS,
  PRICE_MODES,
} from "@/lib/catalog-export";
import { normalizeBrazilPhone } from "@/lib/whatsapp";
import { createCatalogShareLink } from "./actions";

function formatSize(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function canShareFiles() {
  try {
    const coarse = window.matchMedia?.("(pointer: coarse)").matches;
    const probe = new File([new Blob(["%PDF"], { type: "application/pdf" })], "teste.pdf", { type: "application/pdf" });
    return Boolean(coarse && navigator.canShare?.({ files: [probe] }));
  } catch {
    return false;
  }
}

function fileNameFrom(response, fallback) {
  const match = /filename="([^"]+)"/.exec(response.headers.get("content-disposition") || "");
  return match?.[1] || fallback;
}

function saveBlob(file) {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export default function CatalogExportForm({ companyName, products, categories, clients, hasWhatsapp, hasLogo }) {
  const [allCategories, setAllCategories] = useState(true);
  const [selected, setSelected] = useState([]);
  const [inStockOnly, setInStockOnly] = useState(false);
  const [priceMode, setPriceMode] = useState("padrao");
  const [clientId, setClientId] = useState("");
  const [cover, setCover] = useState(true);
  const [toc, setToc] = useState(true);
  const [layout, setLayout] = useState("grade");

  const [status, setStatus] = useState(""); // texto de andamento
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [shareMode, setShareMode] = useState(false);
  const [readyFile, setReadyFile] = useState(null); // PDF pronto para compartilhar (celular)
  const [link, setLink] = useState("");
  const [copied, setCopied] = useState(false);
  const categoriesRef = useRef(null);

  useEffect(() => setShareMode(canShareFiles()), []);

  const options = useMemo(
    () => ({
      categories: allCategories ? [] : selected,
      inStockOnly,
      priceMode,
      clientId: priceMode === "cliente" ? Number(clientId) || null : null,
      cover,
      toc,
      layout,
    }),
    [allCategories, selected, inStockOnly, priceMode, clientId, cover, toc, layout],
  );
  const preview = useMemo(() => catalogPreview(products, options), [products, options]);
  const query = useMemo(() => catalogQuery(options), [options]);
  const pdfUrl = `/catalogo/exportar/pdf?${query}`;
  const client = clients.find((c) => String(c.id) === String(clientId)) ?? null;

  // Qualquer mudança de filtro invalida o PDF/link já gerados.
  useEffect(() => {
    setReadyFile(null);
    setLink("");
    setCopied(false);
    setError("");
    setStatus("");
  }, [query]);

  const missingClient = priceMode === "cliente" && !client;
  const missingCategories = !allCategories && selected.length === 0;
  const blocked = preview.count === 0 || missingClient || missingCategories || preview.tooLarge;
  const message = (url = "") =>
    catalogShareMessage({ companyName, count: preview.count, clientName: client?.name ?? "", priceMode, url });
  const waUrl = (text) => {
    const phone = priceMode === "cliente" ? normalizeBrazilPhone(client?.phone) : null;
    return `${phone ? `https://wa.me/${phone}` : "https://wa.me/"}?text=${encodeURIComponent(text)}`;
  };

  function toggleCategory(name) {
    setSelected((current) => (current.includes(name) ? current.filter((n) => n !== name) : [...current, name]));
  }

  async function fetchPdf() {
    setError("");
    setBusy(true);
    setStatus(`Gerando PDF com ${preview.count} ${preview.count === 1 ? "produto" : "produtos"}…`);
    try {
      const response = await fetch(pdfUrl, { credentials: "same-origin" });
      if (!response.ok) {
        const reason = await response.text().catch(() => "");
        throw new Error(reason || "Não foi possível gerar o PDF.");
      }
      const blob = await response.blob();
      const file = new File([blob], fileNameFrom(response, "catalogo.pdf"), { type: "application/pdf" });
      setStatus(`PDF pronto · ${formatSize(file.size)}`);
      return file;
    } catch (err) {
      setStatus("");
      setError(err?.message || "Não foi possível gerar o PDF. Tente novamente.");
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function download() {
    const file = await fetchPdf();
    if (file) saveBlob(file);
  }

  async function sendWhatsApp() {
    if (shareMode) {
      // Celular: 1º toque gera o arquivo; 2º toque compartilha (o navegador exige o gesto).
      if (readyFile) {
        try {
          await navigator.share({ files: [readyFile], title: readyFile.name, text: message() });
        } catch (err) {
          if (err?.name !== "AbortError") setError("O compartilhamento falhou. Use Baixar PDF ou o link leve.");
        }
        return;
      }
      const file = await fetchPdf();
      if (file) setReadyFile(file);
      return;
    }
    // Desktop: abre o WhatsApp no mesmo clique (sem bloqueio de pop-up) e baixa o PDF.
    const opened = window.open(waUrl(message()), "_blank");
    if (opened) opened.opener = null;
    const file = await fetchPdf();
    if (file) {
      saveBlob(file);
      setStatus(`PDF baixado (${formatSize(file.size)}). Anexe o arquivo na conversa do WhatsApp que abriu.`);
    }
  }

  async function makeLink() {
    setError("");
    setBusy(true);
    setStatus("Gerando link leve…");
    try {
      const result = await createCatalogShareLink({
        cat: options.categories,
        estoque: inStockOnly ? "1" : "0",
        preco: priceMode,
        cliente: options.clientId ?? "",
        capa: cover ? "1" : "0",
        sumario: toc ? "1" : "0",
        layout,
      });
      if (!result.ok) {
        setStatus("");
        setError(result.error);
        return;
      }
      setLink(`${window.location.origin}${result.path}`);
      setStatus("Link leve pronto · válido por 30 dias, sempre com os preços atuais.");
    } catch {
      setStatus("");
      setError("Não foi possível gerar o link agora. Tente novamente.");
    } finally {
      setBusy(false);
    }
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  async function sendLink() {
    const text = message(link);
    if (shareMode && navigator.share) {
      try {
        await navigator.share({ text });
        return;
      } catch (err) {
        if (err?.name === "AbortError") return;
      }
    }
    const opened = window.open(waUrl(text), "_blank");
    if (opened) opened.opener = null;
  }

  return (
    <div className="order-grid gf-catalog-export">
      <section className="card stack">
        <h2>Produtos</h2>

        <fieldset className="gf-fieldset" ref={categoriesRef}>
          <legend>Categorias</legend>
          <div className="gf-terms-chips" role="group" aria-label="Categorias do catálogo">
            <button
              type="button"
              className={`gf-term-chip${allCategories ? " is-active" : ""}`}
              aria-pressed={allCategories}
              onClick={() => setAllCategories(true)}
            >
              Todas ({inStockOnly ? categories.reduce((s, c) => s + c.inStock, 0) : products.length})
            </button>
            {categories.map((category) => {
              const active = !allCategories && selected.includes(category.name);
              const count = inStockOnly ? category.inStock : category.total;
              return (
                <button
                  key={category.name}
                  type="button"
                  className={`gf-term-chip${active ? " is-active" : ""}`}
                  aria-pressed={active}
                  onClick={() => {
                    setAllCategories(false);
                    toggleCategory(category.name);
                  }}
                >
                  {category.name} ({count})
                </button>
              );
            })}
          </div>
        </fieldset>

        <label className="field checkbox">
          <input type="checkbox" checked={inStockOnly} onChange={(e) => setInStockOnly(e.target.checked)} />
          <span>Apenas produtos em estoque</span>
        </label>

        <fieldset className="gf-fieldset">
          <legend>Preço</legend>
          <div className="gf-radio-list">
            {Object.entries(PRICE_MODES).map(([key, label]) => (
              <label key={key} className="field checkbox">
                <input type="radio" name="preco" value={key} checked={priceMode === key} onChange={() => setPriceMode(key)} />
                <span>{label}</span>
              </label>
            ))}
          </div>
          {priceMode === "cliente" && (
            <label className="field">
              <span>Cliente da tabela de preço</span>
              <select value={clientId} onChange={(e) => setClientId(e.target.value)}>
                <option value="">Escolha o cliente…</option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <small className="muted">Usa os preços especiais e o desconto padrão do cliente.</small>
            </label>
          )}
        </fieldset>

        <fieldset className="gf-fieldset">
          <legend>Apresentação</legend>
          <label className="field checkbox">
            <input type="checkbox" checked={cover} onChange={(e) => setCover(e.target.checked)} />
            <span>Capa com logo e WhatsApp da empresa</span>
          </label>
          {cover && (!hasLogo || !hasWhatsapp) && (
            <small className="muted">
              {!hasLogo && !hasWhatsapp ? "Sem logo e sem WhatsApp cadastrados" : !hasLogo ? "Sem logo cadastrada" : "Sem WhatsApp cadastrado"}
              : complete em <a href="/conta?secao=empresa" className="gf-inline-link">Configurações</a>.
            </small>
          )}
          <label className="field checkbox">
            <input type="checkbox" checked={toc} onChange={(e) => setToc(e.target.checked)} />
            <span>Sumário por categoria</span>
          </label>
          <div className="gf-terms-chips" role="radiogroup" aria-label="Layout">
            {Object.entries(LAYOUTS).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="radio"
                aria-checked={layout === key}
                className={`gf-term-chip${layout === key ? " is-active" : ""}`}
                onClick={() => setLayout(key)}
              >
                {label}
              </button>
            ))}
          </div>
        </fieldset>
      </section>

      <aside className="card stack gf-catalog-summary">
        <h2>Prévia</h2>
        <div className="gf-catalog-count" aria-live="polite">
          <strong className="mono">{preview.count}</strong>
          <span>
            {preview.count === 1 ? "produto" : "produtos"} · {preview.categories}{" "}
            {preview.categories === 1 ? "categoria" : "categorias"}
            {preview.count > 0 ? ` · ~${preview.pages} ${preview.pages === 1 ? "página" : "páginas"}` : ""}
          </span>
        </div>

        {missingCategories && <p className="muted small">Escolha pelo menos uma categoria ou volte para “Todas”.</p>}
        {!missingCategories && preview.count === 0 && (
          <p className="muted small">Nenhum produto com esses filtros. Tire “Apenas em estoque” ou escolha outras categorias.</p>
        )}
        {missingClient && <p className="muted small">Escolha o cliente para usar a tabela de preço dele.</p>}
        {preview.tooLarge && (
          <p className="alert small">Catálogo grande demais para um PDF. Separe por categoria.</p>
        )}

        {preview.large && !preview.tooLarge && (
          <div className="gf-catalog-warning" role="note">
            <strong>Catálogo grande ({preview.count} itens, acima de {LARGE_CATALOG})</strong>
            <span className="small">
              O PDF pode ficar pesado para anexo no WhatsApp. Envie por categoria ou mande um link leve: o cliente abre o
              catálogo sem baixar anexo grande.
            </span>
            <span className="gf-ai-suggestion-actions">
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setAllCategories(false);
                  categoriesRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
                }}
              >
                Enviar por categoria
              </button>
              <button type="button" className="btn btn-sm btn-primary" onClick={makeLink} disabled={busy || blocked}>
                Gerar link leve
              </button>
            </span>
          </div>
        )}

        <div className="gf-share-group" role="group" aria-label="Compartilhar catálogo">
          <button type="button" className="btn" onClick={download} disabled={busy || blocked}>
            Baixar PDF
          </button>
          <button type="button" className="btn gf-wa-action" onClick={sendWhatsApp} disabled={busy || blocked}>
            {busy && !link ? "Gerando…" : readyFile ? `Compartilhar PDF (${formatSize(readyFile.size)})` : "Enviar no WhatsApp"}
          </button>
        </div>
        {!preview.large && !link && (
          <div className="gf-catalog-linkhint">
            <span className="muted small">Prefere mandar um link em vez do arquivo?</span>
            <button type="button" className="btn btn-sm" onClick={makeLink} disabled={busy || blocked}>
              Gerar link leve
            </button>
          </div>
        )}

        {link && (
          <div className="stack-tight">
            <input className="mono" value={link} readOnly aria-label="Link leve do catálogo" onFocus={(e) => e.target.select()} />
            <span className="gf-ai-suggestion-actions">
              <button type="button" className="btn btn-sm" onClick={copyLink}>
                {copied ? "Copiado!" : "Copiar link"}
              </button>
              <button type="button" className="btn btn-sm gf-wa-action" onClick={sendLink}>
                Enviar link no WhatsApp
              </button>
            </span>
          </div>
        )}

        {status && (
          <p className="muted small" role="status">
            {status}
          </p>
        )}
        {readyFile && shareMode && <p className="muted small">Toque de novo para escolher o WhatsApp.</p>}
        {error && <p className="alert small">{error}</p>}
        <p className="muted small">O custo dos produtos nunca entra no catálogo.</p>
      </aside>
    </div>
  );
}
