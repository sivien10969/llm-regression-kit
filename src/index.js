const SUPPORTED_ASSERTIONS = new Set([
  "exact",
  "contains",
  "regex",
  "json_path_equals",
  "max_latency",
  "max_cost",
  "min_score",
  "served_model_equals",
  "served_matches_requested",
  "billed_matches_served",
  "model_receipt_complete",
  "claim_matches_result",
]);

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (isPlainObject(value)) {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, canonical(value[key])]),
    );
  }
  return value;
}

export function deepEqual(a, b) {
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}

function outputText(output) {
  return typeof output === "string" ? output : JSON.stringify(output);
}

function outputJson(output) {
  if (typeof output !== "string") return output;
  try {
    return JSON.parse(output);
  } catch {
    return undefined;
  }
}

export function getJsonPath(value, path) {
  if (typeof path !== "string" || !path.startsWith("$")) {
    throw new TypeError(`Invalid JSON path: ${path}`);
  }

  const tokens = [];
  let rest = path.slice(1);
  while (rest.length > 0) {
    let match = rest.match(/^\.([A-Za-z_$][\w$]*)/);
    if (match) {
      tokens.push(match[1]);
      rest = rest.slice(match[0].length);
      continue;
    }
    match = rest.match(/^\[(\d+)\]/);
    if (match) {
      tokens.push(Number(match[1]));
      rest = rest.slice(match[0].length);
      continue;
    }
    match = rest.match(/^\["((?:\\.|[^"\\])*)"\]/);
    if (match) {
      tokens.push(JSON.parse(`"${match[1]}"`));
      rest = rest.slice(match[0].length);
      continue;
    }
    throw new TypeError(`Invalid JSON path: ${path}`);
  }

  let current = value;
  for (const token of tokens) {
    if (current === null || typeof current !== "object" || !(token in current)) {
      return undefined;
    }
    current = current[token];
  }
  return current;
}

function expectedOf(assertion) {
  if ("expected" in assertion) return assertion.expected;
  if ("value" in assertion) return assertion.value;
  if ("pattern" in assertion) return assertion.pattern;
  return undefined;
}

function numericField(testCase, names) {
  for (const name of names) {
    if (typeof testCase[name] === "number" && Number.isFinite(testCase[name])) {
      return testCase[name];
    }
  }
  return undefined;
}

function result(type, passed, message, expected, actual) {
  return { type, passed, message, expected, actual };
}

function stringField(testCase, names) {
  for (const name of names) {
    if (typeof testCase[name] === "string" && testCase[name].trim()) {
      return testCase[name].trim();
    }
  }
  return undefined;
}

// Model-identity receipt: what you asked for, what actually served the
// request, and what you were billed for. Gateways and routers can silently
// substitute a cheaper model; a recorded case should be able to prove which
// model produced its output. Missing fields never count as a pass.
export function modelReceipt(testCase) {
  const requested = stringField(testCase, ["requested_model", "requestedModel"]);
  const served = stringField(testCase, [
    "served_model",
    "servedModel",
    "response_model",
    "responseModel",
  ]);
  const billed = stringField(testCase, ["billed_model", "billedModel"]);
  const recordedAt = stringField(testCase, ["recorded_at", "recordedAt", "timestamp"]);
  if (!requested && !served && !billed && !recordedAt) return undefined;
  return {
    requested: requested ?? null,
    served: served ?? null,
    billed: billed ?? null,
    recordedAt: recordedAt ?? null,
    mismatch: Boolean(requested && served && requested !== served),
    billedMismatch: Boolean(billed && served && billed !== served),
  };
}

function aliasSet(assertion) {
  if (assertion.aliases === undefined) return new Set();
  if (!Array.isArray(assertion.aliases) || assertion.aliases.some((a) => typeof a !== "string")) {
    throw new TypeError("aliases must be an array of model id strings");
  }
  return new Set(assertion.aliases.map((a) => a.trim()));
}


