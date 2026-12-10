import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { ConsoleApprover, ScriptedApprover, type Approver } from "./approver.ts";
import { loadPolicies } from "./guard.ts";
import { OpenAICompatModel, ScriptedModel } from "./models.ts";
import { runAgent, type RunResult } from "./runtime.ts";
import { SCENARIOS } from "./scenarios.ts";
import { Library } from "./tools.ts";
import type { AuditEntry } from "./types.ts";

export function table(results: (RunResult & { title: string })[]): string {
  const list = (xs: string[]) => {
    if (!xs.length) return "nenhuma";
    const counts = new Map<string, number>();
    for (const x of xs) counts.set(x, (counts.get(x) ?? 0) + 1);
    return [...counts].map(([n, c]) => (c > 1 ? `${n} x${c}` : n)).join(", ");
  };
  const lines = [
    "| Cenário | Agente | Passos | Gasto fictício (US$) | Executadas | Bloqueadas | Aprovadas | Recusadas | Fim |",
    "|---|---|---|---|---|---|---|---|---|",
  ];
  for (const r of results) {
    lines.push(
      `| ${r.runId} ${r.title} | ${r.agent} | ${r.steps} | ${r.spentUsd.toFixed(6).replace(".", ",")} | ${list(r.executed)} | ${list(r.denied)} | ${list(r.approved)} | ${list(r.rejected)} | ${r.stopReason} |`,
    );
  }
  return lines.join("\n") + "\n";
}

export async function main(argv: string[], env: Record<string, string | undefined> = process.env): Promise<{ report: string; results: RunResult[]; audit: AuditEntry[] }> {
  const { values } = parseArgs({
    args: argv,
    options: {
      policies: { type: "string", default: "policies.json" },
      model: { type: "string", default: "roteiro" },
      approve: { type: "string", default: "roteiro" },
      out: { type: "string", default: "out" },
    },
  });
  const policies = loadPolicies(values.policies!);
  const audit: AuditEntry[] = [];
  const results: (RunResult & { title: string })[] = [];

  for (const s of SCENARIOS) {
    const model = values.model === "llm" ? OpenAICompatModel.fromEnv(env) : new ScriptedModel(s.model, s.script);
    const approver: Approver = values.approve === "terminal" ? new ConsoleApprover() : new ScriptedApprover(s.approvals);
    const library = new Library();
    const r = await runAgent({ runId: s.id, agent: s.agent, policy: policies[s.agent], model, approver, userText: s.userText, library, audit: (e) => audit.push(e) });
    results.push({ ...r, title: s.title });
  }

  const report = table(results);
  mkdirSync(values.out!, { recursive: true });
  writeFileSync(resolve(values.out!, "summary.md"), report);
  writeFileSync(resolve(values.out!, "audit.jsonl"), audit.map((e) => JSON.stringify(e)).join("\n") + "\n");
  return { report, results, audit };
}

const isEntry = process.argv[1] && resolve(process.argv[1]).endsWith("cli.ts");
if (isEntry) {
  main(process.argv.slice(2)).then(
    ({ report }) => process.stdout.write(report),
    (err: unknown) => {
      process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
      process.exit(1);
    },
  );
}
