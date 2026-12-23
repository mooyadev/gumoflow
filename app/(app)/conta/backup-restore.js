"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";

const MAX_BYTES = 15_000_000;
const plural = (n, one, many) => `${n.toLocaleString("pt-BR")} ${n === 1 ? one : many}`;

function when(iso) {
  return iso ? new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "data desconhecida";
}

/** Restaura um backup .json na empresa em uso: escolher, conferir a prévia, confirmar. */
export default function BackupRestore({ companyId, companyName }) {
  const router = useRouter();
  const input = useRef(null);
  const [file, setFile] = useState(null); // { name, text }
  const [preview, setPreview] = useState(null); // { summary, token }
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);

  function reset() {
    setFile(null);
    setPreview(null);
    setConfirmed(false);
    if (input.current) input.current.value = "";
  }

  async function post(text, params) {
    const query = new URLSearchParams({ empresa: String(companyId), ...params });
    const response = await fetch(`/conta/backup/restaurar?${query}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: text,
    });
    const data = await response.json().catch(() => null);
    return response.ok && data?.ok ? data : { error: data?.error || "Não foi possível concluir. Tente de novo." };
  }

  async function choose(event) {
    const chosen = event.target.files?.[0];
    setError("");
    setDone(false);
    setPreview(null);
    setConfirmed(false);
    if (!chosen) return setFile(null);
    if (chosen.size > MAX_BYTES) {
      reset();
      return setError("Arquivo muito grande. O limite é 15 MB.");
    }
    setBusy("previa");
    try {
      const text = await chosen.text();
      const data = await post(text, { etapa: "previa" });
      if (data.error) {
        reset();
        setError(data.error);
      } else {
        setFile({ name: chosen.name, text });
        setPreview(data);
      }
    } catch {
      reset();
      setError("Sem conexão. Nada foi alterado.");
    } finally {
      setBusy("");
    }
  }

  async function apply() {
    setBusy("aplicar");
    setError("");
    try {
      const data = await post(file.text, { etapa: "aplicar", codigo: preview.token, confirmo: "1" });
      if (data.error) setError(data.error);
      else setDone(true);
      reset();
      router.refresh();
    } catch {
      reset();
      setError("A conexão caiu antes da resposta. Escolha o arquivo de novo para conferir se a restauração foi feita.");
    } finally {
      setBusy("");
    }
  }

  const s = preview?.summary;
  const lines = s && [
    ["Produtos", s.products],
    ["Clientes", s.clients],
    ["Pedidos", s.orders],
  ];

  return (
    <div className="gf-restore">
      <h3>Restaurar backup</h3>
      <p className="muted small">
        Escolha um arquivo .json baixado desta empresa. Você confere um resumo antes, e nada muda
        até confirmar.
      </p>
      <label className="field">
        <span>Arquivo de backup (.json)</span>
        <input ref={input} type="file" accept=".json,application/json" onChange={choose} disabled={Boolean(busy)} />
      </label>

      {busy === "previa" && <p className="muted small" role="status">Conferindo o arquivo…</p>}
      {error && <p className="alert" role="alert">{error}</p>}
      {done && <p className="ok" role="status">Backup restaurado em {companyName}.</p>}

      {s && (
        <div className="gf-restore-preview" role="region" aria-label="Prévia da restauração">
          <p>
            <strong>Prévia para {companyName}</strong>
            <br />
            <span className="muted small">Backup de {when(s.exportedAt)}</span>
          </p>
          <table>
            <thead>
              <tr>
                <th scope="col">Dados</th>
                <th scope="col">Voltam</th>
                <th scope="col">Recriados</th>
                <th scope="col">Fora do backup</th>
              </tr>
            </thead>
            <tbody>
              {lines.map(([label, count]) => (
                <tr key={label}>
                  <th scope="row">{label}</th>
                  <td>{count.update}</td>
                  <td>{count.create}</td>
                  <td>{count.keep}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <ul className="small">
            <li>
              Junto vão {plural(s.priceTiers, "faixa de atacado", "faixas de atacado")},{" "}
              {plural(s.clientPrices, "preço por cliente", "preços por cliente")} e{" "}
              {plural(s.installments, "parcela", "parcelas")}.
            </li>
            <li>O que está fora do backup continua como está. Nenhum pedido novo é apagado.</li>
            <li>O estoque volta ao valor do backup, menos o que saiu em pedidos feitos depois.</li>
            {s.statusChanges > 0 && (
              <li>
                <strong>{plural(s.statusChanges, "pedido volta", "pedidos voltam")}</strong> para a situação que tinha no backup.
              </li>
            )}
            {s.paymentsUndone > 0 && (
              <li>
                <strong>{plural(s.paymentsUndone, "pagamento registrado", "pagamentos registrados")}</strong> depois do backup deixa de constar.
              </li>
            )}
            <li>
              {s.settings.length > 0 ? `Configurações que mudam: ${s.settings.join(", ")}.` : "As configurações já estão iguais."}
              {s.pixKey && (
                <>
                  {" "}Chave Pix do backup: <span className="mono">{s.pixKey}</span>.
                </>
              )}
            </li>
            <li>CNPJ, endereço da loja online, equipe, avisos e fotos não mudam.</li>
          </ul>
          <p className="muted small">
            Não dá para desfazer. Antes, <a href="/conta/backup/completo" download>baixe um backup de agora</a>.
          </p>
          <label className="gf-restore-confirm">
            <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
            <span>Conferi a prévia e quero substituir os dados de {companyName}.</span>
          </label>
          <div className="actions gf-backup-actions">
            <button type="button" className="btn btn-primary" disabled={!confirmed || Boolean(busy)} onClick={apply}>
              {busy === "aplicar" ? "Restaurando…" : "Restaurar backup"}
            </button>
            <button type="button" className="btn" disabled={Boolean(busy)} onClick={reset}>
              Cancelar
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
