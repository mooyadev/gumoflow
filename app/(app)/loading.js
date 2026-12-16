export default function AppLoading() {
  return (
    <div className="gf-loading-shell" role="status" aria-busy="true" aria-label="Carregando página">
      <div className="page-head">
        <div className="gf-skel-stack">
          <div className="gf-skel gf-skel-title" />
          <div className="gf-skel gf-skel-subtitle" />
        </div>
        <div className="gf-skel gf-skel-btn" />
      </div>

      <section className="gf-kpi-grid" aria-hidden="true">
        {[0, 1, 2].map((index) => (
          <div key={index} className="gf-kpi-card gf-skel-kpi">
            <div className="gf-kpi-top">
              <div className="gf-skel gf-skel-label" />
              <div className="gf-skel gf-skel-icon" />
            </div>
            <div className="gf-skel gf-skel-value" />
            <div className="gf-skel gf-skel-meta" />
          </div>
        ))}
      </section>

      <div className="gf-toolbar" aria-hidden="true">
        <div className="gf-skel-pills">
          <div className="gf-skel gf-skel-pill is-wide" />
          <div className="gf-skel gf-skel-pill" />
          <div className="gf-skel gf-skel-pill" />
          <div className="gf-skel gf-skel-pill" />
        </div>
        <div className="gf-skel gf-skel-search" />
      </div>

      <section className="gf-table-card gf-skel-table" aria-hidden="true">
        <div className="gf-table-head">
          <div className="gf-skel gf-skel-head-cell" />
          <div className="gf-skel gf-skel-head-pill" />
        </div>
        <div className="gf-skel-rows">
          {[0, 1, 2, 3, 4, 5].map((row) => (
            <div key={row} className="gf-skel-row">
              <div className="gf-skel gf-skel-cell is-code" />
              <div className="gf-skel gf-skel-cell is-main" />
              <div className="gf-skel gf-skel-cell is-badge" />
              <div className="gf-skel gf-skel-cell is-num" />
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
