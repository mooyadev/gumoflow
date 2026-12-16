// Endereço da foto de um produto.
// A foto enviada pela equipe tem prioridade sobre a imagem do catálogo de exemplo.
export function photoUrl(product) {
  if (!product) return null;
  if (product.has_image) {
    const version = product.image_updated_at
      ? `?v=${encodeURIComponent(product.image_updated_at)}`
      : "";
    return `/produtos/${product.id}/foto${version}`;
  }
  if (product.image_url) return product.image_url;
  return null;
}
