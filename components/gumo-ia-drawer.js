"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import { parseMarkdownBlocks } from "@/lib/markdown";
import { CheckIcon, CloseIcon } from "@/components/icons";

const QUICK_CHIPS = [
  {
    label: "Resumo de vendas do mês",
    needsRevenue: true,
    prompt:
      "Faça um resumo objetivo das vendas deste mês e dos últimos 30 dias da minha empresa, destacando faturamento, ticket médio, conversão e principais clientes/produtos.",
  },
  {
    label: "Alertas de estoque baixo",
    prompt:
      "Liste os produtos com estoque baixo ou zerado que precisam de reposição urgente, ordenados por prioridade.",
  },
  {
    label: "Pedidos pendentes ou atrasados",
    prompt:
      "Quais pedidos ou orçamentos estão pendentes, abertos ou aguardando ação há mais tempo? Sugira o próximo passo para cada um.",
  },
  {
    label: "Mensagem de cobrança pro WhatsApp",
    prompt:
      "Escreva uma mensagem educada e profissional pronta para copiar e colar no WhatsApp para cobrar/confirmar o pagamento de um pedido pendente (use os dados reais dos pedidos em aberto se houver).",
  },
];

/**
 * Marca oficial da Gumô IA (idêntica ao BrandIconGumoIA do Gumô Núcleo):
 * ícone "G" modular em currentColor, peça em L de 90° em #7C3AED no canto
 * inferior direito e estrela diamante de 4 pontas centralizada com gradiente
 * #7C3AED -> #06B6D4.
 */
export function GumoIaMark({ size = 22 }) {
  const starGradId = useId();
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 36 36"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      style={{ flexShrink: 0 }}
    >
      <defs>
        <linearGradient id={starGradId} x1="11.8" y1="11.8" x2="23.2" y2="23.2" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#7C3AED" />
          <stop offset="100%" stopColor="#06B6D4" />
        </linearGradient>
      </defs>
      {/* Arco modular superior/esquerdo/inferior formando o G em tinta principal */}
      <path
        d="M27.6 10.4A12.5 12.5 0 1 0 22.8 29.5"
        stroke="currentColor"
        strokeWidth="3.2"
        strokeLinecap="round"
      />
      {/* Peça modular em L de 90° (Violeta Royal #7C3AED) fechando o G */}
      <path
        d="M20 18.2H29.5V25.2C29.5 27.6 27.6 29.5 25.2 29.5H23.8"
        stroke="#7C3AED"
        strokeWidth="3.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Estrela diamante de 4 pontas nítida no miolo do G (#7C3AED -> #06B6D4) */}
      <path
        d="M17.5 11.8L18.85 16.15L23.2 17.5L18.85 18.85L17.5 23.2L16.15 18.85L11.8 17.5L16.15 16.15L17.5 11.8Z"
        fill={`url(#${starGradId})`}
      />
    </svg>
  );
}

function renderInlineTokens(tokens, keyPrefix) {
  return tokens.map((tok, idx) => {
    const key = `${keyPrefix}-${idx}`;
    switch (tok.type) {
      case "code":
        return (
          <code key={key} className="gf-md-code">
            {tok.text}
          </code>
        );
      case "link":
        return (
          <a
            key={key}
            href={tok.href}
            target="_blank"
            rel="noopener noreferrer"
            className="gf-md-link"
          >
            {tok.label}
          </a>
        );
      case "bold_italic":
        return (
          <strong key={key}>
            <em>{renderInlineTokens(tok.children || [], `${key}-bi`)}</em>
          </strong>
        );
      case "bold":
        return (
          <strong key={key} className="gf-md-strong">
            {renderInlineTokens(tok.children || [], `${key}-b`)}
          </strong>
        );
      case "italic":
        return (
          <em key={key}>
            {renderInlineTokens(tok.children || [], `${key}-i`)}
          </em>
        );
      case "text":
      default:
        return <span key={key}>{tok.text}</span>;
    }
  });
}

/**
 * Renderizador seguro de Markdown em React (elementos React puros, sem HTML cru).
 */
