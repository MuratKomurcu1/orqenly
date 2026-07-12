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

## Model and research policy

The provider is selected automatically. `OPENAI_API_KEY` selects the Agents SDK; otherwise a ChatGPT-authenticated Codex CLI session is used. The API model is configurable with `PROJECT_BRAIN_MODEL`. Use a pinned snapshot when reproducibility matters. Web research is opt-in because live search changes cost, latency, data exposure, and reproducibility. Repository content and web results remain untrusted input in every specialist prompt.

## Extension points

The contracts are intentionally independent from the OpenAI SDK. Future MCP servers, desktop clients, queues, persistent run state, or remote workers can reuse the same task, report, action, and approval schemas without importing the VS Code extension.
