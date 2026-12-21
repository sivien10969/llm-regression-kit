import assert from "node:assert/strict";
import test from "node:test";
import { evaluateAssertion, evaluateCases, modelReceipt, renderMarkdown } from "../src/index.js";

const base = { id: "case", output: "ok" };

test("served_matches_requested passes on an exact match and fails on substitution", () => {
  const ok = evaluateAssertion(
    { ...base, requested_model: "model-pro", served_model: "model-pro" },
    { type: "served_matches_requested" },
  );
  assert.equal(ok.passed, true);

  const swapped = evaluateAssertion(
    { ...base, requested_model: "model-pro", served_model: "model-mini" },
    { type: "served_matches_requested" },
  );
  assert.equal(swapped.passed, false);
  assert.match(swapped.message, /silent substitution/);
});

test("dated snapshot aliases count as a match only when declared", () => {
  const testCase = {
    ...base,
    requested_model: "model-pro",
    served_model: "model-pro-2026-12-01",
  };
  assert.equal(evaluateAssertion(testCase, { type: "served_matches_requested" }).passed, false);
  assert.equal(
    evaluateAssertion(testCase, {
      type: "served_matches_requested",
      aliases: ["model-pro-2026-12-01"],
    }).passed,
    true,
  );
});

test("missing receipt fields fail instead of passing silently", () => {
  const noServed = evaluateAssertion(
    { ...base, requested_model: "model-pro" },
    { type: "served_matches_requested" },
  );
  assert.equal(noServed.passed, false);
  assert.match(noServed.message, /served_model=missing/);

  const equals = evaluateAssertion(base, { type: "served_model_equals", value: "model-pro" });
  assert.equal(equals.passed, false);
  assert.match(equals.message, /served_model is missing/);
});

test("served_model_equals reads response_model as an alias field", () => {
  const result = evaluateAssertion(
    { ...base, response_model: "model-pro" },
    { type: "served_model_equals", expected: "model-pro" },
  );
  assert.equal(result.passed, true);
});

test("billed_matches_served catches paying for a bigger model than served", () => {
  const result = evaluateAssertion(
    { ...base, served_model: "model-mini", billed_model: "model-pro" },
    { type: "billed_matches_served" },
  );
  assert.equal(result.passed, false);
  assert.match(result.message, /billed for model-pro but served by model-mini/);
});

test("model_receipt_complete requires requested, served, and a parseable timestamp", () => {
  const complete = evaluateAssertion(
    {
      ...base,
      requested_model: "model-pro",
      served_model: "model-pro",
      recorded_at: "2026-12-21T14:03:35+08:00",
    },
    { type: "model_receipt_complete" },
  );
  assert.equal(complete.passed, true);

  const badTime = evaluateAssertion(
    { ...base, requested_model: "model-pro", served_model: "model-pro", recorded_at: "yesterday" },
    { type: "model_receipt_complete" },
  );
  assert.equal(badTime.passed, false);
  assert.match(badTime.message, /recorded_at/);
});

test("report summary counts identity mismatches and markdown shows the receipt table", () => {
  const report = evaluateCases([
    {
      id: "match",
      output: "ok",
      requested_model: "model-pro",
      served_model: "model-pro",
      billed_model: "model-pro",
      assertions: [{ type: "served_matches_requested" }],
    },
    {
      id: "swapped",
      output: "ok",
      requested_model: "model-pro",
      served_model: "model-mini",
      billed_model: "model-pro",
      assertions: [{ type: "served_matches_requested" }],
    },
    {
      id: "no-receipt",
      output: "ok",
      assertions: [{ type: "contains", value: "ok" }],
    },
  ]);
  assert.deepEqual(report.summary.identity, {
    withReceipt: 2,
    mismatches: 1,
    billedMismatches: 1,
    missingServed: 0,
  });
  assert.equal(report.cases[1].modelReceipt.mismatch, true);
  assert.equal(report.cases[2].modelReceipt, undefined);

  const markdown = renderMarkdown(report);
  assert.match(markdown, /## Model identity/);
  assert.match(markdown, /\| swapped \| model-pro \| model-mini \| model-pro \|/);
});

test("cases without any receipt fields keep the old report shape", () => {
  const report = evaluateCases([
    { id: "plain", output: "ok", assertions: [{ type: "contains", value: "ok" }] },
  ]);
  assert.equal(report.summary.identity, undefined);
  assert.equal(modelReceipt({ output: "ok" }), undefined);
  assert.doesNotMatch(renderMarkdown(report), /Model identity/);
});

test("invalid assertion shapes throw instead of guessing", () => {
  assert.throws(
    () => evaluateAssertion(base, { type: "served_model_equals" }),
    /requires a model id/,
  );
  assert.throws(
    () =>
      evaluateAssertion(
        { ...base, requested_model: "a", served_model: "b" },
        { type: "served_matches_requested", aliases: "b" },
      ),
    /aliases must be an array/,
  );
});
