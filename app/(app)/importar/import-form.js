"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { parseCsv } from "@/lib/csv";
import { importClients, importProducts } from "./actions";

export default function ImportForm({ tipo }) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [rows, setRows] = useState([]);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);
  const [pending, startTransition] = useTransition();

  function read(value) {
    setText(value);
    setResult(null);
    setError("");
    setRows(parseCsv(value));
  }

  async function chooseFile(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.size > 2_000_000) {
      setError("Arquivo muito grande. Use até 2 MB.");
      return;
    }
    read(await file.text());
  }

  function send() {
    setError("");
    setResult(null);
    startTransition(async () => {
      const action = tipo === "produtos" ? importProducts : importClients;
      const response = await action(rows);
      if (!response.ok) {
        setError(response.error);
        return;
      }
      setResult(response);
      setText("");
      setRows([]);
      router.refresh();
    });
  }

  return (
    <div className="stack">
      <label className="field">
        <span>Arquivo (.csv)</span>
        <input type="file" accept=".csv,.txt,text/csv" onChange={chooseFile} />
      </label>

      <label className="field">
        <span>Ou cole as linhas aqui</span>
        <textarea
          rows={6}
          value={text}
          onChange={(event) => read(event.target.value)}
          placeholder={
            tipo === "produtos"
              ? "Código;Produto;Categoria;Unidade;Preço;Estoque;Estoque mínimo"
              : "Nome;Telefone;CPF/CNPJ;Endereço"
          }
        />
      </label>

      {rows.length > 0 && (
        <p className="muted small">
          {rows.length} {rows.length === 1 ? "linha lida" : "linhas lidas"}. A primeira linha pode
          ser o título das colunas.
        </p>
      )}

      {error && <p className="alert">{error}</p>}

      {result && (
        <p className="ok">
          {result.created} {result.created === 1 ? "item entrou" : "itens entraram"}.
          {result.skipped > 0 && ` ${result.skipped} ficou de fora por já existir ou estar vazio.`}
        </p>
      )}

      <div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={send}
          disabled={pending || rows.length === 0}
        >
          {pending ? "Importando…" : "Importar planilha"}
        </button>
      </div>
    </div>
  );
}