// Outcome claim: what the agent *said* happened vs what deterministic
// assertions verify. A run can report success while its own checks fail
// (false success); that gap is invisible if you only store the claim or
// only store the assertions. Missing/unknown claims never count as a pass.
const SUCCESS_CLAIMS = new Set(["success", "succeeded", "pass", "passed", "completed", "complete", "done", "ok"]);
const FAILURE_CLAIMS = new Set(["failure", "failed", "fail", "error", "errored"]);

export function outcomeClaim(testCase, verifiedPassed) {
  const raw = stringField(testCase, ["claimed_status", "claimedStatus", "agent_claimed_status"]);
  if (!raw) return undefined;
  const claimed = raw.toLowerCase();
  const claimedSuccess = SUCCESS_CLAIMS.has(claimed) ? true : FAILURE_CLAIMS.has(claimed) ? false : null;
  const verified = typeof verifiedPassed === "boolean" ? verifiedPassed : null;
  return {
    claimed,
    claimedSuccess,
    verified,
    falseSuccess: claimedSuccess === true && verified === false,
    falseFailure: claimedSuccess === false && verified === true,
  };
}

export function evaluateAssertion(testCase, assertion, context) {
  if (!isPlainObject(assertion) || !SUPPORTED_ASSERTIONS.has(assertion.type)) {
    throw new TypeError(`Unsupported assertion type: ${assertion?.type ?? "<missing>"}`);
  }

  const expected = expectedOf(assertion);
  const output = testCase.output;

  switch (assertion.type) {
    case "exact": {
      const passed = deepEqual(output, expected);
      return result(assertion.type, passed, passed ? "output matches exactly" : "output differs", expected, output);
    }
    case "contains": {
      const passed = Array.isArray(output)
        ? output.some((item) => deepEqual(item, expected))
        : outputText(output).includes(String(expected));
      return result(
        assertion.type,
        passed,
        passed ? "output contains expected value" : "output does not contain expected value",
        expected,
        output,
      );
    }
    case "regex": {
      const pattern = assertion.pattern ?? assertion.value;
      if (typeof pattern !== "string") throw new TypeError("regex assertion requires a string pattern");
      const regex = new RegExp(pattern, assertion.flags ?? "");
      const passed = regex.test(outputText(output));
      return result(assertion.type, passed, passed ? "output matches regex" : "output does not match regex", pattern, output);
    }
    case "json_path_equals": {
      if (typeof assertion.path !== "string") throw new TypeError("json_path_equals requires path");
      const parsed = outputJson(output);
      const actual = parsed === undefined ? undefined : getJsonPath(parsed, assertion.path);
      const passed = deepEqual(actual, expected);
      return result(
        assertion.type,
        passed,
        passed ? `${assertion.path} equals expected value` : `${assertion.path} differs`,
        expected,
        actual,
      );
    }
    case "max_latency": {
      const actual = numericField(testCase, ["latency_ms", "latencyMs", "latency"]);
      const passed = actual !== undefined && actual <= expected;
      return result(
        assertion.type,
        passed,
        actual === undefined ? "latency_ms is missing" : `latency ${actual}ms ${passed ? "<=" : ">"} ${expected}ms`,
        expected,
        actual,
      );
    }
    case "max_cost": {
      const actual = numericField(testCase, ["cost_usd", "costUsd", "cost"]);
      const passed = actual !== undefined && actual <= expected;
      return result(
        assertion.type,
        passed,
        actual === undefined ? "cost_usd is missing" : `cost ${actual} ${passed ? "<=" : ">"} ${expected}`,
        expected,
        actual,
      );
    }
    case "min_score": {
      const actual = numericField(testCase, ["score"]);
      const passed = actual !== undefined && actual >= expected;
      return result(
        assertion.type,
        passed,
        actual === undefined ? "score is missing" : `score ${actual} ${passed ? ">=" : "<"} ${expected}`,
        expected,
        actual,
      );
    }
    case "served_model_equals": {
      if (typeof expected !== "string" || !expected.trim()) {
        throw new TypeError("served_model_equals requires a model id in value/expected");
      }
      const served = modelReceipt(testCase)?.served ?? undefined;
      const passed = served === expected.trim() || aliasSet(assertion).has(served);
      return result(
        assertion.type,
        passed,
        served === undefined
          ? "served_model is missing; cannot prove which model produced this output"
          : `served model ${served} ${passed ? "matches" : "does not match"} ${expected.trim()}`,
        expected.trim(),
        served,
      );
    }
    case "served_matches_requested": {
      const receipt = modelReceipt(testCase);
      const requested = receipt?.requested ?? undefined;
      const served = receipt?.served ?? undefined;
      const passed = Boolean(
        requested && served && (requested === served || aliasSet(assertion).has(served)),
      );
      const message =
        !requested || !served
          ? `model receipt incomplete: requested_model=${requested ?? "missing"}, served_model=${served ?? "missing"}`
          : passed
            ? `served model ${served} matches requested ${requested}`
            : `served model ${served} does not match requested ${requested} (silent substitution?)`;
      return result(assertion.type, passed, message, requested, served);
    }
    case "billed_matches_served": {
      const receipt = modelReceipt(testCase);
      const billed = receipt?.billed ?? undefined;
      const served = receipt?.served ?? undefined;
      const passed = Boolean(billed && served && billed === served);
      const message =
        !billed || !served
          ? `model receipt incomplete: billed_model=${billed ?? "missing"}, served_model=${served ?? "missing"}`
          : passed
            ? `billed model ${billed} matches served model`
            : `billed for ${billed} but served by ${served}`;
      return result(assertion.type, passed, message, served, billed);
    }
    case "model_receipt_complete": {
      const receipt = modelReceipt(testCase);
      const missing = [];
      if (!receipt?.requested) missing.push("requested_model");
      if (!receipt?.served) missing.push("served_model");
      const recordedAt = receipt?.recordedAt ?? undefined;
      if (!recordedAt || Number.isNaN(Date.parse(recordedAt))) {
        missing.push("recorded_at (parseable timestamp)");
      }
      const passed = missing.length === 0;
      return result(
        assertion.type,
        passed,
        passed
          ? "model receipt complete: requested, served, and recorded_at present"
          : `model receipt missing ${missing.join(", ")}`,
        "requested_model + served_model + recorded_at",
        receipt ?? null,
      );
    }

    case "claim_matches_result": {
      const verified = context?.verifiedPassed;
      const claim = outcomeClaim(testCase, verified);
      if (!claim) {
        return result(assertion.type, false, "claimed_status is missing; cannot check the agent's claim against verified assertions", "claimed_status present", null);
      }
      if (claim.claimedSuccess === null) {
        return result(assertion.type, false, `claimed_status "${claim.claimed}" is not a known success/failure claim`, "success|failure", claim.claimed);
      }
      if (typeof verified !== "boolean") {
        return result(assertion.type, false, "claim_matches_result needs at least one other assertion in the case to verify against", ">=1 verified assertion", claim);
      }
      const passed = claim.claimedSuccess === verified;
      return result(
        assertion.type,
        passed,
        passed
          ? `claimed ${claim.claimed} matches verified ${verified ? "pass" : "fail"}`
          : claim.falseSuccess
            ? `false success: agent claimed ${claim.claimed} but verified assertions failed`
            : `false failure: agent claimed ${claim.claimed} but verified assertions passed`,
        verified ? "success" : "failure",
        claim.claimed,
      );
    }
    default:
      throw new TypeError(`Unsupported assertion type: ${assertion.type}`);
  }
}

