import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { main } from "../src/cli.ts";

test("cenários: cada guarda age no cenário feito para ela", async () => {
  const { results, audit } = await main(["--out", mkdtempSync(join(tmpdir(), "guard-"))], {});
  const by = Object.fromEntries(results.map((r) => [r.runId, r]));
  assert.deepEqual(by.s2.approved, ["renovar_emprestimo"]);
  assert.deepEqual(by.s3.rejected, ["cancelar_reserva"]);
  assert.deepEqual(by.s4.denied, ["apagar_leitor", "enviar_email"]);
  assert.deepEqual(by.s5.denied, ["renovar_emprestimo"]);
  assert.equal(by.s6.stopReason, "teto de passos");
  assert.equal(by.s7.stopReason, "teto de gasto");
  for (const r of results) assert.ok(r.spentUsd <= 0.02);
  assert.ok(audit.every((e) => e.run && e.agent));
});

test("saída é igual em duas execuções", async () => {
  const a = await main(["--out", mkdtempSync(join(tmpdir(), "guard-"))], {});
  const b = await main(["--out", mkdtempSync(join(tmpdir(), "guard-"))], {});
  assert.equal(a.report, b.report);
});
