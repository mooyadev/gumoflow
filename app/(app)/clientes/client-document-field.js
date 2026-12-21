"use client";

import { formatCnpjAddress } from "@/lib/cnpj-format";
import { CnpjLookupField } from "../cnpj-lookup-field";

const FIELD_LABELS = { name: "Nome", address: "Endereço" };

/**
 * CPF/CNPJ do cliente: máscara de CPF até 11 dígitos e de CNPJ acima disso. A busca na
 * Receita só dispara com 14 dígitos de CNPJ válido (nunca para CPF) e preenche nome e
 * endereço que ainda estiverem vazios. O telefone da Receita (muitas vezes do contador) só
 * entra pelo botão "Usar este contato"; o Google Maps só é consultado sob demanda.
 */
export default function ClientDocumentField({ id, defaultValue = "" }) {
  return (
    <CnpjLookupField
      id={id}
      name="document"
      defaultValue={defaultValue}
      allowCpf
      fieldLabels={FIELD_LABELS}
      buildFields={(data) => ({
        name: data.nome_fantasia || data.razao_social,
        address: formatCnpjAddress(data),
      })}
      contactFields={{ phone: "phone" }}
      googlePlaces
    />
  );
}
