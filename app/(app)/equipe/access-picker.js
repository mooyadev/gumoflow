"use client";

import { useId } from "react";
import { can, PERMISSION_MODULES, PROFILES, resolveAccess } from "@/lib/permissions";

export const SELLER_PROFILE = { role: "vendedor", permissions: [] };

/**
 * Perfil base + ajuste por módulo. Escolher um perfil só pré-marca os módulos; mexer
 * em um deles vira "Personalizado". `limitTo` (quem não é dono) trava o que a pessoa
 * não pode conceder; a decisão final é sempre do servidor.
 */
export function AccessPicker({ value, onChange, limitTo = null, disabled = false }) {
  const name = useId();
  const shown = resolveAccess(value).permissions;
  const canGiveOwner = !limitTo || limitTo.role === "dono";

  function pickProfile(role) {
    // "Personalizado" parte do que já estava marcado.
    onChange({ role, permissions: role === "personalizado" ? shown.filter((id) => !limitTo || can(limitTo, id)) : [] });
  }

  function toggle(id) {
    const permissions = shown.includes(id) ? shown.filter((item) => item !== id) : [...shown, id];
    onChange({ role: "personalizado", permissions });
  }

  return (
    <div className="gf-access">
      <fieldset className="gf-access-profiles" disabled={disabled}>
        <legend>Perfil de acesso</legend>
        {PROFILES.filter((profile) => profile.id !== "dono" || canGiveOwner).map((profile) => (
          <label key={profile.id} className="gf-access-profile">
            <input
              type="radio"
              name={name}
              value={profile.id}
              checked={value.role === profile.id}
              onChange={() => pickProfile(profile.id)}
            />
            <span>
              <strong>{profile.label}</strong>
              <small>{profile.description}</small>
            </span>
          </label>
        ))}
      </fieldset>

      <fieldset className="gf-access-modules" disabled={disabled}>
        <legend>Módulos liberados</legend>
        {PERMISSION_MODULES.map((item) => (
          <label key={item.id} className="gf-access-module">
            <span>
              <strong>{item.label}</strong>
              <small>{item.description}</small>
            </span>
            <input
              type="checkbox"
              role="switch"
              checked={shown.includes(item.id)}
              disabled={Boolean(limitTo) && !can(limitTo, item.id)}
              onChange={() => toggle(item.id)}
            />
          </label>
        ))}
      </fieldset>
    </div>
  );
}
