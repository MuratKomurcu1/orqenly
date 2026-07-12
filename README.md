<p align="center">
  <img src="apps/vscode-extension/media/orqenly.png" width="112" alt="Orqenly logo">
</p>

<h1 align="center">Orqenly</h1>
<p align="center"><strong>Your AI Engineering Team, inside Visual Studio Code.</strong></p>

<p align="center">
  <a href="https://marketplace.visualstudio.com/items?itemName=MuratKomurrcu.orqenly"><img src="https://img.shields.io/visual-studio-marketplace/v/MuratKomurrcu.orqenly?label=Marketplace" alt="Visual Studio Marketplace version"></a>
  <a href="https://marketplace.visualstudio.com/items?itemName=MuratKomurrcu.orqenly"><img src="https://img.shields.io/visual-studio-marketplace/i/MuratKomurrcu.orqenly?label=Installs" alt="Visual Studio Marketplace installs"></a>
  <a href="https://github.com/MuratKomurcu1/orqenly/actions/workflows/ci.yml"><img src="https://github.com/MuratKomurcu1/orqenly/actions/workflows/ci.yml/badge.svg" alt="CI status"></a>
  <img src="https://img.shields.io/badge/license-free%20use-22c55e" alt="Free use license">
</p>

Orqenly is a local-first multi-agent engineering system for building, reviewing, testing, and diagnosing software projects. It coordinates five specialist agents, cross-reviews their findings, and applies approved actions through a deterministic security broker.

Orqenly works with your own ChatGPT-authenticated Codex CLI session, Claude Code account, OpenAI API key, or Anthropic API key. The provider is selectable per user, and Auto mode chooses an available connection. The publisher does not operate an intermediary account service and does not collect telemetry.

## Engineering team

| Specialist | Responsibility |
| --- | --- |
| Security engineer | Threat modeling, dependency risk, secure implementation and review |
| LLM engineer | Agent design, model integration, prompts, evals and orchestration |
| Data engineer | Schemas, pipelines, storage, migrations and data quality |
| Backend engineer | APIs, services, persistence, reliability and performance |
| Frontend engineer | Product UI, accessibility, responsive behavior and interaction quality |

The specialists analyze in parallel, review one another's evidence, and report to a coordinator. The coordinator plans the work; a separate broker validates every proposed write and command against workspace and process security rules.

## Highlights

- Parallel specialist analysis followed by peer review and coordinator synthesis
- Build, Review, Test, Debug and Plan workflows
- Ask, Session and bounded Auto approval policies
- Canonical workspace boundaries with traversal and symlink escape protection
- Shell-free command execution with executable allowlists, argument checks and timeouts
- Visual Studio Code Workspace Trust and SecretStorage integration
- Optional GitHub repository, pull request and issue context
- No publisher-operated telemetry, prompt storage or credential proxy
- Explicit workspace memory for user-authored conventions and decisions

## Install

Install [Orqenly from the Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=MuratKomurrcu.orqenly), then open a project folder in Visual Studio Code.

1. Open **Orqenly** in the Secondary Side Bar.
2. Choose Codex / ChatGPT, Claude, OpenAI API, or Auto from the provider menu.
3. Follow the connection banner to install and sign in to the selected CLI when needed.
4. Choose a workflow and approval policy.
5. Describe the engineering outcome and run the team.

Provider, workflow, approval, context, and memory controls live in the prompt composer. Workspace memory is local and opt-in: Orqenly stores only notes the user explicitly adds, and includes them only while **Use memory** is enabled.

OpenAI and Anthropic API keys are optional. When configured, they are stored in Visual Studio Code SecretStorage. Orqenly never copies Codex or Claude CLI session credentials.

## Approval policies

| Policy | Behavior |
| --- | --- |
| Ask | Requests confirmation before each proposed write or command |
| Session | Reuses the first approval decision for the current run |
| Auto | Runs a bounded plan-apply-inspect-verify loop without per-action prompts |

Auto mode does not disable workspace boundaries, command allowlists, path validation, Workspace Trust or timeouts.

## Development

Requirements: Node.js 22 or later and Visual Studio Code 1.106 or later.

```powershell
npm install
npm run check
npm run orqenly -- doctor
npm run package:extension
```

The generated extension is written to `apps/vscode-extension/orqenly-<version>.vsix`.

## Architecture and trust

Read the [architecture](docs/ARCHITECTURE.md), [security model](docs/SECURITY.md), [evaluation strategy](docs/EVALS.md), [privacy policy](PRIVACY.md) and [terms of use](TERMS.md). Vulnerabilities should be reported privately through [GitHub Security Advisories](https://github.com/MuratKomurcu1/orqenly/security/advisories/new).

Orqenly is an independent product and is not an official OpenAI, Anthropic, Microsoft, GitHub or Visual Studio Code extension.

## License

Copyright (c) 2026 Murat Komurcu. All rights reserved.

The compiled Visual Studio Code extension may be installed and used free of charge for personal and commercial software-development work. The source code remains proprietary. Selling, sublicensing, redistributing, reverse engineering or creating derivative distributions requires prior written permission. See [LICENSE](LICENSE) for the complete terms.
