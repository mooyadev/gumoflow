import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { requireCompany } from "@/lib/company";
import { can } from "@/lib/permissions";
import { getCompanyAccess } from "@/lib/roles";
import { brl } from "@/lib/format";
import { all, getDB } from "@/lib/db";
import { loadProductTiers } from "@/lib/pricing";
import { photoUrl } from "@/lib/photo";
import { adjustStock, createProduct, updateProduct } from "./actions";
import ProductPhotoForm from "./product-photo";
import VolumeFields from "./volume-fields";

export const metadata = { title: "Catálogo — Gumô Flow" };

const MESSAGES = {
  produto: "Produto criado.",
  "produto-sem-foto": "Produto criado, mas a foto não foi salva. Envie de novo em Editar.",
  salvo: "Produto atualizado.",
  estoque: "Estoque ajustado.",
};

const ERRORS = {
  dados: "Preencha o nome e o código do produto.",
  codigo: "Este código já existe em outro produto desta empresa.",
  ajuste: "Digite uma quantidade de ajuste diferente de zero.",
  negativo: "O ajuste deixaria o estoque negativo.",
  dono: "Seu usuário não pode mudar o catálogo. Peça ao dono para liberar em Equipe.",
  foto: "A foto precisa ser JPG ou PNG de até 950 KB. Nada foi salvo; tente de novo.",
  "faixa-qtd": "Cada faixa de atacado precisa de uma quantidade a partir de 2.",
  "faixa-preco": "Informe o preço unitário de cada faixa de atacado.",
  "faixa-repetida": "Duas faixas de atacado com a mesma quantidade. Use quantidades diferentes.",
  "faixa-limite": "Use até 10 faixas de atacado por produto.",
};

function formatBRLParts(cents) {
  const value = (Number(cents || 0) / 100).toFixed(2);
  const [intPart, decPart] = value.split(".");
  return `${intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ".")},${decPart}`;
}

