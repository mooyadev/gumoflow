import Link from "next/link";
import { brl, orderNumber } from "@/lib/format";

// Aviso ao vendedor no orçamento criado por "Repetir pedido" (lib/order-repeat.js).
export default function RepeatNotice({ sourceId, sourceNumber, notice }) {
  const { changed, skipped, extrasCents } = notice;
  return (
    <section className="gf-repeat-notice" aria-label="Orçamento repetido">
      <p>
        <strong>
          Repetido do{" "}
          <Link href={`/pedidos/${sourceId}`} className="gf-inline-link">
            nº {orderNumber(sourceNumber)}
          </Link>{" "}
          com os preços de hoje.
        </strong>{" "}
        Revise antes de enviar ao cliente.
      </p>
      {changed.length > 0 ? (
        <div>
          <strong>{changed.length === 1 ? "1 item mudou de preço" : `${changed.length} itens mudaram de preço`}</strong>
          <ul>
            {changed.map((item, index) => (
              <li key={index}>
                {item.name}: de <span className="mono">{brl(item.fromCents)}</span> para{" "}
                <span className="mono">{brl(item.toCents)}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p>Nenhum item mudou de preço.</p>
      )}
      {skipped.length > 0 && (
        <div>
          <strong>
            {skipped.length === 1
              ? "1 item ficou de fora (inativo ou excluído do catálogo)"
              : `${skipped.length} itens ficaram de fora (inativos ou excluídos do catálogo)`}
          </strong>
          <ul>
            {skipped.map((item, index) => (
              <li key={index}>{item.name}</li>
            ))}
          </ul>
        </div>
      )}
      {extrasCents > 0 && (
        <p>
          Frete e serviços foram mantidos do original (<span className="mono">{brl(extrasCents)}</span>). Confira se
          ainda valem.
        </p>
      )}
    </section>
  );
}