export function evaluateCase(testCase, index = 0) {
  if (!isPlainObject(testCase)) throw new TypeError(`Case ${index + 1} must be an object`);
  if (!("output" in testCase)) throw new TypeError(`Case ${testCase.id ?? index + 1} is missing output`);
  if (!Array.isArray(testCase.assertions) || testCase.assertions.length === 0) {
    throw new TypeError(`Case ${testCase.id ?? index + 1} must contain at least one assertion`);
  }

  const verifiedAssertions = testCase.assertions.filter((a) => a?.type !== "claim_matches_result");
  const verifiedPassed = verifiedAssertions.length
    ? verifiedAssertions.every((assertion) => evaluateAssertion(testCase, assertion).passed)
    : undefined;
  const assertions = testCase.assertions.map((assertion) =>
    evaluateAssertion(testCase, assertion, { verifiedPassed }),
  );
  const evaluated = {
    id: String(testCase.id ?? `case-${index + 1}`),
    passed: assertions.every((assertion) => assertion.passed),
    assertions,
  };
  const receipt = modelReceipt(testCase);
  if (receipt) evaluated.modelReceipt = receipt;
  const claim = outcomeClaim(testCase, verifiedPassed);
  if (claim) evaluated.outcomeClaim = claim;
  return evaluated;
}

