# LLM Regression Kit

Zero-dependency deterministic regression evaluation for LLM outputs. Record model outputs once, assert the behavior that matters, and fail CI when quality, latency, or cost regresses.

## Why

Prompt and model changes often break apparently unrelated cases. This kit turns saved outputs into repeatable checks without calling a model, requiring an API key, or adding dependencies.

## Quickstart

Requires Node.js 20+. Published on npm as `llm-regression-kit`:

```bash
npm install llm-regression-kit
npx llm-regression-kit cases.jsonl --baseline baseline.json --md report.md
```

Or install from source:

```bash
git clone https://github.com/sivien10969/llm-regression-kit.git
cd llm-regression-kit
npm test
npm run example
node ./src/cli.js examples/cases.jsonl --baseline examples/baseline.json --md report.md
```

## Case format (JSONL)

Each line is one case:

```json
{"id":"refund-policy","output":"Refunds are available within 30 days.","latency_ms":650,"cost_usd":0.002,"score":0.94,"assertions":[{"type":"contains","value":"30 days"},{"type":"max_latency","value":1000},{"type":"max_cost","value":0.01},{"type":"min_score","value":0.9}]}
```

`output` may be a string or JSON value. JSON-array input is also accepted.

## Assertions

| Type | Fields | Meaning |
| --- | --- | --- |
| `exact` | `expected` | Deep equality, insensitive to object key order |
| `contains` | `value` | Substring match, or array membership |
| `regex` | `pattern`, optional `flags` | Regular-expression match |
| `json_path_equals` | `path`, `expected` | Value at a JSON path such as `$.order.status` or `$.items[0].sku` |
| `max_latency` | `value` | `latency_ms` must not exceed the value |
| `max_cost` | `value` | `cost_usd` must not exceed the value |
| `min_score` | `value` | `score` must meet or exceed the value |

## CLI

```bash
llm-regression cases.jsonl
llm-regression cases.jsonl --json report.json --md report.md
llm-regression cases.jsonl --baseline previous-report.json --json report.json
```

Exit codes:

- `0`: all cases pass and no baseline regressions
- `1`: assertion failure or baseline regression
- `2`: usage or input error

Use `--allow-regressions` only when a deliberate behavior change has been reviewed.

## Library

```js
import { evaluateCases, compareBaseline, renderMarkdown } from "llm-regression-kit";

const report = evaluateCases(cases);
const comparison = compareBaseline(report, baselineReport);
console.log(renderMarkdown(report, comparison));
```

## Baseline workflow

1. Run the kit on a known-good model/prompt version and save the JSON report.
2. Commit the cases and baseline report.
3. In CI, evaluate new recorded outputs against that baseline.
4. Review regressions, improvements, added cases, and removed cases in the Markdown report.

## Scope

This project intentionally performs deterministic checks only. It does not call models, judge outputs with another LLM, or collect telemetry.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Report vulnerabilities using [SECURITY.md](SECURITY.md).

## License

Apache-2.0. See [LICENSE](LICENSE).
