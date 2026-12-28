# Changelog

## 0.3.0 - 2026-12-28

- Added false-success detection: record `claimed_status` (what the agent said happened) on a case and assert `claim_matches_result` to compare it against what the case's other deterministic assertions verify. Claimed success + failed verification is a false success; claimed failure + passed verification is a false failure. Missing/unknown claims and claims with nothing to verify against fail instead of passing silently.
- Reports gain `summary.claims` (`withClaim`, `claimedSuccess`, `falseSuccess`, `falseFailure`, `unknownClaims`, `falseSuccessRate` with claimed successes as the denominator) and a Markdown claimed-vs-verified table. Exported `outcomeClaim`.
- Added `examples/false-success.jsonl` (`npm run example:claims`, exits 1 by design: 1 of 2 claimed successes is false) and 5 new tests (21 total).

## 0.2.0 - 2026-12-21

- Added model-identity receipts: record `requested_model`, `served_model` (or `response_model`), `billed_model`, and `recorded_at` on a case to prove which model produced its output.
- Added assertions `served_model_equals`, `served_matches_requested`, `billed_matches_served`, and `model_receipt_complete`. Missing receipt fields fail instead of passing silently; dated snapshot ids match only when declared via `aliases`.
- Reports gain `summary.identity` counts and a Markdown requested/served/billed table when any case carries receipt fields. Exported `modelReceipt`.
- Added `examples/model-identity.jsonl` (`npm run example:identity`, exits 1 by design on the silent-downgrade case) and 9 new tests (16 total).

## 0.1.0 - 2026-12-13

- Initial release.
- Added JSONL cases and deterministic assertions: exact, contains, regex, JSON path equality, latency, cost, and score thresholds.
- Added JSON and Markdown reports, baseline comparison, documented exit codes, examples, tests, and CI.