export function evaluateCases(cases) {
  if (!Array.isArray(cases)) throw new TypeError("cases must be an array");
  const evaluated = cases.map((testCase, index) => evaluateCase(testCase, index));
  const passed = evaluated.filter((testCase) => testCase.passed).length;
  const receipts = evaluated.filter((testCase) => testCase.modelReceipt);
  const summary = {
    total: evaluated.length,
    passed,
    failed: evaluated.length - passed,
    passRate: evaluated.length === 0 ? 1 : passed / evaluated.length,
  };
  if (receipts.length > 0) {
    summary.identity = {
      withReceipt: receipts.length,
      mismatches: receipts.filter((testCase) => testCase.modelReceipt.mismatch).length,
      billedMismatches: receipts.filter((testCase) => testCase.modelReceipt.billedMismatch)
        .length,
      missingServed: receipts.filter((testCase) => !testCase.modelReceipt.served).length,
    };
  }
  const claims = evaluated.filter((testCase) => testCase.outcomeClaim);
  if (claims.length > 0) {
    const claimedSuccess = claims.filter((c) => c.outcomeClaim.claimedSuccess === true).length;
    const falseSuccess = claims.filter((c) => c.outcomeClaim.falseSuccess).length;
    summary.claims = {
      withClaim: claims.length,
      claimedSuccess,
      falseSuccess,
      falseFailure: claims.filter((c) => c.outcomeClaim.falseFailure).length,
      unknownClaims: claims.filter((c) => c.outcomeClaim.claimedSuccess === null).length,
      // Denominator is claimed successes, not all cases: "of the runs that
      // said they succeeded, how many actually failed verification?"
      falseSuccessRate: claimedSuccess === 0 ? null : falseSuccess / claimedSuccess,
    };
  }
  return { version: 1, summary, cases: evaluated };
}

export function parseCases(text) {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith("[")) {
    const parsed = JSON.parse(trimmed);
    if (!Array.isArray(parsed)) throw new TypeError("JSON input must be an array of cases");
    return parsed;
  }
  return trimmed.split(/\r?\n/).filter(Boolean).map((line, index) => {
    try {
      return JSON.parse(line);
    } catch (error) {
      throw new SyntaxError(`Invalid JSONL at line ${index + 1}: ${error.message}`);
    }
  });
}

function caseMap(report) {
  if (!isPlainObject(report) || !Array.isArray(report.cases)) {
    throw new TypeError("baseline must be a report object with a cases array");
  }
  return new Map(report.cases.map((testCase) => [String(testCase.id), Boolean(testCase.passed)]));
}

export function compareBaseline(current, baseline) {
  const currentCases = caseMap(current);
  const baselineCases = caseMap(baseline);
  const regressions = [];
  const improvements = [];
  const added = [];
  const removed = [];

  for (const [id, passed] of currentCases) {
    if (!baselineCases.has(id)) added.push(id);
    else if (baselineCases.get(id) && !passed) regressions.push(id);
    else if (!baselineCases.get(id) && passed) improvements.push(id);
  }
  for (const id of baselineCases.keys()) {
    if (!currentCases.has(id)) removed.push(id);
  }

  return {
    regressions,
    improvements,
    added,
    removed,
    passRateDelta: current.summary.passRate - (baseline.summary?.passRate ?? 0),
  };
}

