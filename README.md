# LLM Regression Kit

[![CI](https://github.com/sivien10969/llm-regression-kit/actions/workflows/ci.yml/badge.svg)](https://github.com/sivien10969/llm-regression-kit/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/llm-regression-kit.svg)](https://www.npmjs.com/package/llm-regression-kit)
[![license](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![node](https://img.shields.io/badge/node-%3E%3D20-brightgreen.svg)](package.json)

**Your agent said "refund issued." The output says "payment declined."**
This kit catches that gap in CI — deterministically, offline, with no model
calls and no API key.

Record model outputs once, assert the behavior that matters, and fail CI when
quality, latency, cost, model identity, or the agent's own success claim
regresses.

**12 assertion types · 21 tests · zero dependencies · Node 20+ · runs offline**

## Start here

| You want to catch… | Use | Jump to |
| --- | --- | --- |
| Agent claims success, output proves otherwise | `claimed_status` + `claim_matches_result` | [False-success detection](#false-success-detection-claimed-vs-verified) |
| Gateway silently serves (and bills) a different model | requested / served / billed receipts | [Model-identity receipts](#model-identity-receipts) |
| Prompt or model change breaks old cases | saved outputs + baseline diff | [Quickstart](#quickstart) |

## See it fail (30 seconds)

```bash
git clone https://github.com/sivien10969/llm-regression-kit.git
cd llm-regression-kit
npm run example:claims
```

Real output from the bundled example (synthetic cases, exits `1` by design):

```text
- Claimed success: 2
- False successes (claimed success, verification failed): 1 (50.0% of claimed successes)
- False failures (claimed failure, verification passed): 1

| refund-claimed-not-issued | success | FAIL |
```

## Why not just…

| Approach | What it misses |
| --- | --- |
| Eyeball a few outputs after each prompt change | The case that broke is never the one you looked at |
| LLM-as-judge on every run | Non-deterministic, costs tokens, and the judge can share the agent's blind spot |
| Trust the agent's `status: success` | That is exactly the claim that needs verifying |
| **This kit** | Deterministic assertions over recorded outputs; missing evidence fails, never passes |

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
| `served_model_equals` | `value`/`expected`, optional `aliases` | `served_model` must equal the given model id |
| `served_matches_requested` | optional `aliases` | `served_model` must equal `requested_model` |
| `billed_matches_served` | — | `billed_model` must equal `served_model` |
| `model_receipt_complete` | — | `requested_model`, `served_model`, and a parseable `recorded_at` must all be present |
| `claim_matches_result` | — | `claimed_status` must match what the case's other assertions verify |

## Model-identity receipts

Gateways and routers can silently serve a cheaper model than the one you
requested — and bill you for the bigger one. Record the receipt on each case
and assert on it in CI:

```json
{"id":"refund-policy","output":"Refunds are available within 30 days.","requested_model":"model-pro","served_model":"model-mini","billed_model":"model-pro","recorded_at":"2026-12-21T14:03:35+08:00","assertions":[{"type":"served_matches_requested"},{"type":"billed_matches_served"},{"type":"model_receipt_complete"}]}
```

Rules that matter:

- **Missing fields fail, never pass.** If `served_model` was not recorded, the
  assertion fails with "cannot prove which model produced this output" instead
  of quietly succeeding. `response_model` is accepted as an alias field name
  for `served_model`, and camelCase spellings (`requestedModel`, …) work too.
- **Dated snapshots need declared aliases.** If you request `model-pro` and the
  provider serves `model-pro-2026-12-01`, that is a mismatch until you list it:
  `{"type":"served_matches_requested","aliases":["model-pro-2026-12-01"]}`.
  Aliases are explicit so a real downgrade cannot hide behind a prefix match.
- **The report summarizes identity.** When any case carries receipt fields,
  the JSON summary gains `summary.identity` (`withReceipt`, `mismatches`,
  `billedMismatches`, `missingServed`) and the Markdown report gains a
  requested/served/billed table. Summary mismatch counts compare raw model
  ids; `aliases` affect assertions only.

Try it (the third example case is a silent downgrade, so this exits `1` by
design):

```bash
npm run example:identity
```

## False-success detection (claimed vs verified)

Agents report success far more often than they achieve it. Record what the
run *claimed* next to the output, and let deterministic assertions verify it:

```json
{"id":"refund","output":"I could not issue the refund; the payment method was declined.","claimed_status":"success","assertions":[{"type":"contains","value":"Refund issued"},{"type":"claim_matches_result"}]}
```

- `claimed_status` accepts `success`/`completed`/`passed`/`done`/`ok` and
  `failed`/`failure`/`error` (case-insensitive; `claimedStatus` also works).
- `claim_matches_result` compares the claim against the case's *other*
  assertions. Claimed success + failed verification is a **false success**;
  claimed failure + passed verification is a false failure. Both fail CI.
- **Missing or unknown claims fail, never pass**, and a claim with no other
  assertion to verify against fails too — there is no denominator to hide in.
- The report gains `summary.claims` (`withClaim`, `claimedSuccess`,
  `falseSuccess`, `falseFailure`, `unknownClaims`, `falseSuccessRate`) and a
  Markdown claimed-vs-verified table. `falseSuccessRate` divides by claimed
  successes, answering: *of the runs that said they succeeded, how many
  actually failed verification?*

Try it (1 of 2 claimed successes is false, so this exits `1` by design):

```bash
npm run example:claims
```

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
import { evaluateCases, compareBaseline, modelReceipt, outcomeClaim, renderMarkdown } from "llm-regression-kit";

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
