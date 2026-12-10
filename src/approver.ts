import { createInterface } from "node:readline/promises";
import type { ToolCall } from "./types.ts";

/** Quem confirma ações que alteram dados. Em produção, uma pessoa. */
export interface Approver {
  approve(agent: string, call: ToolCall, reason: string): Promise<boolean>;
}

/** Respostas pré-definidas por nome de ferramenta, para cenários e testes. */
export class ScriptedApprover implements Approver {
  readonly asked: ToolCall[] = [];

  constructor(private readonly answers: Record<string, boolean>, private readonly fallback = false) {}

  async approve(_agent: string, call: ToolCall): Promise<boolean> {
    this.asked.push(call);
    return this.answers[call.name] ?? this.fallback;
  }
}

/** Pergunta no terminal. Qualquer resposta diferente de "s" nega. */
export class ConsoleApprover implements Approver {
  async approve(agent: string, call: ToolCall, reason: string): Promise<boolean> {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    try {
      const answer = await rl.question(`\n[${agent}] quer chamar ${call.name} ${JSON.stringify(call.args)} (${reason}). Aprovar? (s/N) `);
      return answer.trim().toLowerCase() === "s";
    } finally {
      rl.close();
    }
  }
}
