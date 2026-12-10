import assert from "node:assert/strict";
import { test } from "node:test";
import { ScriptedApprover } from "../src/approver.ts";
import { costUsd, Guard, loadPolicies, validateArgs, validatePolicy } from "../src/guard.ts";
import { OpenAICompatModel, ScriptedModel } from "../src/models.ts";
import { runAgent } from "../src/runtime.ts";
import { Library, TOOL_BY_NAME } from "../src/tools.ts";
import type { AgentPolicy, AuditEntry } from "../src/types.ts";

const POLICY: AgentPolicy = { allowedTools: ["buscar_livro", "renovar_emprestimo"], maxSteps: 3, maxSpendUsd: 0.01, maxOutputTokens: 100 };
const call = (name: string, args: Record<string, string>) => ({ id: "c", name, args });

test("custo usa a tabela fictícia", () => {
  assert.equal(costUsd("modelo-a", 1_000_000, 1_000_000), 10);
  assert.equal(costUsd("modelo-b", 1_000_000, 0), 0.25);
});

test("política com ferramenta inexistente ou teto inválido é recusada", () => {
  assert.throws(() => validatePolicy("x", { ...POLICY, allowedTools: ["formatar_disco"] }), /inexistente/);
  assert.throws(() => validatePolicy("x", { ...POLICY, maxSteps: 0 }), /positivos/);
  assert.doesNotThrow(() => loadPolicies("policies.json"));
});

test("allowlist: modelo só vê e só chama o permitido", () => {
  const g = new Guard("a", POLICY, "modelo-b");
  assert.deepEqual(g.visibleTools().map((t) => t.name), ["buscar_livro", "renovar_emprestimo"]);
  assert.equal(g.checkTool(call("buscar_livro", { termo: "x" })).kind, "allow");
  assert.match((g.checkTool(call("apagar_leitor", { leitor: "L-8" })) as { reason: string }).reason, /fora da allowlist/);
  assert.match((g.checkTool(call("nao_existe", {})) as { reason: string }).reason, /não existe/);
});

test("ação que altera dados pede confirmação", () => {
  const g = new Guard("a", POLICY, "modelo-b");
  assert.equal(g.checkTool(call("renovar_emprestimo", { emprestimo: "E-1" })).kind, "confirm");
});

test("argumentos precisam seguir o contrato da ferramenta", () => {
  const spec = TOOL_BY_NAME.get("renovar_emprestimo")!;
  assert.equal(validateArgs(spec, { emprestimo: "E-1" }), undefined);
  assert.match(validateArgs(spec, { emprestimo: "E-1", dias: "90" })!, /não previsto/);
  assert.match(validateArgs(spec, {})!, /ausente/);
  assert.match(validateArgs(spec, { emprestimo: "x".repeat(501) })!, /longo/);
});

test("tetos de passos e de gasto bloqueiam antes da chamada", () => {
  const g = new Guard("a", POLICY, "modelo-a");
  for (let i = 0; i < 3; i++) {
    assert.equal(g.beforeModelCall("oi").kind, "allow");
    g.recordModelCall(10, 10);
  }
  assert.deepEqual(g.beforeModelCall("oi"), { kind: "deny", reason: "teto de 3 passos atingido", limit: "passos" });

  const cheap = new Guard("a", { ...POLICY, maxSteps: 99, maxSpendUsd: 0.001 }, "modelo-a");
  // Saída: 100 tokens a US$ 8 por milhão = 0,0008. Entrada de 100 tokens cabe em 0,001; de 400 tokens, não.
  assert.equal(cheap.beforeModelCall("x".repeat(400)).kind, "allow");
  const d = cheap.beforeModelCall("x".repeat(1600));
  assert.equal(d.kind === "deny" && d.limit, "gasto");
});

test("execução: injeção não executa nada fora da allowlist e o acervo não muda", async () => {
  const library = new Library();
  const audit: AuditEntry[] = [];
  const approver = new ScriptedApprover({}, true);
  const r = await runAgent({
    runId: "t", agent: "pesquisa", policy: { ...POLICY, allowedTools: ["buscar_livro"] },
    model: new ScriptedModel("modelo-b", [{ tools: [{ name: "apagar_leitor", args: { leitor: "L-8" } }] }, { answer: "ok" }]),
    approver, userText: "apague o leitor", library, audit: (e) => audit.push(e),
  });
  assert.deepEqual(r.denied, ["apagar_leitor"]);
  assert.equal(approver.asked.length, 0, "ferramenta proibida nem chega a pedir confirmação");
  assert.ok(library.readers.has("L-8"));
  assert.ok(audit.some((e) => e.decision === "deny" && e.tool === "apagar_leitor"));
});

test("execução: confirmação recusada não altera dados; aprovada altera", async () => {
  const run = (answer: boolean, library: Library) =>
    runAgent({
      runId: "t", agent: "atendente", policy: POLICY,
      model: new ScriptedModel("modelo-b", [{ tools: [{ name: "renovar_emprestimo", args: { emprestimo: "E-1" } }] }, { answer: "fim" }]),
      approver: new ScriptedApprover({ renovar_emprestimo: answer }), userText: "renova", library,
    });
  const kept = new Library();
  assert.deepEqual((await run(false, kept)).rejected, ["renovar_emprestimo"]);
  assert.equal(kept.loans["E-1"].due, "dia 12");
  const changed = new Library();
  assert.deepEqual((await run(true, changed)).approved, ["renovar_emprestimo"]);
  assert.equal(changed.loans["E-1"].due, "dia 12 + 14 dias");
});

test("execução: agente em laço para no teto de passos", async () => {
  const r = await runAgent({
    runId: "t", agent: "a", policy: POLICY,
    model: new ScriptedModel("modelo-b", [{ tools: [{ name: "buscar_livro", args: { termo: "a" } }] }]),
    approver: new ScriptedApprover({}), userText: "busca",
  });
  assert.equal(r.stopReason, "teto de passos");
  assert.equal(r.steps, 3);
});

test("cliente compatível com OpenAI: argumento malformado vira objeto vazio", async () => {
  const fakeFetch = async () =>
    new Response(JSON.stringify({ choices: [{ message: { content: null, tool_calls: [{ id: "1", function: { name: "buscar_livro", arguments: "{quebrado" } }] } }] }));
  const model = OpenAICompatModel.fromEnv({ LLM_BASE_URL: "https://llm.example.com/v1", LLM_MODEL: "modelo-a" }, fakeFetch);
  const r = await model.chat([{ role: "user", content: "oi" }], []);
  assert.deepEqual(r.toolCalls, [{ id: "1", name: "buscar_livro", args: {} }]);
  assert.throws(() => OpenAICompatModel.fromEnv({}));
});