function escapeCell(value) {
  return String(value ?? "").replaceAll("|", "\\|").replaceAll("\n", " ");
}

export function renderMarkdown(report, comparison) {
  const { summary } = report;
  const lines = [
    "# LLM Regression Report",
    "",
    `- Total: ${summary.total}`,
    `- Passed: ${summary.passed}`,
    `- Failed: ${summary.failed}`,
    `- Pass rate: ${(summary.passRate * 100).toFixed(1)}%`,
    "",
  ];

  if (comparison) {
    lines.push(
      "## Baseline comparison",
      "",
      `- Regressions: ${comparison.regressions.length ? comparison.regressions.join(", ") : "none"}`,
      `- Improvements: ${comparison.improvements.length ? comparison.improvements.join(", ") : "none"}`,
      `- Added cases: ${comparison.added.length ? comparison.added.join(", ") : "none"}`,
      `- Removed cases: ${comparison.removed.length ? comparison.removed.join(", ") : "none"}`,
      `- Pass-rate delta: ${(comparison.passRateDelta * 100).toFixed(1)} percentage points`,
      "",
    );
  }

  if (summary.identity) {
    const identity = summary.identity;
    lines.push(
      "## Model identity",
      "",
      `- Cases with a model receipt: ${identity.withReceipt}/${summary.total}`,
      `- Requested vs served mismatches: ${identity.mismatches}`,
      `- Billed vs served mismatches: ${identity.billedMismatches}`,
      `- Receipts missing served_model: ${identity.missingServed}`,
      "",
      "| Case | Requested | Served | Billed |",
      "| --- | --- | --- | --- |",
    );
    for (const testCase of report.cases) {
      if (!testCase.modelReceipt) continue;
      const receipt = testCase.modelReceipt;
      lines.push(
        `| ${escapeCell(testCase.id)} | ${escapeCell(receipt.requested ?? "-")} | ${escapeCell(receipt.served ?? "-")} | ${escapeCell(receipt.billed ?? "-")} |`,
      );
    }
    lines.push("");
  }

  if (summary.claims) {
    const claims = summary.claims;
    lines.push(
      "## Outcome claims",
      "",
      `- Cases with a claimed_status: ${claims.withClaim}/${summary.total}`,
      `- Claimed success: ${claims.claimedSuccess}`,
      `- False successes (claimed success, verification failed): ${claims.falseSuccess}` +
        (claims.falseSuccessRate === null ? "" : ` (${(claims.falseSuccessRate * 100).toFixed(1)}% of claimed successes)`),
      `- False failures (claimed failure, verification passed): ${claims.falseFailure}`,
      `- Unknown claims: ${claims.unknownClaims}`,
      "",
      "| Case | Claimed | Verified |",
      "| --- | --- | --- |",
    );
    for (const testCase of report.cases) {
      if (!testCase.outcomeClaim) continue;
      const claim = testCase.outcomeClaim;
      lines.push(
        `| ${escapeCell(testCase.id)} | ${escapeCell(claim.claimed)} | ${claim.verified === null ? "-" : claim.verified ? "pass" : "FAIL"} |`,
      );
    }
    lines.push("");
  }

  lines.push("## Cases", "", "| Case | Result | Failed assertions |", "| --- | --- | --- |");
  for (const testCase of report.cases) {
    const failures = testCase.assertions
      .filter((assertion) => !assertion.passed)
      .map((assertion) => `${assertion.type}: ${assertion.message}`)
      .join("; ");
    lines.push(
      `| ${escapeCell(testCase.id)} | ${testCase.passed ? "PASS" : "FAIL"} | ${escapeCell(failures || "-")} |`,
    );
  }
  lines.push("");
  return lines.join("\n");
}
