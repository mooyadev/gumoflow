// Etapas da foto com IA na tela ("Removendo fundo…" e "Lendo embalagem…"), puras e testáveis.
// As etapas são independentes: a leitura usa a foto original, então não precisa do fundo pronto.

export const PHOTO_AI_STEPS = Object.freeze(["fundo", "embalagem"]);

const UNEXPECTED_ERROR = "Algo deu errado ao processar a foto. Seu rascunho foi mantido.";

// Falhas só do modelo de imagem: a leitura usa outro modelo e ainda pode funcionar.
const STEP_ONLY_CODES = new Set(["provider_quota", "model_unavailable"]);

/** Recusas que valem para as duas etapas (cota da empresa, IA desligada, sessão, foto inválida). */
function blocksNextSteps(result) {
  return !result.retryable && !STEP_ONLY_CODES.has(result.code);
}

/** Etapas a rodar a partir de `start`, sem reler (nem cobrar) uma embalagem já tratada. */
export function stepsToRun(start, status = {}) {
  if (start !== "fundo") return [start];
  return ["done", "error"].includes(status.embalagem) ? ["fundo"] : [...PHOTO_AI_STEPS];
}

/**
 * Roda as etapas em sequência. Cada uma sempre termina em "done", "error" ou "skipped";
 * a falha de uma não impede a próxima, exceto quando a recusa vale para todas.
 */
export async function runPhotoAiSteps(steps, { handlers, onStatus, onFailure }) {
  let blocked = false;
  for (const key of steps) {
    if (blocked) {
      onStatus(key, "skipped");
      continue;
    }
    onStatus(key, "running");
    let result;
    try {
      result = await handlers[key]();
    } catch {
      result = { ok: false, error: UNEXPECTED_ERROR, retryable: true };
    }
    if (result.ok) {
      onStatus(key, "done");
      continue;
    }
    onStatus(key, "error");
    onFailure(key, { error: result.error, retryable: Boolean(result.retryable) });
    blocked = blocksNextSteps(result);
  }
}