export default async function CatalogPage({ searchParams }) {
  const user = await requireUser();
  const [company, params] = await Promise.all([requireCompany(user.id), searchParams]);
  const access = await getCompanyAccess(user, company.id);
  const canEdit = can(access, "catalogo");
  const query = String(params?.q ?? "").trim();
  const stockFilter = params?.filtro === "baixo" ? "baixo" : "todos";
  const ok = MESSAGES[params?.ok];
  const error = ERRORS[params?.erro];

  const costColumn = canEdit ? ", p.cost_cents" : "";
  const allProducts = await all(
    `SELECT p.id, p.name, p.code, p.category, p.unit, p.price_cents, p.stock, p.min_stock, p.active,
            p.sku, p.marca, p.ncm, p.min_qty, p.pack_multiple, p.image_url, p.descricao, p.caracteristicas${costColumn},
            CASE WHEN pi.product_id IS NOT NULL THEN 1 ELSE 0 END AS has_image,
            pi.updated_at AS image_updated_at
       FROM products p
       LEFT JOIN product_images pi ON pi.product_id = p.id
      WHERE p.company_id = ? AND p.active = 1
      ORDER BY p.category, p.name`,
    [company.id],
  );

  const tiersByProduct = await loadProductTiers(await getDB(), company.id);

  const totalProducts = allProducts.length;
  const lowStockCount = allProducts.filter((p) => p.stock <= p.min_stock).length;
  const categoriesCount = new Set(
    allProducts.map((p) => (p.category || "Geral").trim()).filter(Boolean),
  ).size;
  const inventoryValueCents = allProducts.reduce(
    (sum, p) => sum + Number(p.price_cents || 0) * Math.max(0, Number(p.stock || 0)),
    0,
  );

  const qLower = query.toLowerCase();
  const products = allProducts.filter((p) => {
    const matchStock = stockFilter === "todos" || p.stock <= p.min_stock;
    const matchQuery =
      !qLower ||
      String(p.name || "").toLowerCase().includes(qLower) ||
      String(p.code || "").toLowerCase().includes(qLower) ||
      String(p.sku || "").toLowerCase().includes(qLower) ||
      String(p.marca || "").toLowerCase().includes(qLower) ||
      String(p.category || "").toLowerCase().includes(qLower);
    return matchStock && matchQuery;
  });

  return (
    <>
      <div className="page-head gf-page-head-compact">
        <div>
          <h1>Catálogo</h1>
          <p className="muted">
            Produtos, preços e controle de estoque de {company.name || "sua empresa"}.
          </p>
        </div>
        <div className="gf-head-actions">
          {canEdit && (
            <Link href="/importar?tipo=produtos" className="btn" aria-label="Importar planilha">
              <span>Importar<span className="gf-label-long"> planilha</span></span>
            </Link>
          )}
          {canEdit && (
            <Link href="/catalogo/catalogo-online" className="btn" aria-label="Configurar catálogo online">
              <span>Loja<span className="gf-label-long"> online</span></span>
            </Link>
          )}
          <Link href="/catalogo/exportar" className="btn btn-primary" aria-label="Exportar catálogo em PDF">
            <span>Exportar<span className="gf-label-long"> catálogo</span></span>
          </Link>
        </div>
      </div>

      {ok && <p className="ok">{ok}</p>}
      {error && <p className="alert">{error}</p>}

      {/* KPIs do Catálogo */}
      <section className="gf-kpi-grid" aria-label="Resumo do catálogo">
        <div className="gf-kpi-card">
          <div className="gf-kpi-top">
            <span className="gf-kpi-label">Produtos ativos</span>
            <span className="gf-kpi-icon is-blue" aria-hidden="true">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
              </svg>
            </span>
          </div>
          <div className="gf-kpi-value">
            <span>{totalProducts}</span>
          </div>
          <div className="gf-kpi-meta">
            {categoriesCount === 1 ? "1 categoria cadastrada" : `${categoriesCount} categorias cadastradas`}
          </div>
        </div>

        <div className="gf-kpi-card">
          <div className="gf-kpi-top">
            <span className="gf-kpi-label">Estoque mínimo</span>
            <span className={`gf-kpi-icon ${lowStockCount > 0 ? "is-amber" : "is-green"}`} aria-hidden="true">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
                <line x1="12" y1="9" x2="12" y2="13" />
                <line x1="12" y1="17" x2="12.01" y2="17" />
              </svg>
            </span>
          </div>
          <div className="gf-kpi-value">
            <span>{lowStockCount}</span>
          </div>
          <div className="gf-kpi-meta">
            {lowStockCount === 0
              ? "Tudo acima do mínimo"
              : lowStockCount === 1
                ? "1 item precisa reposição"
                : `${lowStockCount} itens precisam reposição`}
          </div>
        </div>

        <div className="gf-kpi-card">
          <div className="gf-kpi-top">
            <span className="gf-kpi-label">Valor em estoque</span>
            <span className="gf-kpi-icon is-slate" aria-hidden="true">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="2" y="5" width="20" height="14" rx="2" />
                <line x1="2" y1="10" x2="22" y2="10" />
              </svg>
            </span>
          </div>
          <div className="gf-kpi-value">
            <span className="gf-kpi-currency">R$</span>
            <span>{formatBRLParts(inventoryValueCents)}</span>
          </div>
          <div className="gf-kpi-meta">Baseado no preço de venda atual</div>
        </div>
      </section>

      {/* Toolbar: Filtros + Busca */}
      <div className="gf-toolbar">
        <div className="gf-filter-track" role="tablist" aria-label="Filtrar produtos">
          <Link
            href={query ? `/catalogo?q=${encodeURIComponent(query)}` : "/catalogo"}
            className={`gf-pill${stockFilter === "todos" ? " is-active" : ""}`}
          >
            Todos <span className="gf-pill-count">{totalProducts}</span>
          </Link>
          <Link
            href={
              query
                ? `/catalogo?filtro=baixo&q=${encodeURIComponent(query)}`
                : "/catalogo?filtro=baixo"
            }
            className={`gf-pill${stockFilter === "baixo" ? " is-active" : ""}${
              stockFilter !== "baixo" && lowStockCount === 0 ? " is-zero" : ""
            }`}
          >
            Estoque baixo <span className="gf-pill-count">{lowStockCount}</span>
          </Link>
        </div>

        <form className="gf-search-form" action="/catalogo" method="get">
          {stockFilter === "baixo" && <input type="hidden" name="filtro" value="baixo" />}
          <div className="gf-search-wrap">
            <svg
              className="gf-search-icon"
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <circle cx="11" cy="11" r="8" />
              <line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
            <input
              type="search"
              name="q"
              className="gf-search-input"
              defaultValue={query}
              placeholder="Nome, código, categoria"
              aria-label="Buscar produto"
            />
          </div>
          <button type="submit" className="btn gf-search-btn">
            Buscar
          </button>
        </form>
      </div>

      {canEdit && (
        <details className="gf-create-card">
          <summary className="gf-create-summary">
            <span className="gf-create-title">+ Novo produto</span>
            <span className="gf-create-hint">Cadastre item, preço e estoque inicial</span>
          </summary>
          <form action={createProduct} id="novo-produto-form" className="form-grid gf-create-form">
            <div className="span-all">
              <ProductPhotoForm mode="create" targetFormId="novo-produto-form" />
            </div>
            <label className="field span-2">
              <span>Nome</span>
              <input name="name" required placeholder="Ex.: Lanterna LED 300 lm" />
            </label>
            <label className="field">
              <span>Código</span>
              <input name="code" required placeholder="LT-300" />
            </label>
            <label className="field">
              <span>Categoria</span>
              <input name="category" placeholder="Lanternas" />
            </label>
            <label className="field">
              <span>Unidade</span>
              <input name="unit" placeholder="un" maxLength={10} />
            </label>
            <label className="field span-all">
              <span>Descrição</span>
              <textarea name="descricao" rows={2} maxLength={500} placeholder="Ex.: Lanterna recarregável com 3 modos de luz." />
            </label>
            <label className="field span-all">
              <span>Características (uma por linha)</span>
              <textarea name="caracteristicas" rows={3} placeholder={"300 lúmens\nBateria 18650"} />
            </label>
            <label className="field">
              <span>Preço (R$)</span>
              <input name="price" inputMode="decimal" placeholder="89,90" />
            </label>
            <label className="field">
              <span>Custo (R$)</span>
              <input name="cost" inputMode="decimal" placeholder="0,00" />
            </label>
            <label className="field">
              <span>Estoque inicial</span>
              <input name="stock" inputMode="numeric" placeholder="0" />
            </label>
            <label className="field">
              <span>Estoque mínimo</span>
              <input name="min_stock" inputMode="numeric" placeholder="0" />
            </label>
            <details className="gf-secondary span-all">
              <summary>Dados comerciais e fiscais (opcional)</summary>
              <div className="form-grid">
                <label className="field">
                  <span>Marca</span>
                  <input name="marca" maxLength={80} placeholder="Ex.: Tramontina" />
                </label>
                <label className="field">
                  <span>SKU</span>
                  <input name="sku" maxLength={60} placeholder="Código do fornecedor" />
                </label>
                <label className="field">
                  <span>NCM</span>
                  <input name="ncm" maxLength={10} inputMode="numeric" placeholder="0000.00.00" />
                </label>
              </div>
            </details>
            <VolumeFields idPrefix="novo-produto" />
            <div className="span-all">
              <button type="submit" className="btn btn-primary">
                Criar produto
              </button>
            </div>
          </form>
        </details>
      )}

      {products.length === 0 ? (
        <div className="card empty">
          <h2>Nenhum produto encontrado</h2>
          <p className="muted">Tente outro termo ou cadastre um produto novo.</p>
          {(query || stockFilter === "baixo") && (
            <Link href="/catalogo" className="btn">
              Limpar filtros
            </Link>
          )}
        </div>
      ) : (
        <div className="gf-product-grid">
          {products.map((product) => {
            const low = product.stock <= product.min_stock;
            const src = photoUrl(product);
            const costCents = canEdit ? Number(product.cost_cents || 0) : 0;
            const hasMargin = canEdit && product.price_cents > 0 && costCents > 0;
            const marginPct = hasMargin
              ? Math.round(((product.price_cents - costCents) / product.price_cents) * 100)
              : null;
            return (
              <article key={product.id} className="gf-item-card">
                <div className="gf-product-media">
                  {src ? (
                    <img
                      className="gf-product-img"
                      src={src}
                      alt={product.name}
                      loading="lazy"
                      width="400"
                      height="300"
                    />
                  ) : (
                    <div className="gf-product-placeholder" aria-hidden="true">
                      <span>{(product.category || "?").trim().charAt(0).toUpperCase()}</span>
                    </div>
                  )}
                  <span className="gf-code-tag mono">{product.code}</span>
                </div>

                <div className="gf-item-body">
                  <div className="gf-item-meta-row">
                    <span className="badge badge-plain">{product.category || "Geral"}</span>
                    <span className="gf-stock-group">
                      {low && (
                        <span className="gf-low-badge" title={`Estoque mínimo: ${product.min_stock}`}>
                          Estoque baixo
                        </span>
                      )}
                      <span className={`gf-stock-pill${low ? " is-low" : ""}`}>
                        {product.stock} {product.unit || "un"}
                      </span>
                    </span>
                  </div>

                  <h3 className="gf-item-title">{product.name}</h3>
                  {product.marca && <span className="muted small">{product.marca}</span>}
                  {product.descricao && <p className="muted small gf-item-desc">{product.descricao}</p>}
                  {(tiersByProduct.has(Number(product.id)) || Number(product.pack_multiple) > 1) && (
                    <span className="gf-volume-chips">
                      {tiersByProduct.has(Number(product.id)) && (
                        <span className="gf-price-badge is-volume">
                          Atacado a partir de {tiersByProduct.get(Number(product.id))[0].min_qty}
                        </span>
                      )}
                      {Number(product.pack_multiple) > 1 && (
                        <span className="gf-price-badge">
                          Caixa c/ {product.pack_multiple} {product.unit || "un"}
                        </span>
                      )}
                    </span>
                  )}

                  <div className="gf-price-row">
                    <span className="gf-item-price">{brl(product.price_cents)}</span>
                    <small className="muted">/ {product.unit || "un"}</small>
                    {hasMargin && (
                      <span
                        className={`gf-margin-badge${
                          marginPct <= 0 ? " is-danger" : marginPct < 20 ? " is-warn" : ""
                        }`}
                        title={`Custo: ${brl(costCents)} · Lucro unitário: ${brl(product.price_cents - costCents)}`}
                      >
                        Margem {marginPct}%
                      </span>
                    )}
                  </div>


                  {canEdit && (
                    <details className="gf-manage">
                      <summary>Editar e ajustar estoque</summary>

                      <ProductPhotoForm
                        mode="edit"
                        id={product.id}
                        hasPhoto={Boolean(src)}
                        currentPhotoUrl={src || ""}
                        targetFormId={`produto-form-${product.id}`}
                      />

                      <form
                        action={updateProduct}
                        id={`produto-form-${product.id}`}
                        className="stack photo-divider"
                      >
                        <input type="hidden" name="id" value={product.id} />
                        <label className="field">
                          <span>Nome</span>
                          <input name="name" defaultValue={product.name} required />
                        </label>
                        <div className="form-grid">
                          <label className="field">
                            <span>Código</span>
                            <input name="code" defaultValue={product.code} required />
                          </label>
                          <label className="field">
                            <span>Categoria</span>
                            <input name="category" defaultValue={product.category} />
                          </label>
                          <label className="field">
                            <span>Unidade</span>
                            <input name="unit" defaultValue={product.unit} maxLength={10} />
                          </label>
                          <label className="field span-all">
                            <span>Descrição</span>
                            <textarea name="descricao" rows={2} maxLength={500} defaultValue={product.descricao ?? ""} />
                          </label>
                          <label className="field span-all">
                            <span>Características (uma por linha)</span>
                            <textarea name="caracteristicas" rows={3} defaultValue={product.caracteristicas ?? ""} />
                          </label>
                          <label className="field">
                            <span>Preço (R$)</span>
                            <input
                              name="price"
                              inputMode="decimal"
                              defaultValue={(product.price_cents / 100).toFixed(2).replace(".", ",")}
                            />
                          </label>
                          <label className="field">
                            <span>Custo (R$)</span>
                            <input
                              name="cost"
                              inputMode="decimal"
                              defaultValue={(costCents / 100).toFixed(2).replace(".", ",")}
                            />
                          </label>
                          <label className="field">
                            <span>Estoque mínimo</span>
                            <input
                              name="min_stock"
                              inputMode="numeric"
                              defaultValue={product.min_stock}
                            />
                          </label>
                          <details className="gf-secondary span-all">
                            <summary>Dados comerciais e fiscais</summary>
                            <div className="form-grid">
                              <label className="field">
                                <span>Marca</span>
                                <input name="marca" maxLength={80} defaultValue={product.marca ?? ""} />
                              </label>
                              <label className="field">
                                <span>SKU</span>
                                <input name="sku" maxLength={60} defaultValue={product.sku ?? ""} />
                              </label>
                              <label className="field">
                                <span>NCM</span>
                                <input
                                  name="ncm"
                                  maxLength={10}
                                  inputMode="numeric"
                                  defaultValue={product.ncm ?? ""}
                                />
                              </label>
                            </div>
                          </details>
                          <VolumeFields
                            idPrefix={`produto-${product.id}`}
                            tiers={tiersByProduct.get(Number(product.id)) ?? []}
                            minQty={product.min_qty}
                            packMultiple={product.pack_multiple}
                            unit={product.unit}
                            basePriceCents={product.price_cents}
                          />
                          <label className="field checkbox span-all">
                            <input type="checkbox" name="active" value="1" defaultChecked />
                            <span>Produto ativo</span>
                          </label>
                        </div>
                        <button type="submit" className="btn btn-primary btn-sm">
                          Salvar alterações
                        </button>
                      </form>

                      <form action={adjustStock} className="stack adjust">
                        <input type="hidden" name="id" value={product.id} />
                        <label className="field">
                          <span>Ajuste de estoque (use − para saída)</span>
                          <input name="delta" inputMode="numeric" defaultValue="0" />
                        </label>
                        <label className="field">
                          <span>Motivo</span>
                          <input name="reason" placeholder="Compra, perda, contagem" />
                        </label>
                        <button type="submit" className="btn btn-sm">
                          Aplicar ajuste
                        </button>
                      </form>
                    </details>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </>
  );
}
