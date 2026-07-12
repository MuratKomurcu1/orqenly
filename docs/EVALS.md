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
- Router precision, unnecessary-specialist rate, cross-review escalation rate, context characters, model calls, wall time, and task success are recorded together.

## Golden fixtures

Maintain small, licensed repositories with seeded defects for every specialist. Keep expected findings structured, but avoid exact prose matching. Score semantic issue detection, evidence accuracy, patch correctness, and regression behavior.

## Cost-quality calibration

Orqenly uses a local deterministic router before any model call, then escalates based on risk and report confidence. This follows the threshold-routing principle evaluated by [RouteLLM](https://github.com/lm-sys/RouteLLM) while avoiding a separate paid classifier call. RouteLLM reports that calibrated strong/weak routing can substantially reduce cost while retaining most benchmark quality; those numbers are not treated as Orqenly results until reproduced on Orqenly fixtures.

The selected-role graph follows [Semantic Router](https://github.com/aurelio-labs/semantic-router)'s fast decision-layer pattern, but remains lexical and dependency-free in the extension. [Anthropic's agent guidance](https://www.anthropic.com/research/building-effective-agents) recommends starting with the simplest composable workflow and adding agentic complexity only when it improves outcomes. Its [multi-agent research report](https://www.anthropic.com/engineering/multi-agent-research-system) also documents the token premium of broad multi-agent systems, so Orqenly reserves complete cross-review for tasks where risk or uncertainty justifies it.

Thresholds must be calibrated on versioned Orqenly golden fixtures. A release fails when task success regresses, even if token use improves.
