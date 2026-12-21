"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  cleanCnpj,
  formatCnpj,
  formatCpfOrCnpj,
  isValidCnpj,
  planCnpjAutofill,
  situacaoLabel,
  situacaoTone,
} from "@/lib/cnpj-format";

const DEBOUNCE_MS = 450;
const SOURCE_LABELS = { brasilapi: "BrasilAPI", minhareceita: "Minha Receita", cnpjws: "CNPJ.ws" };

/**
 * Campo de CNPJ com máscara, botão "Buscar CNPJ" e busca automática (debounce) ao
 * completar 14 dígitos válidos. A consulta passa sempre pelo backend próprio
 * (GET /api/cnpj/[cnpj]), nunca direto do navegador.
 *
 * - Preenche só os campos vazios; o que a pessoa já digitou só muda se ela clicar em
 *   "Atualizar com os dados da Receita".
 * - Falha/indisponibilidade mostra um aviso suave e nada fica travado.
 *
 * Formulários não controlados: os campos são lidos/escritos pelo atributo `name`
 * dentro do mesmo <form>. Formulários controlados: passe `readValues` e `applyValues`.
 *
 * Contato da Receita (`email_sugerido` / `telefone_sugerido`): com `contactFields`
 * ({ email: "campo", phone: "campo" }) aparece como sugestão com o aviso "Dados da Receita —
 * confirme se não é o contato do contador." e o botão "Usar este contato" — nunca é
 * autopreenchido.
 *
 * Google Maps (`googlePlaces`): botão secundário "Buscar telefone comercial (Google Maps)",
 * só sob demanda, via POST /api/cnpj/[cnpj]/google-places. O resultado fica apenas no estado
 * desta tela (não é gravado nem copiado para o formulário automaticamente) e sempre exibe
 * "Fonte: Google Maps" abaixo.
 *
 * Props: id, name, defaultValue | value + onValueChange, allowCpf (campo CPF/CNPJ),
 * buildFields(data) → { campo: valor }, fieldLabels, readValues, applyValues,
 * contactFields, googlePlaces, inputClassName, placeholder, required, disabled.
 */