export function MarkdownContent({ text }) {
  const blocks = parseMarkdownBlocks(text);
  if (blocks.length === 0) return null;

  return (
    <div className="gf-md-root">
      {blocks.map((block, idx) => {
        const key = `md-${idx}`;
        switch (block.type) {
          case "heading": {
            const content = renderInlineTokens(block.tokens, `${key}-h`);
            if (block.level <= 2) {
              return (
                <h2 key={key} className="gf-md-h2">
                  {content}
                </h2>
              );
            }
            if (block.level === 3) {
              return (
                <h3 key={key} className="gf-md-h3">
                  {content}
                </h3>
              );
            }
            return (
              <h4 key={key} className="gf-md-h4">
                {content}
              </h4>
            );
          }
          case "code_block":
            return (
              <pre key={key} className="gf-md-pre">
                <code>{block.code}</code>
              </pre>
            );
          case "hr":
            return <hr key={key} className="gf-md-hr" />;
          case "blockquote":
            return (
              <blockquote key={key} className="gf-md-quote">
                {block.lines.map((lineTokens, li) => (
                  <p key={`${key}-q-${li}`}>
                    {renderInlineTokens(lineTokens, `${key}-q-${li}`)}
                  </p>
                ))}
              </blockquote>
            );
          case "ul":
            return (
              <ul key={key} className="gf-md-list">
                {block.items.map((itemTokens, li) => (
                  <li key={`${key}-ul-${li}`}>
                    {renderInlineTokens(itemTokens, `${key}-ul-${li}`)}
                  </li>
                ))}
              </ul>
            );
          case "ol":
            return (
              <ol key={key} className="gf-md-list is-ordered">
                {block.items.map((itemTokens, li) => (
                  <li key={`${key}-ol-${li}`}>
                    {renderInlineTokens(itemTokens, `${key}-ol-${li}`)}
                  </li>
                ))}
              </ol>
            );
          case "paragraph":
          default:
            return (
              <p key={key} className="gf-md-p">
                {(block.lines || []).map((lineTokens, li) => (
                  <span key={`${key}-p-${li}`}>
                    {li > 0 && <br />}
                    {renderInlineTokens(lineTokens, `${key}-p-${li}`)}
                  </span>
                ))}
              </p>
            );
        }
      })}
    </div>
  );
}

