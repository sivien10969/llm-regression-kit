#!/usr/bin/env node
import { readFile, writeFile } from "node:fs/promises";
import { compareBaseline, evaluateCases, parseCases, renderMarkdown } from "./index.js";

const HELP = `Usage: llm-regression <cases.jsonl> [options]

Options:
  --baseline <report.json>  Compare against a previous JSON report
  --json <path>             Write JSON report (use - for stdout)
  --md <path>               Write Markdown report (use - for stdout)
  --allow-regressions       Do not fail solely because baseline regressions exist
  --help                    Show this help

Exit codes: 0 = pass, 1 = assertion failure or regression, 2 = usage/input error.
If neither --json nor --md is supplied, JSON is printed to stdout.
`;

function parseArgs(argv) {
  const options = { allowRegressions: false };
  const positional = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg === "--allow-regressions") options.allowRegressions = true;
    else if (["--baseline", "--json", "--md"].includes(arg)) {
      const value = argv[++i];
      if (!value) throw new Error(`${arg} requires a path`);
      options[arg.slice(2)] = value;
    } else if (arg.startsWith("-")) throw new Error(`Unknown option: ${arg}`);
    else positional.push(arg);
  }
  if (positional.length > 1) throw new Error("Expected exactly one cases file");
  options.cases = positional[0];
  return options;
}

async function emit(path, content) {
  if (path === "-") process.stdout.write(content.endsWith("\n") ? content : `${content}\n`);
  else await writeFile(path, content.endsWith("\n") ? content : `${content}\n`, "utf8");
}

try {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(HELP);
    process.exit(0);
  }
  if (!options.cases) throw new Error("Missing cases file. Run with --help for usage.");

  const cases = parseCases(await readFile(options.cases, "utf8"));
  const report = evaluateCases(cases);
  let comparison;
  if (options.baseline) {
    comparison = compareBaseline(report, JSON.parse(await readFile(options.baseline, "utf8")));
    report.baseline = comparison;
  }

  if (!options.json && !options.md) await emit("-", JSON.stringify(report, null, 2));
  if (options.json) await emit(options.json, JSON.stringify(report, null, 2));
  if (options.md) await emit(options.md, renderMarkdown(report, comparison));

  const hasRegression = comparison?.regressions.length > 0 && !options.allowRegressions;
  process.exit(report.summary.failed > 0 || hasRegression ? 1 : 0);
} catch (error) {
  console.error(`llm-regression: ${error.message}`);
  process.exit(2);
}
