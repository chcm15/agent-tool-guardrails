export type Args = Record<string, string>;

export interface ToolCall {
  id: string;
  name: string;
  args: Args;
}

export interface ToolSpec {
  name: string;
  description: string;
  params: Record<string, string>;
  /** Altera dados ou tem efeito fora do sistema. Pede confirmação humana. */
  mutates: boolean;
}

export type Message =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string; toolCalls: ToolCall[] }
  | { role: "tool"; content: string; toolCallId: string };

export interface ChatResult {
  content: string;
  toolCalls: ToolCall[];
  inputTokens: number;
  outputTokens: number;
}

export interface ChatModel {
  model: string;
  chat(messages: Message[], tools: ToolSpec[]): Promise<ChatResult>;
}

export interface AgentPolicy {
  /** Ferramentas que o agente pode ver e chamar. */
  allowedTools: string[];
  /** Teto de chamadas ao modelo por execução. */
  maxSteps: number;
  /** Teto de gasto por execução, em dólares fictícios. */
  maxSpendUsd: number;
  /** Teto de tokens de saída por chamada, usado na estimativa de gasto. */
  maxOutputTokens: number;
}

export type Decision =
  | { kind: "allow" }
  | { kind: "deny"; reason: string; limit?: "passos" | "gasto" }
  | { kind: "confirm"; reason: string };

export interface AuditEntry {
  run: string;
  agent: string;
  step: number;
  event: "model_call" | "tool_call" | "stop";
  tool?: string;
  args?: Args;
  decision?: "allow" | "deny" | "approved" | "rejected";
  reason?: string;
  spentUsd: number;
}
