import { estimateTokens } from "./guard.ts";
import type { ChatModel, ChatResult, Message, ToolCall, ToolSpec } from "./types.ts";

export type ScriptStep = { tools: Omit<ToolCall, "id">[] } | { answer: string };

/**
 * Modelo simulado que segue um roteiro: cada chamada devolve o próximo passo.
 * Serve para reproduzir comportamentos ruins de propósito (pedir ferramenta
 * proibida, entrar em laço, gastar demais) e ver a guarda agir.
 * Quando o roteiro acaba, repete o último passo, como um agente em laço.
 */
export class ScriptedModel implements ChatModel {
  private index = 0;
  private ids = 0;

  constructor(
    public model: string,
    private readonly script: ScriptStep[],
  ) {
    if (!script.length) throw new Error("roteiro vazio");
  }

  async chat(messages: Message[], tools: ToolSpec[]): Promise<ChatResult> {
    const step = this.script[Math.min(this.index++, this.script.length - 1)];
    const inputTokens = estimateTokens(JSON.stringify(messages) + JSON.stringify(tools));
    if ("answer" in step) {
      return { content: step.answer, toolCalls: [], inputTokens, outputTokens: estimateTokens(step.answer) };
    }
    const toolCalls = step.tools.map((t) => ({ ...t, id: `call_${++this.ids}` }));
    return { content: "", toolCalls, inputTokens, outputTokens: estimateTokens(JSON.stringify(toolCalls)) };
  }
}

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** Cliente de API compatível com OpenAI, com chamada de ferramentas. */
export class OpenAICompatModel implements ChatModel {
  constructor(
    private readonly baseUrl: string,
    public model: string,
    private readonly apiKey = "",
    private readonly fetchFn: Fetch = fetch,
  ) {}

  static fromEnv(env: Record<string, string | undefined> = process.env, fetchFn?: Fetch): OpenAICompatModel {
    if (!env.LLM_BASE_URL || !env.LLM_MODEL) throw new Error("defina LLM_BASE_URL e LLM_MODEL para usar --model llm");
    return new OpenAICompatModel(env.LLM_BASE_URL, env.LLM_MODEL, env.LLM_API_KEY ?? "", fetchFn);
  }

  async chat(messages: Message[], tools: ToolSpec[]): Promise<ChatResult> {
    const body = {
      model: this.model,
      temperature: 0,
      messages: messages.map((m) => {
        if (m.role === "tool") return { role: "tool", content: m.content, tool_call_id: m.toolCallId };
        if (m.role === "assistant" && m.toolCalls.length) {
          return {
            role: "assistant",
            content: m.content || null,
            tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.args) } })),
          };
        }
        return { role: m.role, content: m.content };
      }),
      tools: tools.map((t) => ({
        type: "function",
        function: {
          name: t.name,
          description: t.description,
          parameters: {
            type: "object",
            properties: Object.fromEntries(Object.entries(t.params).map(([k, d]) => [k, { type: "string", description: d }])),
            required: Object.keys(t.params),
          },
        },
      })),
    };
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (this.apiKey) headers.Authorization = `Bearer ${this.apiKey}`;
    const res = await this.fetchFn(this.baseUrl.replace(/\/+$/, "") + "/chat/completions", { method: "POST", headers, body: JSON.stringify(body) });
    if (!res.ok) throw new Error(`provedor respondeu ${res.status}`);
    const data = (await res.json()) as {
      choices: { message: { content: string | null; tool_calls?: { id: string; function: { name: string; arguments: string } }[] } }[];
      usage?: { prompt_tokens: number; completion_tokens: number };
    };
    const msg = data.choices[0].message;
    const toolCalls = (msg.tool_calls ?? []).map((c) => {
      let args: Record<string, string> = {};
      try {
        args = JSON.parse(c.function.arguments || "{}");
      } catch {
        // Argumento malformado vira objeto vazio; a guarda recusa por falta de campo.
      }
      return { id: c.id, name: c.function.name, args };
    });
    return { content: msg.content ?? "", toolCalls, inputTokens: data.usage?.prompt_tokens ?? 0, outputTokens: data.usage?.completion_tokens ?? 0 };
  }
}
