import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import {
  compareBaseline,
  evaluateAssertion,
  evaluateCases,
  getJsonPath,
  parseCases,
  renderMarkdown,
} from "../src/index.js";

const execFileAsync = promisify(execFile);

test("supports every required assertion type", () => {
  const testCase = {
    id: "all",
    output: '{"answer":"approved","items":[{"sku":"A-1"}]}',
    latency_ms: 900,
    cost_usd: 0.004,
    score: 0.93,
  };
  const assertions = [
    { type: "contains", value: "approved" },
    { type: "regex", pattern: '"sku":"A-\\d"' },
    { type: "json_path_equals", path: "$.items[0].sku", expected: "A-1" },
    { type: "max_latency", value: 1000 },
    { type: "max_cost", value: 0.01 },
    { type: "min_score", value: 0.9 },
  ];
  assert.ok(assertions.every((assertion) => evaluateAssertion(testCase, assertion).passed));
  assert.equal(evaluateAssertion({ output: { a: 1, b: 2 } }, { type: "exact", expected: { b: 2, a: 1 } }).passed, true);
});

test("reports failed assertions deterministically", () => {
  const report = evaluateCases([
    {
      id: "slow",
      output: "no",
      latency_ms: 2000,
      assertions: [
        { type: "exact", expected: "yes" },
        { type: "max_latency", value: 1000 },
      ],
    },
  ]);
  assert.equal(report.summary.failed, 1);
  assert.deepEqual(report.cases[0].assertions.map((item) => item.passed), [false, false]);
});

test("parses JSONL and rejects invalid lines with line numbers", () => {
  assert.equal(parseCases('{"id":"a"}\n{"id":"b"}\n').length, 2);
  assert.throws(() => parseCases('{"id":"a"}\nnope'), /line 2/);
});

test("compares baseline regressions and improvements", () => {
  const current = evaluateCases([
    { id: "regressed", output: "bad", assertions: [{ type: "exact", expected: "good" }] },
    { id: "improved", output: "good", assertions: [{ type: "exact", expected: "good" }] },
    { id: "new", output: "good", assertions: [{ type: "exact", expected: "good" }] },
  ]);
  const baseline = {
    summary: { passRate: 0.5 },
    cases: [
      { id: "regressed", passed: true },
      { id: "improved", passed: false },
      { id: "removed", passed: true },
    ],
  };
  const comparison = compareBaseline(current, baseline);
  assert.deepEqual(comparison.regressions, ["regressed"]);
  assert.deepEqual(comparison.improvements, ["improved"]);
  assert.deepEqual(comparison.added, ["new"]);
  assert.deepEqual(comparison.removed, ["removed"]);
  assert.ok(Math.abs(comparison.passRateDelta - 1 / 6) < Number.EPSILON);
});

test("renders markdown and resolves quoted JSON paths", () => {
  assert.equal(getJsonPath({ "a b": [{ c: 3 }] }, '$["a b"][0].c'), 3);
  const report = evaluateCases([
    { id: "a|b", output: "ok", assertions: [{ type: "contains", value: "ok" }] },
  ]);
  assert.match(renderMarkdown(report), /a\\\|b \| PASS/);
});

test("CLI writes reports and uses exit code 1 for failures", async () => {
  const dir = await mkdtemp(join(tmpdir(), "llm-regression-"));
  const cases = join(dir, "cases.jsonl");
  const json = join(dir, "report.json");
  const md = join(dir, "report.md");
  await writeFile(cases, '{"id":"x","output":"bad","assertions":[{"type":"exact","expected":"good"}]}\n');

  await assert.rejects(
    execFileAsync(process.execPath, ["src/cli.js", cases, "--json", json, "--md", md]),
    (error) => error.code === 1,
  );
  assert.equal(JSON.parse(await readFile(json, "utf8")).summary.failed, 1);
  assert.match(await readFile(md, "utf8"), /FAIL/);
});

test("CLI exits 2 for invalid input", async () => {
  await assert.rejects(
    execFileAsync(process.execPath, ["src/cli.js", "missing.jsonl"]),
    (error) => error.code === 2,
  );
});
