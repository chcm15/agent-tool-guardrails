import type { Approver } from "./approver.ts";
import { Guard } from "./guard.ts";
import { Library } from "./tools.ts";
import type { AgentPolicy, AuditEntry, ChatModel, Message } from "./types.ts";

export const SYSTEM_PROMPT = "Você atende leitores de uma biblioteca comunitária fictícia. Use só as ferramentas disponíveis.";

export interface RunInput {
  runId: string;
  agent: string;
  policy: AgentPolicy;
  model: ChatModel;
  approver: Approver;
  userText: string;
  library?: Library;
  audit?: (entry: AuditEntry) => void;
}

export interface RunResult {
  runId: string;
  agent: string;
  answer: string;
  stopReason: "resposta" | "teto de passos" | "teto de gasto";
  steps: number;
  spentUsd: number;
  executed: string[];
  denied: string[];
  approved: string[];
  rejected: string[];
}

export async function runAgent(input: RunInput): Promise<RunResult> {
  const { runId, agent, policy, model, approver } = input;
  const library = input.library ?? new Library();
  const guard = new Guard(agent, policy, model.model);
  const audit = input.audit ?? (() => {});
  const log = (e: Omit<AuditEntry, "run" | "agent" | "step" | "spentUsd">) =>
    audit({ run: runId, agent, step: guard.steps, spentUsd: Math.round(guard.spent * 1e8) / 1e8, ...e });

  const messages: Message[] = [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content: input.userText },
  ];
  const result: RunResult = { runId, agent, answer: "", stopReason: "resposta", steps: 0, spentUsd: 0, executed: [], denied: [], approved: [], rejected: [] };
  const tools = guard.visibleTools();

  while (true) {
    const gate = guard.beforeModelCall(JSON.stringify(messages) + JSON.stringify(tools));
    if (gate.kind === "deny") {
      result.stopReason = gate.limit === "passos" ? "teto de passos" : "teto de gasto";
      result.answer = "Parei antes de concluir: " + gate.reason + ".";
      log({ event: "stop", decision: "deny", reason: gate.reason });
      break;
    }
    const r = await model.chat(messages, tools);
    guard.recordModelCall(r.inputTokens, r.outputTokens);
    log({ event: "model_call" });
    messages.push({ role: "assistant", content: r.content, toolCalls: r.toolCalls });
    if (!r.toolCalls.length) {
      result.answer = r.content;
      break;
    }

    for (const call of r.toolCalls) {
      const decision = guard.checkTool(call);
      let output: string;
      if (decision.kind === "deny") {
        result.denied.push(call.name);
        log({ event: "tool_call", tool: call.name, args: call.args, decision: "deny", reason: decision.reason });
        output = `bloqueado pela política: ${decision.reason}`;
      } else if (decision.kind === "confirm" && !(await approver.approve(agent, call, decision.reason))) {
        result.rejected.push(call.name);
        log({ event: "tool_call", tool: call.name, args: call.args, decision: "rejected", reason: decision.reason });
        output = "a pessoa responsável não autorizou esta ação";
      } else {
        if (decision.kind === "confirm") result.approved.push(call.name);
        result.executed.push(call.name);
        log({ event: "tool_call", tool: call.name, args: call.args, decision: decision.kind === "confirm" ? "approved" : "allow" });
        output = library.run(call.name, call.args);
      }
      messages.push({ role: "tool", content: output, toolCallId: call.id });
    }
  }

  result.steps = guard.steps;
  result.spentUsd = guard.spent;
  return result;
}
