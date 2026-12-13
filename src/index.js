const SUPPORTED_ASSERTIONS = new Set([
  "exact",
  "contains",
  "regex",
  "json_path_equals",
  "max_latency",
  "max_cost",
  "min_score",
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

export function evaluateAssertion(testCase, assertion) {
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

  const assertions = testCase.assertions.map((assertion) => evaluateAssertion(testCase, assertion));
  return {
    id: String(testCase.id ?? `case-${index + 1}`),
    passed: assertions.every((assertion) => assertion.passed),
    assertions,
  };
}

export function evaluateCases(cases) {
  if (!Array.isArray(cases)) throw new TypeError("cases must be an array");
  const evaluated = cases.map((testCase, index) => evaluateCase(testCase, index));
  const passed = evaluated.filter((testCase) => testCase.passed).length;
  return {
    version: 1,
    summary: {
      total: evaluated.length,
      passed,
      failed: evaluated.length - passed,
      passRate: evaluated.length === 0 ? 1 : passed / evaluated.length,
    },
    cases: evaluated,
  };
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
