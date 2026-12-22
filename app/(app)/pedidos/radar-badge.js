// Selo do radar de abertura (lib/quote-radar.js → quoteRadarState), na lista e no detalhe.
export function RadarBadge({ state, viewCount, lastViewed }) {
  if (state === "approved") return <span className="badge badge-ok">Aprovado pelo cliente</span>;
  if (state === "viewed") {
    return (
      <span className="badge badge-info" title={`Última abertura ${lastViewed}`}>
        Visto {viewCount}x · {lastViewed}
      </span>
    );
  }
  if (state === "unopened") {
    return (
      <span className="badge badge-plain" title="Link criado, sem abertura registrada">
        Não aberto
      </span>
    );
  }
  return null;
}
