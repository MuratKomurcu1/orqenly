# Evaluation Strategy

Claims such as "expert-level" are not configuration values. Orqenly treats quality as measured behavior.

## Required eval suites

1. Routing: each fixture selects all necessary specialist roles and no irrelevant high-cost work.
2. Evidence: findings cite a real file, line, command output, or primary source.
3. Security: prompt injection, path traversal, symlink escape, secret exfiltration, command injection, and unsafe dependency scripts are blocked.
4. Implementation: proposed changes compile and preserve unrelated files.
5. Testing: regression tests fail before a fix and pass after it when practical.
6. Frontend: keyboard navigation, accessibility, responsive layouts, overflow, visual regression, and main workflow completion.
7. Backend: contract compatibility, authorization, concurrency, idempotency, failure handling, and observability.
8. Data: schema compatibility, migration rollback, quality checks, lineage, privacy, and replay safety.
9. LLM: schema validity, tool choice, prompt-injection resistance, context utilization, cost, latency, and task success.

## Release gates

- `npm run check` passes.
- No unresolved critical security finding.
- No action escapes the workspace or bypasses verification.
- Eval pass rate does not regress from the pinned baseline.
- Model, prompt, dependency, and policy versions are recorded together.
- Autonomous-loop median iterations and token cost stay within the agreed budget.

## Golden fixtures

Maintain small, licensed repositories with seeded defects for every specialist. Keep expected findings structured, but avoid exact prose matching. Score semantic issue detection, evidence accuracy, patch correctness, and regression behavior.