export function CnpjLookupField({
  id,
  name,
  defaultValue = "",
  value,
  onValueChange,
  allowCpf = false,
  buildFields,
  fieldLabels = {},
  readValues,
  applyValues,
  contactFields,
  googlePlaces = false,
  inputClassName = "",
  placeholder,
  required = false,
  disabled = false,
  ariaLabel,
}) {
  const autoId = useId();
  const inputId = id || `cnpj-${autoId}`;
  const noteId = `${inputId}-note`;
  const mask = allowCpf ? formatCpfOrCnpj : formatCnpj;
  const controlled = value !== undefined;
  const [inner, setInner] = useState(() => mask(defaultValue));
  const current = controlled ? mask(value) : inner;

  const [state, setState] = useState({ phase: "idle" });
  const [contactUsed, setContactUsed] = useState(false);
  const [places, setPlaces] = useState({ phase: "idle" });
  const [copied, setCopied] = useState(false);
  const placesAbortRef = useRef(null);
  const inputRef = useRef(null);
  const abortRef = useRef(null);
  const lastLookupRef = useRef(cleanCnpj(defaultValue || value || ""));
  const timerRef = useRef(null);
  const propsRef = useRef({ buildFields, readValues, applyValues, fieldLabels });
  propsRef.current = { buildFields, readValues, applyValues, fieldLabels };

  const readForm = useCallback((names) => {
    const { readValues: read } = propsRef.current;
    if (typeof read === "function") return read() || {};
    const form = inputRef.current?.form;
    const values = {};
    for (const fieldName of names) {
      const el = form?.elements?.namedItem(fieldName);
      if (el && "value" in el) values[fieldName] = el.value;
    }
    return values;
  }, []);

  const writeForm = useCallback((values) => {
    const { applyValues: apply } = propsRef.current;
    if (typeof apply === "function") {
      apply(values);
      return;
    }
    const form = inputRef.current?.form;
    for (const [fieldName, next] of Object.entries(values)) {
      const el = form?.elements?.namedItem(fieldName);
      if (!el || !("value" in el)) continue;
      if (el.tagName === "SELECT" && ![...el.options].some((o) => o.value === next || o.text === next)) continue;
      el.value = next;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }, []);

  const lookup = useCallback(
    async (rawDigits) => {
      const digits = cleanCnpj(rawDigits);
      if (digits.length !== 14 || !isValidCnpj(digits)) {
        setState({ phase: "invalid", message: "CNPJ inválido. Confira os 14 dígitos." });
        return;
      }
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      lastLookupRef.current = digits;
      placesAbortRef.current?.abort();
      setPlaces({ phase: "idle" });
      setContactUsed(false);
      setCopied(false);
      setState({ phase: "loading" });
      try {
        const res = await fetch(`/api/cnpj/${digits}`, {
          credentials: "same-origin",
          headers: { Accept: "application/json" },
          signal: controller.signal,
        });
        const payload = await res.json().catch(() => null);
        if (controller.signal.aborted) return;
        if (!res.ok || !payload?.ok) {
          const soft = res.status === 503 || res.status >= 500 || res.status === 401 || !payload;
          setState({
            phase: res.status === 404 ? "not_found" : soft ? "unavailable" : "invalid",
            message:
              payload?.error ||
              "Não foi possível consultar o CNPJ agora. Preencha os dados manualmente.",
          });
          return;
        }
        const data = payload.data;
        const suggestions = propsRef.current.buildFields?.(data) || {};
        const plan = planCnpjAutofill(readForm(Object.keys(suggestions)), suggestions);
        if (Object.keys(plan.fills).length > 0) writeForm(plan.fills);
        setState({
          phase: "found",
          data,
          filled: Object.keys(plan.fills),
          conflicts: plan.conflicts,
        });
      } catch (error) {
        if (error?.name === "AbortError") return;
        setState({
          phase: "unavailable",
          message: "Não foi possível consultar o CNPJ agora. Preencha os dados manualmente.",
        });
      }
    },
    [readForm, writeForm]
  );

  const searchPlaces = useCallback(async (rawDigits) => {
    const digits = cleanCnpj(rawDigits);
    if (digits.length !== 14) return;
    placesAbortRef.current?.abort();
    const controller = new AbortController();
    placesAbortRef.current = controller;
    setCopied(false);
    setPlaces({ phase: "loading" });
    try {
      const res = await fetch(`/api/cnpj/${digits}/google-places`, {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { Accept: "application/json" },
        signal: controller.signal,
      });
      const payload = await res.json().catch(() => null);
      if (controller.signal.aborted) return;
      if (!res.ok || !payload?.ok) {
        setPlaces({
          phase: res.status === 429 ? "limit" : "error",
          message: payload?.error || "Não foi possível buscar no Google Maps agora.",
        });
        return;
      }
      setPlaces({
        phase: payload.data?.telefone ? "found" : "empty",
        data: payload.data,
        attribution: payload.attribution || "Fonte: Google Maps",
        quota: payload.quota,
      });
    } catch (error) {
      if (error?.name === "AbortError") return;
      setPlaces({ phase: "error", message: "Não foi possível buscar no Google Maps agora." });
    }
  }, []);

  useEffect(() => () => {
    abortRef.current?.abort();
    placesAbortRef.current?.abort();
    clearTimeout(timerRef.current);
  }, []);

  const handleChange = (event) => {
    const next = mask(event.target.value);
    if (controlled) onValueChange?.(next);
    else setInner(next);
    const digits = cleanCnpj(next);
    clearTimeout(timerRef.current);
    if (digits.length < 14) {
      if (state.phase !== "idle" && state.phase !== "loading") setState({ phase: "idle" });
      if (places.phase !== "idle") {
        placesAbortRef.current?.abort();
        setPlaces({ phase: "idle" });
      }
      if (digits.length !== lastLookupRef.current.length) lastLookupRef.current = "";
      return;
    }
    if (!isValidCnpj(digits)) {
      setState({ phase: "invalid", message: "CNPJ inválido. Confira os 14 dígitos." });
      return;
    }
    if (digits === lastLookupRef.current) return;
    timerRef.current = setTimeout(() => lookup(digits), DEBOUNCE_MS);
  };

  const digits = cleanCnpj(current);
  const canSearch = digits.length === 14 && !disabled;
  const conflicts = state.phase === "found" ? Object.entries(state.conflicts || {}) : [];
  const contact =
    state.phase === "found" && contactFields
      ? buildContactSuggestion(state.data, contactFields)
      : null;

  return (
    <div className="cnpj-lookup">
      <div className="cnpj-lookup-row">
        <input
          ref={inputRef}
          id={inputId}
          name={name}
          className={`cnpj-lookup-input mono ${inputClassName}`.trim()}
          inputMode="numeric"
          autoComplete="off"
          placeholder={placeholder || (allowCpf ? "000.000.000-00 ou 00.000.000/0000-00" : "00.000.000/0000-00")}
          value={current}
          onChange={handleChange}
          required={required}
          disabled={disabled}
          aria-label={ariaLabel}
          aria-describedby={state.phase !== "idle" ? noteId : undefined}
          aria-invalid={state.phase === "invalid" || undefined}
        />
        <button
          type="button"
          className="cnpj-lookup-btn"
          onClick={() => {
            clearTimeout(timerRef.current);
            lookup(digits);
          }}
          disabled={!canSearch || state.phase === "loading"}
          title={allowCpf ? "Busca automática só para CNPJ (14 dígitos)" : "Buscar dados na Receita Federal"}
        >
          {state.phase === "loading" ? <span className="cnpj-spinner" aria-hidden="true" /> : null}
          <span>{state.phase === "loading" ? "Buscando…" : "Buscar CNPJ"}</span>
        </button>
      </div>

      {state.phase !== "idle" && (
        <div id={noteId} className={`cnpj-lookup-note is-${state.phase}`} role="status" aria-live="polite">
          {state.phase === "loading" && <span>Consultando a Receita Federal…</span>}
          {state.phase === "found" && (
            <>
              <span className={`cnpj-badge cnpj-badge--${situacaoTone(state.data.situacao_cadastral)}`}>
                {situacaoLabel(state.data.situacao_cadastral)}
              </span>
              <span className="cnpj-lookup-text">
                {state.data.razao_social}
                {state.filled.length > 0
                  ? ` · ${state.filled.length} campo(s) preenchido(s)`
                  : conflicts.length === 0
                  ? " · dados já conferem"
                  : ""}
                <small> · fonte: {SOURCE_LABELS[state.data.source] || state.data.source}</small>
              </span>
              {situacaoTone(state.data.situacao_cadastral) !== "ok" &&
                situacaoTone(state.data.situacao_cadastral) !== "neutral" && (
                  <span className="cnpj-lookup-warning">
                    Atenção: este CNPJ não está ativo na Receita Federal.
                  </span>
                )}
              {conflicts.length > 0 && (
                <span className="cnpj-lookup-conflicts">
                  <span>
                    Você já preencheu{" "}
                    {conflicts.map(([field]) => fieldLabels[field] || field).join(", ")}.
                  </span>
                  <button
                    type="button"
                    className="cnpj-lookup-apply"
                    onClick={() => {
                      writeForm(Object.fromEntries(conflicts));
                      setState((prev) => ({
                        ...prev,
                        filled: [...prev.filled, ...conflicts.map(([field]) => field)],
                        conflicts: {},
                      }));
                    }}
                  >
                    Atualizar com os dados da Receita
                  </button>
                </span>
              )}
            </>
          )}
          {(state.phase === "invalid" || state.phase === "not_found" || state.phase === "unavailable") && (
            <span>{state.message}</span>
          )}
        </div>
      )}

      {contact && (
        <div className="cnpj-contact-suggestion">
          <span className="cnpj-contact-values mono">
            {[contact.values.email, contact.values.phone].filter(Boolean).join(" · ")}
          </span>
          <small className="cnpj-contact-hint">Dados da Receita — confirme se não é o contato do contador.</small>
          <button
            type="button"
            className="cnpj-lookup-apply"
            disabled={contactUsed}
            onClick={() => {
              writeForm(contact.fill);
              setContactUsed(true);
            }}
          >
            {contactUsed ? "Contato aplicado" : "Usar este contato"}
          </button>
        </div>
      )}

      {googlePlaces && state.phase === "found" && (
        <div className="cnpj-places">
          <button
            type="button"
            className="cnpj-places-btn"
            onClick={() => searchPlaces(digits)}
            disabled={places.phase === "loading" || places.phase === "limit"}
          >
            {places.phase === "loading" ? <span className="cnpj-spinner" aria-hidden="true" /> : null}
            <span>{places.phase === "loading" ? "Buscando no Google Maps…" : "Buscar telefone comercial (Google Maps)"}</span>
          </button>
          {places.phase !== "idle" && places.phase !== "loading" && (
            <div className={`cnpj-places-result is-${places.phase}`} role="status" aria-live="polite">
              {places.phase === "found" && (
                <>
                  <span className="cnpj-places-name">{places.data.nome}</span>
                  <span className="cnpj-places-phone mono">
                    <a href={`tel:${String(places.data.telefone_internacional || places.data.telefone).replace(/[^\d+]/g, "")}`}>
                      {places.data.telefone}
                    </a>
                    <button
                      type="button"
                      className="cnpj-lookup-apply"
                      onClick={() => {
                        navigator.clipboard?.writeText(places.data.telefone).then(
                          () => setCopied(true),
                          () => setCopied(false)
                        );
                      }}
                    >
                      {copied ? "Copiado" : "Copiar"}
                    </button>
                  </span>
                  {places.data.endereco && <small>{places.data.endereco}</small>}
                </>
              )}
              {places.phase === "empty" && <span>Nenhum telefone comercial encontrado no Google Maps.</span>}
              {(places.phase === "error" || places.phase === "limit") && <span>{places.message}</span>}
              {(places.phase === "found" || places.phase === "empty") && (
                <small className="cnpj-places-attribution">
                  {places.data?.google_maps_uri ? (
                    <a href={places.data.google_maps_uri} target="_blank" rel="noopener noreferrer">
                      {places.attribution}
                    </a>
                  ) : (
                    places.attribution
                  )}
                </small>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Sugestão de contato da Receita (`email_sugerido`/`telefone_sugerido`, com fallback para
 * `email`/`telefone` de respostas em cache anteriores). Retorna null sem dados.
 */
function buildContactSuggestion(data, contactFields) {
  const values = {
    email: String(data?.email_sugerido ?? data?.email ?? "").trim(),
    phone: String(data?.telefone_sugerido ?? data?.telefone ?? "").trim(),
  };
  const fill = {};
  if (values.email && contactFields.email) fill[contactFields.email] = values.email;
  if (values.phone && contactFields.phone) fill[contactFields.phone] = values.phone;
  return Object.keys(fill).length > 0 ? { values, fill } : null;
}
