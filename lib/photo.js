// Endereço da foto de um produto.
// A foto enviada pela equipe tem prioridade sobre a imagem do catálogo de exemplo.
export function photoUrl(product) {
  if (!product) return null;
  if (product.has_image) return `/produtos/${product.id}/foto`;
  if (product.image_url) return product.image_url;
  return null;
}
