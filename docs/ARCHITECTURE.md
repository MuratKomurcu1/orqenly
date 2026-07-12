# Architecture

## Control flow

```text
User (CLI or VS Code)
        |
        v
Typed TaskRequest + workspace/network policy
        |
        v
Parallel specialist analysis
 Security | LLM | Data | Backend | Frontend
        |
        v
Parallel peer review with shared reports
        |
        v
Coordinator synthesis + typed ProposedAction[]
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

## Model and research policy

The provider can be selected explicitly or resolved in Auto mode. Auto checks an OpenAI API key, a ChatGPT-authenticated Codex CLI session, then Claude Code with a Claude login or Anthropic API key. OpenAI Agents SDK, Codex CLI, and Claude Code all return the same Zod-validated contracts.

Codex runs use read-only sandbox mode. Claude runs use plan permission mode with tools, slash commands, project customizations, session persistence, and MCP access disabled. Prompts are supplied to Claude over standard input. Neither CLI can directly apply model-proposed actions; all writes and commands pass through the shared Orqenly broker.

OpenAI and Claude model overrides are configured with `ORQENLY_OPENAI_MODEL` and `ORQENLY_CLAUDE_MODEL`. Use pinned model IDs when reproducibility matters. Web research is opt-in because live search changes cost, latency, data exposure, and reproducibility. Repository content and web results remain untrusted input in every specialist prompt.

## Extension points

The contracts are intentionally independent from any model provider SDK. Future MCP servers, desktop clients, queues, persistent run state, or remote workers can reuse the same task, report, action, and approval schemas without importing the VS Code extension.
