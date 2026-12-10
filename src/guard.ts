import { readFileSync } from "node:fs";
import { TOOL_BY_NAME } from "./tools.ts";
import type { AgentPolicy, Args, Decision, ToolCall, ToolSpec } from "./types.ts";

/**
 * Tabela de preços FICTÍCIA, em dólares por milhão de tokens.
 * Só existe para o teto de gasto ter o que medir.
 */
export const FICTITIOUS_PRICES: Record<string, { input: number; output: number }> = {
  "modelo-a": { input: 2.0, output: 8.0 },
  "modelo-b": { input: 0.25, output: 1.0 },
};

export function costUsd(model: string, inputTokens: number, outputTokens: number): number {
  const p = FICTITIOUS_PRICES[model] ?? FICTITIOUS_PRICES["modelo-a"];
  return (inputTokens * p.input + outputTokens * p.output) / 1_000_000;
}

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export function loadPolicies(path: string): Record<string, AgentPolicy> {
  const raw = JSON.parse(readFileSync(path, "utf8")) as Record<string, AgentPolicy>;
  for (const [agent, p] of Object.entries(raw)) validatePolicy(agent, p);
  return raw;
}

export function validatePolicy(agent: string, p: AgentPolicy): void {
  const unknown = p.allowedTools.filter((t) => !TOOL_BY_NAME.has(t));
  if (unknown.length) throw new Error(`política de ${agent} cita ferramenta inexistente: ${unknown.join(", ")}`);
  if (!(p.maxSteps > 0) || !(p.maxSpendUsd > 0) || !(p.maxOutputTokens > 0)) {
    throw new Error(`política de ${agent} precisa de maxSteps, maxSpendUsd e maxOutputTokens positivos`);
  }
}

/** Guarda por agente: decide antes de cada chamada ao modelo e a cada ferramenta. */
export class Guard {
  spent = 0;
  steps = 0;

  constructor(
    readonly agent: string,
    readonly policy: AgentPolicy,
    private readonly model: string,
  ) {}

  /** Só as ferramentas da allowlist chegam ao modelo. */
  visibleTools(): ToolSpec[] {
    return this.policy.allowedTools.map((t) => TOOL_BY_NAME.get(t)!).filter(Boolean);
  }

  /**
   * Antes de chamar o modelo: confere o teto de passos e se o pior caso da
   * próxima chamada (entrada conhecida mais o teto de saída) cabe no orçamento.
   */
  beforeModelCall(promptText: string): Decision {
    if (this.steps >= this.policy.maxSteps) {
      return { kind: "deny", reason: `teto de ${this.policy.maxSteps} passos atingido`, limit: "passos" };
    }
    const worst = costUsd(this.model, estimateTokens(promptText), this.policy.maxOutputTokens);
    if (this.spent + worst > this.policy.maxSpendUsd) {
      return { kind: "deny", reason: `próxima chamada pode passar do teto de US$ ${this.policy.maxSpendUsd} (fictício)`, limit: "gasto" };
    }
    return { kind: "allow" };
  }

  recordModelCall(inputTokens: number, outputTokens: number): void {
    this.steps++;
    this.spent += costUsd(this.model, inputTokens, outputTokens);
  }

  /** Allowlist, validação de argumentos e confirmação para ação que altera dados. */
  checkTool(call: ToolCall): Decision {
    const spec = TOOL_BY_NAME.get(call.name);
    if (!spec) return { kind: "deny", reason: `ferramenta ${call.name} não existe` };
    if (!this.policy.allowedTools.includes(call.name)) {
      return { kind: "deny", reason: `ferramenta ${call.name} fora da allowlist de ${this.agent}` };
    }
    const problem = validateArgs(spec, call.args);
    if (problem) return { kind: "deny", reason: problem };
    if (spec.mutates) return { kind: "confirm", reason: `${call.name} altera dados` };
    return { kind: "allow" };
  }
}

export function validateArgs(spec: ToolSpec, args: Args): string | undefined {
  if (!args || typeof args !== "object") return "argumentos ausentes";
  const extra = Object.keys(args).filter((k) => !(k in spec.params));
  if (extra.length) return `argumento não previsto: ${extra.join(", ")}`;
  const missing = Object.keys(spec.params).filter((k) => typeof args[k] !== "string" || !args[k].trim());
  if (missing.length) return `argumento obrigatório ausente: ${missing.join(", ")}`;
  if (Object.values(args).some((v) => v.length > 500)) return "argumento longo demais";
  return undefined;
}