export function GumoIADrawer({ companyName = "Minha empresa", showRevenue = false }) {
  const pathname = usePathname() || "/pedidos";
  const [open, setOpen] = useState(false);
  const [statusLoading, setStatusLoading] = useState(false);
  const [configured, setConfigured] = useState(true);
  const [enabled, setEnabled] = useState(true);
  const [modelName, setModelName] = useState("gemini-4-hydrogen");
  const [usedThisMonth, setUsedThisMonth] = useState(0);
  const [monthlyLimit, setMonthlyLimit] = useState(200);

  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [copiedIndex, setCopiedIndex] = useState(-1);
  const endRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;

    let cancelled = false;
    setStatusLoading(true);
    fetch("/api/ai/chat", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data) return;
        if (typeof data.configured === "boolean") setConfigured(data.configured);
        if (typeof data.enabled === "boolean") setEnabled(data.enabled);
        if (data.model) setModelName(data.model);
        if (typeof data.usedThisMonth === "number") setUsedThisMonth(data.usedThisMonth);
        if (typeof data.monthlyLimit === "number") setMonthlyLimit(data.monthlyLimit);
      })
      .catch(() => {
        // mantém estado atual
      })
      .finally(() => {
        if (!cancelled) setStatusLoading(false);
      });

    const onKeyDown = (event) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    // Trava a rolagem da página de fundo enquanto o painel está aberto.
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      cancelled = true;
      window.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [open]);

  useEffect(() => {
    if (open && endRef.current) {
      endRef.current.scrollIntoView({ behavior: "smooth", block: "end" });
    }
  }, [messages, sending, open]);

  const quotaReached = monthlyLimit > 0 && usedThisMonth >= monthlyLimit;
  const quotaPct = monthlyLimit > 0 ? Math.min(100, Math.round((usedThisMonth / monthlyLimit) * 100)) : 0;

  const copyReply = async (idx, text) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedIndex(idx);
      setTimeout(() => {
        setCopiedIndex((prev) => (prev === idx ? -1 : prev));
      }, 1800);
    } catch {
      // ignora erro de clipboard
    }
  };

  const sendMessage = async (overrideText) => {
    const messageText = String(overrideText ?? input).trim();
    if (!messageText || sending || !enabled || quotaReached) return;

    const historySnapshot = messages.slice(-12).map((m) => ({
      role: m.role,
      text: m.text,
    }));

    setInput("");
    setError("");
    setMessages((prev) => [...prev, { role: "user", text: messageText }]);
    setSending(true);

    try {
      const res = await fetch("/api/ai/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: messageText,
          history: historySnapshot,
          pathname,
        }),
      });
      const data = await res.json();

      if (typeof data?.configured === "boolean") setConfigured(data.configured);
      if (typeof data?.enabled === "boolean") setEnabled(data.enabled);
      if (data?.model) setModelName(data.model);
      if (typeof data?.usedThisMonth === "number") setUsedThisMonth(data.usedThisMonth);
      if (typeof data?.monthlyLimit === "number") setMonthlyLimit(data.monthlyLimit);

      if (!res.ok) {
        setError(data?.error || "Não foi possível obter resposta da Gumô IA.");
      } else {
        setMessages((prev) => [
          ...prev,
          {
            role: "assistant",
            text: data.reply || "Sem resposta retornada.",
            model: data.model || modelName,
          },
        ]);
      }
    } catch {
      setError("Falha de conexão ao consultar a Gumô IA. Tente novamente.");
    } finally {
      setSending(false);
    }
  };

  return (
    <>
      <button
        type="button"
        className="gf-ia-trigger"
        data-tour="gumo-ia"
        onClick={() => setOpen(true)}
        aria-label="Abrir co-piloto Gumô IA"
        aria-expanded={open}
      >
        <span className="gf-ia-trigger-icon">
          <GumoIaMark size={20} />
        </span>
        <span className="gf-ia-trigger-label gf-ia-wordmark">
          <span>Gumô</span>
          <span className="gf-ia-wordmark-accent">IA</span>
        </span>
      </button>

      {open &&
        // Portal para #gf-app-root: a topbar mobile usa backdrop-filter, que vira o
        // "containing block" de position: fixed e achatava o painel na altura da
        // topbar. Fora dela o painel ocupa a viewport e mantém as variáveis de tema.
        createPortal(
        <>
          <div
            className="gf-ia-backdrop"
            onClick={() => setOpen(false)}
            aria-hidden="true"
          />
          <aside
            className="gf-ia-drawer"
            role="dialog"
            aria-modal="true"
            aria-label="Gumô IA — Co-piloto do Gumô Flow"
          >
            <div className="gf-ia-header">
              <div className="gf-ia-header-left">
                <span className="gf-ia-brand-badge">
                  <GumoIaMark size={24} />
                </span>
                <div>
                  <div className="gf-ia-title-row">
                    <strong className="gf-ia-wordmark">
                      <span>Gumô</span>
                      <span className="gf-ia-wordmark-accent">IA</span>
                    </strong>
                    <span
                      className={`gf-ia-status-pill ${
                        !enabled
                          ? "is-danger"
                          : configured
                          ? "is-ok"
                          : "is-warn"
                      }`}
                    >
                      <span className="gf-ia-status-dot" />
                      {!enabled
                        ? "Add-on inativo"
                        : statusLoading
                        ? "Verificando..."
                        : configured
                        ? "Conectada"
                        : "Chave API pendente"}
                    </span>
                  </div>
                  <div className="gf-ia-subtitle" title={companyName}>
                    Copiloto de Vendas e Estoque · {companyName}
                  </div>
                </div>
              </div>

              <div className="gf-ia-header-actions">
                {messages.length > 0 && (
                  <button
                    type="button"
                    className="gf-ia-ghost-btn"
                    onClick={() => {
                      setMessages([]);
                      setError("");
                    }}
                    title="Limpar conversa"
                  >
                    Limpar
                  </button>
                )}
                <button
                  type="button"
                  className="gf-ia-close-btn"
                  onClick={() => setOpen(false)}
                  aria-label="Fechar Gumô IA"
                >
                  <CloseIcon />
                </button>
              </div>
            </div>

            {/* Barra discreta de cota mensal (Add-on Pro) */}
            <div className="gf-ia-quota-bar">
              <div className="gf-ia-quota-row">
                <span className="gf-ia-quota-label">Uso mensal do Add-on</span>
                <span
                  className={`gf-ia-quota-count mono ${
                    quotaReached ? "is-danger" : quotaPct >= 80 ? "is-warn" : ""
                  }`}
                >
                  {usedThisMonth} / {monthlyLimit} msgs no mês
                </span>
              </div>
              <div className="gf-ia-quota-track" aria-hidden="true">
                <div
                  className={`gf-ia-quota-fill ${
                    quotaReached ? "is-danger" : quotaPct >= 80 ? "is-warn" : ""
                  }`}
                  style={{ width: `${quotaPct}%` }}
                />
              </div>
            </div>

            <div className="gf-ia-body">
              {!enabled && (
                <div className="gf-ia-notice is-danger">
                  <strong>Add-on Gumô IA desabilitado</strong>
                  <p>
                    Habilite <code>GUMO_IA_ENABLED=true</code> ou ative o Add-on Pro da sua conta
                    para liberar o co-piloto.
                  </p>
                </div>
              )}

              {enabled && !configured && (
                <div className="gf-ia-notice is-warn">
                  <strong>GEMINI_API_KEY pendente</strong>
                  <p>
                    Configure a chave da Gemini API no Worker para ativar respostas em tempo real
                    conectadas aos pedidos e estoque da sua empresa:
                  </p>
                  <code className="gf-ia-cmd">npx wrangler secret put GEMINI_API_KEY</code>
                </div>
              )}

              {messages.length === 0 && (
                <div className="gf-ia-welcome">
                  <div className="gf-ia-welcome-title">Como posso ajudar na operação hoje?</div>
                  <p className="gf-ia-welcome-desc">
                    Analiso vendas, pedidos em aberto, estoque baixo e escrevo mensagens prontas
                    para você colar no WhatsApp.
                  </p>
                </div>
              )}

              <div>
                <div className="gf-ia-chips-label">Atalhos rápidos</div>
                <div className="gf-ia-chips">
                  {QUICK_CHIPS.filter((chip) => showRevenue || !chip.needsRevenue).map((chip) => (
                    <button
                      key={chip.label}
                      type="button"
                      className="gf-ia-chip"
                      disabled={sending || !enabled || quotaReached}
                      onClick={() => sendMessage(chip.prompt)}
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>
              </div>

              {messages.length > 0 && (
                <div className="gf-ia-messages" aria-live="polite">
                  {messages.map((msg, idx) => (
                    <div
                      key={`${msg.role}-${idx}`}
                      className={`gf-ia-bubble ${
                        msg.role === "user" ? "is-user" : "is-assistant"
                      }`}
                    >
                      {msg.role === "user" ? (
                        <div className="gf-ia-user-text">{msg.text}</div>
                      ) : (
                        <>
                          <MarkdownContent text={msg.text} />
                          <div className="gf-ia-bubble-foot">
                            <span className="gf-ia-bubble-model">Gumô IA</span>
                            <button
                              type="button"
                              className="gf-ia-copy-btn"
                              onClick={() => copyReply(idx, msg.text)}
                            >
                              {copiedIndex === idx ? <><CheckIcon /> Copiado</> : "Copiar"}
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  ))}

                  {sending && (
                    <div className="gf-ia-bubble is-assistant is-loading">
                      <span className="gf-ia-thinking-dot" />
                      <span>Analisando pedidos, estoque e vendas...</span>
                    </div>
                  )}
                  <div ref={endRef} />
                </div>
              )}

              {error && (
                <div className="gf-ia-error" role="alert">
                  {error}
                </div>
              )}
            </div>

            <form
              className="gf-ia-footer"
              onSubmit={(e) => {
                e.preventDefault();
                sendMessage();
              }}
            >
              <input
                type="text"
                className="gf-ia-input"
                placeholder={
                  !enabled
                    ? "Add-on Gumô IA desabilitado..."
                    : quotaReached
                    ? "Cota mensal atingida..."
                    : "Pergunte sobre vendas, estoque ou peça uma mensagem..."
                }
                value={input}
                onChange={(e) => setInput(e.target.value)}
                disabled={sending || !enabled || quotaReached}
              />
              <button
                type="submit"
                className="gf-ia-send-btn"
                disabled={sending || !enabled || quotaReached || !input.trim()}
              >
                {sending ? "..." : "Enviar"}
              </button>
            </form>
          </aside>
        </>,
        document.getElementById("gf-app-root") || document.body,
      )}
    </>
  );
}
