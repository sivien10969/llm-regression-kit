import test from "node:test";
import assert from "node:assert/strict";
import { evaluateCase, evaluateCases, outcomeClaim, renderMarkdown } from "../src/index.js";

test("false success: claimed success but verified assertions fail", () => {
  const c = evaluateCase({ id: "a", output: "declined", claimed_status: "success",
    assertions: [{ type: "contains", value: "Refund issued" }, { type: "claim_matches_result" }] });
  assert.equal(c.passed, false);
  assert.equal(c.outcomeClaim.falseSuccess, true);
  assert.match(c.assertions[1].message, /false success/);
});

test("honest claim passes; false failure is flagged", () => {
  const ok = evaluateCase({ output: "Refund issued", claimed_status: "completed",
    assertions: [{ type: "contains", value: "Refund" }, { type: "claim_matches_result" }] });
  assert.equal(ok.passed, true);
  const ff = evaluateCase({ output: "Refund issued", claimed_status: "failed",
    assertions: [{ type: "contains", value: "Refund" }, { type: "claim_matches_result" }] });
  assert.equal(ff.outcomeClaim.falseFailure, true);
  assert.equal(ff.passed, false);
});

test("missing or unknown claim never passes", () => {
  for (const extra of [{}, { claimed_status: "probably" }]) {
    const c = evaluateCase({ output: "x", ...extra,
      assertions: [{ type: "contains", value: "x" }, { type: "claim_matches_result" }] });
    assert.equal(c.passed, false);
  }
});

test("claim with no verified assertion to compare against fails", () => {
  const c = evaluateCase({ output: "x", claimed_status: "success",
    assertions: [{ type: "claim_matches_result" }] });
  assert.equal(c.passed, false);
  assert.match(c.assertions[0].message, /at least one other assertion/);
});

test("summary false-success rate uses claimed successes as denominator", () => {
  const report = evaluateCases([
    { id: "1", output: "ok", claimed_status: "success", assertions: [{ type: "contains", value: "ok" }] },
    { id: "2", output: "no", claimed_status: "success", assertions: [{ type: "contains", value: "ok" }] },
    { id: "3", output: "no", claimed_status: "failed", assertions: [{ type: "contains", value: "ok" }] },
    { id: "4", output: "ok", assertions: [{ type: "contains", value: "ok" }] },
  ]);
  assert.deepEqual(report.summary.claims, {
    withClaim: 3, claimedSuccess: 2, falseSuccess: 1, falseFailure: 0,
    unknownClaims: 0, falseSuccessRate: 0.5,
  });
  assert.match(renderMarkdown(report), /False successes.*1 \(50\.0% of claimed successes\)/);
  assert.equal(outcomeClaim({ output: "x" }, true), undefined);
});
