# Orqenly — Your AI Engineering Team

Orqenly is a local-first multi-agent engineering console for Visual Studio Code. It coordinates security, LLM, data, backend, and frontend specialists, then applies approved changes through a deterministic workspace broker.

> This is an independent product and is not an official OpenAI, Microsoft, GitHub, or Visual Studio Code extension.

## Requirements

- Visual Studio Code 1.106 or later
- Node.js 22 or later
- An eligible ChatGPT plan with Codex access
- Codex CLI installed and signed in with ChatGPT

Orqenly includes guided Codex installation and sign-in. An OpenAI API key is optional.

## Getting started

1. Open a project folder and trust the workspace.
2. Open Orqenly in the Secondary Side Bar.
3. Follow the connection banner to install Codex or sign in with ChatGPT.
4. Select Build, Review, Test, Debug, or Plan.
5. Choose an approval policy and run the engineering team.

## Approval policies

- **Ask:** Confirm each proposed file write and command.
- **Session:** Reuse the first approval decision for the current run.
- **Auto:** Run a bounded plan, apply, inspect, and verify loop without per-action prompts.

Workspace boundaries, path validation, command allowlists, shell-free execution, and timeouts remain active in every mode.

## Connections

Orqenly uses the user's own ChatGPT-authenticated Codex CLI session. Usage limits belong to the user's ChatGPT plan. The extension does not copy Codex credentials.

GitHub context is optional and uses Visual Studio Code authentication. An optional OpenAI API key can be stored in Visual Studio Code SecretStorage.

## Commands

- `Orqenly: Open Panel`
- `Orqenly: Install Codex CLI`
- `Orqenly: Sign In with ChatGPT`
- `Orqenly: Test Connection`
- `Orqenly: Connect GitHub`
- `Orqenly: Configure OpenAI API Key`
- `Orqenly: Clear Stored Credentials`
- `Orqenly: Show Logs`

## Privacy and security

The publisher does not operate an Orqenly account service and does not collect telemetry. Task context is sent directly to OpenAI using the user's Codex or API credentials. GitHub metadata is included only when selected. See `PRIVACY.md`, `TERMS.md`, and `SECURITY.md` in the extension package.

## Troubleshooting

Run `Orqenly: Test Connection`, then inspect `Orqenly: Show Logs`. Configure `orqenly.codexPath` when Codex is installed outside the system PATH.

## Support and source

- Source and documentation: https://github.com/MuratKomurcu1/orqenly
- Support and bug reports: https://github.com/MuratKomurcu1/orqenly/issues
- Private vulnerability reports: https://github.com/MuratKomurcu1/orqenly/security/advisories/new

## License

Copyright (c) 2026 Murat Komurcu. All rights reserved. The compiled extension may be used free of charge for personal and commercial software-development work. Selling, sublicensing, redistributing, reverse engineering, or creating derivative distributions requires prior written permission. See the included `LICENSE` file for complete terms.

## Development

```powershell
npm install
npm run check
npm run package:extension
```
