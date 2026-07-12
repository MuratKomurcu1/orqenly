# Architecture

## Control flow

```text
User (CLI or VS Code)
        |
        v
Typed TaskRequest + workspace/network policy
        |
        v
Zero-token task router + bounded context budget
        |
        v
Parallel owner wave (only selected specialists)
 Security | LLM | Data | Backend | Frontend
        |
        v
Adaptive complete-graph cross review when risk or uncertainty requires it
        |
        v
Reporting coordinator + dependency-aware ProposedAction[]
        |
        v
Approval policy: ask | session | autonomous
        |
        v
Deterministic broker validation and execution
        |
        v
Workspace reinspection + quality gates + next iteration
```

## Why this design

The coordinator owns synthesis but cannot silently mutate the machine. Specialists do not hand off user control to one another; they communicate through a typed report blackboard. This makes disagreement visible, permits parallel work, and prevents one role's prompt from rewriting another role's operating rules.

Planning is probabilistic. Execution policy is deterministic. Model output is parsed with Zod before it reaches the broker. The broker independently checks paths and commands and never trusts a risk label supplied by the model.

## Package boundaries

- `packages/contracts`: shared schemas and protocol types.
- `packages/core`: prompts, orchestration, GitHub reader, workspace digest, approval broker, and autonomous loop.
- `packages/cli`: terminal interface and interactive approval prompts.
- `apps/vscode-extension`: Workspace Trust, SecretStorage, GitHub auth, and engineering panel.

Workspace memory is an extension-owned local state store capped at 50 user-authored entries. Enabled memories are passed as typed task constraints; no prompt or model output is automatically promoted into memory.

The context builder performs deterministic lexical retrieval over supported source and configuration files. It ranks task/path token overlap, project entry points, source roots, and file depth under a fixed character budget. Sensitive credential and key file names are excluded before inventory or excerpt construction. Memory uses a separate bounded relevance ranking with a recent-entry fallback.

Automatic task routing selects at most three owning specialists; an explicit user selection can request more. Selected specialists form a bounded bidirectional complete graph and publish typed reports to a shared table. The first wave runs concurrently. A second cross-review wave runs only for high-risk work, critical findings, or confidence below the escalation threshold. This reduces a focused task from eleven model calls to a specialist and reporting coordinator while retaining cross-domain review where evidence warrants it.

Context budgets are deterministic and complexity-aware: 32,000 characters for focused work, 64,000 for standard cross-domain work, and up to 120,000 for high-risk work. The broker interprets explicit `dependsOn` edges as a directed acyclic action graph and runs independent actions concurrently. Omitted dependencies preserve sequential behavior for backward compatibility. The engineering loop stops as soon as all evidenced gates pass, compacts command feedback, and blocks repeated action graphs instead of spending more tokens without convergence.

## Model and research policy

The provider can be selected explicitly or resolved in Auto mode. Auto checks an OpenAI API key, a ChatGPT-authenticated Codex CLI session, then Claude Code with a Claude login or Anthropic API key. OpenAI Agents SDK, Codex CLI, and Claude Code all return the same Zod-validated contracts.

Codex runs use read-only sandbox mode. Claude runs use plan permission mode with tools, slash commands, project customizations, session persistence, and MCP access disabled. Prompts are supplied to Claude over standard input. Neither CLI can directly apply model-proposed actions; all writes and commands pass through the shared Orqenly broker.

OpenAI and Claude model overrides are configured with `ORQENLY_OPENAI_MODEL` and `ORQENLY_CLAUDE_MODEL`. Use pinned model IDs when reproducibility matters. Web research is opt-in because live search changes cost, latency, data exposure, and reproducibility. Repository content and web results remain untrusted input in every specialist prompt.

## Extension points

The contracts are intentionally independent from any model provider SDK. Future MCP servers, desktop clients, queues, persistent run state, or remote workers can reuse the same task, report, action, and approval schemas without importing the VS Code extension.
