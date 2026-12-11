import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { requireCompany } from "@/lib/company";
import { getCompanyRole } from "@/lib/roles";
import { brl } from "@/lib/format";
import { all, get } from "@/lib/db";
import { photoUrl } from "@/lib/photo";
import { adjustStock, createProduct, updateProduct } from "./actions";
import ProductPhotoForm from "./product-photo";

export const metadata = { title: "Catálogo — Gumô Flow" };

const MESSAGES = {
  produto: "Produto criado.",
  salvo: "Produto atualizado.",
  estoque: "Estoque ajustado.",
};

const ERRORS = {
  dados: "Preencha o nome e o código do produto.",
  codigo: "Este código já existe em outro produto desta empresa.",
  ajuste: "Digite uma quantidade de ajuste diferente de zero.",
  negativo: "O ajuste deixaria o estoque negativo.",
  dono: "Só o dono da empresa pode mudar o catálogo.",
};

export default async function CatalogPage({ searchParams }) {
  const user = await requireUser();
  const company = await requireCompany(user.id);
  const role = await getCompanyRole(user, company.id);
  const canEdit = role === "dono";
  const params = await searchParams;
  const query = String(params?.q ?? "").trim();
  const ok = MESSAGES[params?.ok];
  const error = ERRORS[params?.erro];

  const like = `%${query}%`;
  const products = await all(
    `SELECT p.*, EXISTS (SELECT 1 FROM product_images pi WHERE pi.product_id = p.id) AS has_image
       FROM products p
      WHERE p.company_id = ? AND p.active = 1
        AND (p.name LIKE ? OR p.code LIKE ? OR p.category LIKE ?)
      ORDER BY p.category, p.name`,
    [company.id, like, like, like],
  );

  const lowStock = (
    await get(
      "SELECT COUNT(*) AS total FROM products WHERE company_id = ? AND active = 1 AND stock <= min_stock",
      [company.id],
    )
  ).total;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Catálogo</h1>
          <p className="muted">
            {products.length} produtos ativos · {lowStock} no estoque mínimo
          </p>
        </div>
        {canEdit && (
          <Link href="/importar?tipo=produtos" className="btn">
            Importar planilha
          </Link>
        )}
      </div>

      {ok && <p className="ok">{ok}</p>}
      {error && <p className="alert">{error}</p>}

      <form className="search-box" action="/catalogo" method="get">
        <input
          type="search"
          name="q"
          defaultValue={query}
          placeholder="Buscar por nome, código ou categoria"
          aria-label="Buscar produto"
        />
        <button type="submit" className="btn">
          Buscar
        </button>
      </form>

      {canEdit && (
      <details className="card new-product">
        <summary>+ Novo produto</summary>
        <form action={createProduct} className="form-grid">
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
            <input name="unit" placeholder="un" />
          </label>
          <label className="field">
            <span>Preço (R$)</span>
            <input name="price" inputMode="decimal" placeholder="89,90" />
          </label>
          <label className="field">
            <span>Estoque inicial</span>
            <input name="stock" inputMode="numeric" placeholder="0" />
          </label>
          <label className="field">
            <span>Estoque mínimo</span>
            <input name="min_stock" inputMode="numeric" placeholder="0" />
          </label>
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
        </div>
      ) : (
        <div className="product-grid">
          {products.map((product) => {
            const low = product.stock <= product.min_stock;
            const src = photoUrl(product);
            return (
              <article key={product.id} className="card product">
                {src ? (
                  <img
                    className="product-photo"
                    src={src}
                    alt={product.name}
                    loading="lazy"
                    width="400"
                    height="300"
                  />
                ) : (
                  <div className="product-photo placeholder" aria-hidden="true">
                    {(product.category || "?").trim().charAt(0).toUpperCase()}
                  </div>
                )}

                <div className="row-between">
                  <span className="badge badge-plain">{product.category}</span>
                  <span className="mono muted">{product.code}</span>
                </div>

                <h3>{product.name}</h3>

                <div className="row-between product-numbers">
                  <span className="price">
                    {brl(product.price_cents)}
                    <small className="muted"> / {product.unit}</small>
                  </span>
                  <span className={low ? "stock low" : "stock"}>
                    {product.stock} em estoque
                  </span>
                </div>

                {low && <p className="small low-note">No estoque mínimo ({product.min_stock}).</p>}

                {canEdit && (
                <details className="manage">
                  <summary>Editar e ajustar</summary>

                  <ProductPhotoForm id={product.id} hasPhoto={Boolean(src)} />

                  <form action={updateProduct} className="stack photo-divider">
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
                        <input name="unit" defaultValue={product.unit} />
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
                        <span>Estoque mínimo</span>
                        <input name="min_stock" inputMode="numeric" defaultValue={product.min_stock} />
                      </label>
                      <label className="field checkbox">
                        <input type="checkbox" name="active" value="1" defaultChecked />
                        <span>Produto ativo</span>
                      </label>
                    </div>
                    <button type="submit" className="btn btn-primary btn-sm">
                      Salvar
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
              </article>
            );
          })}
        </div>
      )}
    </>
  );
}
