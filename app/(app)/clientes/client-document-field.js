"use client";

import { formatCnpjAddress } from "@/lib/cnpj-format";
import { CnpjLookupField } from "../cnpj-lookup-field";

const FIELD_LABELS = { name: "Nome", phone: "Telefone", address: "Endereço" };

/**
 * CPF/CNPJ do cliente: máscara de CPF até 11 dígitos e de CNPJ acima disso. A busca na
 * Receita só dispara com 14 dígitos de CNPJ válido (nunca para CPF) e preenche nome,
 * telefone e endereço que ainda estiverem vazios.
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
        phone: data.telefone,
        address: formatCnpjAddress(data),
      })}
    />
  );
}
