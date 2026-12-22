"use client";

import { useState, useTransition, useId } from "react";
import { formatMoney } from "@/lib/format-money";
import { orderNumber } from "@/lib/format";

function ConfirmacaoView({ orderNum, companyWhatsapp, cart, company, onClose }) {
  const totalCents = cart.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0);

  const resumo = [
    `Olá! Acabei de fazer um pedido pela loja online: *Pedido #${orderNumber(orderNum)}*`,
    company.catalogoExibirPreco ? `Total: *${formatMoney(totalCents)}*` : "",
    "",
    cart
      .map((item) => `• ${item.quantity}× ${item.product.name}`)
      .join("\n"),
  ]
    .filter((l) => l !== undefined)
    .join("\n")
    .trim();

  const waUrl = companyWhatsapp
    ? `https://wa.me/55${companyWhatsapp}?text=${encodeURIComponent(resumo)}`
    : null;

  return (
    <div className="gf-checkout-confirmacao" role="status" aria-live="polite">
      <div className="gf-checkout-confirmacao-icon" aria-hidden="true">✓</div>
      <h2>Pedido recebido!</h2>
      <p>Seu pedido <strong>#{orderNumber(orderNum)}</strong> foi registrado.</p>
      <p className="muted small">
        Em breve nossa equipe entrará em contato para confirmar os detalhes.
      </p>
      {waUrl && (
        <a
          href={waUrl}
          target="_blank"
          rel="noreferrer"
          className="btn btn-primary btn-block"
          style={{ marginTop: "1rem" }}
        >
          Enviar no WhatsApp
        </a>
      )}
      <button
        type="button"
        className="btn btn-block"
        style={{ marginTop: "0.5rem" }}
        onClick={onClose}
      >
        Fechar
      </button>
    </div>
  );
}

function maskWhatsapp(value) {
  const digits = value.replace(/\D/g, "").slice(0, 11);
  if (digits.length <= 2) return digits;
  if (digits.length <= 7) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
  if (digits.length <= 11)
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
  return value;
}

export function CheckoutModal({ cart, company, slug, onClose, onSuccess }) {
  const idBase = useId();
  const [nome, setNome] = useState("");
  const [whatsapp, setWhatsapp] = useState("");
  const [empresaCnpj, setEmpresaCnpj] = useState("");
  const [observacoes, setObservacoes] = useState("");
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);
  const [isPending, startTransition] = useTransition();

  function handleWhatsappChange(e) {
    setWhatsapp(maskWhatsapp(e.target.value));
  }

  function handleSubmit(e) {
    e.preventDefault();
    setError(null);

    const whatsappDigits = whatsapp.replace(/\D/g, "");

    startTransition(async () => {
      try {
        const res = await fetch(`/api/loja/${slug}/pedido`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            nome,
            whatsapp: whatsappDigits,
            empresaCnpj: empresaCnpj || undefined,
            observacoes: observacoes || undefined,
            items: cart.map((item) => ({
              productId: item.product.id,
              quantity: item.quantity,
            })),
          }),
        });
        const data = await res.json();
        if (data.ok) {
          setResult(data);
          onSuccess?.();
        } else {
          setError(data.error || "Não foi possível enviar o pedido. Tente novamente.");
        }
      } catch {
        setError("Erro de conexão. Verifique sua internet e tente novamente.");
      }
    });
  }

  if (result) {
    return (
      <>
        <div
          className="gf-modal-overlay"
          onClick={onClose}
          role="presentation"
          aria-hidden="true"
        />
        <div className="gf-modal" role="dialog" aria-modal="true" aria-label="Pedido confirmado">
          <ConfirmacaoView
            orderNum={result.orderNumber}
            companyWhatsapp={result.companyWhatsapp}
            cart={cart}
            company={company}
            onClose={onClose}
          />
        </div>
      </>
    );
  }

  return (
    <>
      <div
        className="gf-modal-overlay"
        onClick={onClose}
        role="presentation"
        aria-hidden="true"
      />
      <div className="gf-modal" role="dialog" aria-modal="true" aria-label="Finalizar pedido">
        <div className="gf-modal-header">
          <h2>Finalizar pedido</h2>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={onClose}
            aria-label="Fechar"
          >
            ×
          </button>
        </div>

        <form onSubmit={handleSubmit} className="stack">
          <div>
            <label htmlFor={`${idBase}-nome`} className="label">
              Nome <span aria-hidden="true">*</span>
            </label>
            <input
              id={`${idBase}-nome`}
              type="text"
              className="input"
              value={nome}
              onChange={(e) => setNome(e.target.value)}
              required
              maxLength={80}
              placeholder="Seu nome completo"
              autoComplete="name"
            />
          </div>

          <div>
            <label htmlFor={`${idBase}-wa`} className="label">
              WhatsApp <span aria-hidden="true">*</span>
            </label>
            <input
              id={`${idBase}-wa`}
              type="tel"
              className="input"
              value={whatsapp}
              onChange={handleWhatsappChange}
              required
              placeholder="(11) 99999-9999"
              autoComplete="tel"
            />
          </div>

          <div>
            <label htmlFor={`${idBase}-cnpj`} className="label">
              Empresa / CNPJ
              <span className="muted small" style={{ marginLeft: "0.25rem" }}>(opcional)</span>
            </label>
            <input
              id={`${idBase}-cnpj`}
              type="text"
              className="input"
              value={empresaCnpj}
              onChange={(e) => setEmpresaCnpj(e.target.value)}
              maxLength={18}
              placeholder="00.000.000/0001-00"
              autoComplete="organization"
            />
          </div>

          <div>
            <label htmlFor={`${idBase}-obs`} className="label">
              Observações
              <span className="muted small" style={{ marginLeft: "0.25rem" }}>(opcional)</span>
            </label>
            <textarea
              id={`${idBase}-obs`}
              className="input"
              value={observacoes}
              onChange={(e) => setObservacoes(e.target.value)}
              maxLength={500}
              rows={3}
              placeholder="Alguma observação para o pedido…"
            />
          </div>

          {error && (
            <p className="alert" role="alert">
              {error}
            </p>
          )}

          <div className="actions">
            <button
              type="submit"
              className="btn btn-primary btn-block"
              disabled={isPending}
            >
              {isPending ? "Enviando…" : "Enviar pedido"}
            </button>
          </div>
        </form>
      </div>
    </>
  );
}
