# Privacy Policy

Effective date: 2026-07-12

Orqenly is a local-first Visual Studio Code extension. The publisher does not operate an Orqenly account service and does not collect analytics, telemetry, prompts, source code, repository names, credentials, or agent outputs.

## Data processed locally

The extension reads files inside the workspace selected in Visual Studio Code to build task context. Local command execution and approved file writes are performed on the user's machine. Orqenly logs contain run status and error messages, but intentionally exclude task prompts, source file contents, model outputs, API keys, and access tokens.

## Model providers

When the user runs an engineering task, selected task context and instructions are sent directly to the selected provider: OpenAI through Codex or an OpenAI API key, or Anthropic through Claude Code or an Anthropic API key. The selected provider's terms and privacy policy govern that processing. Orqenly does not read or copy Codex or Claude CLI authentication credentials.

Claude Code runs receive an Orqenly-generated workspace digest through standard input. Claude's file, command, skill, plugin, hook, and MCP tools are disabled for these runs. Proposed actions return to Orqenly and remain subject to its approval policy and deterministic broker.

## GitHub

GitHub connection is optional. The access token is stored in Visual Studio Code SecretStorage. When GitHub context is enabled for a run, repository metadata such as the repository name, open pull-request titles, and issue titles may be included in model context. Orqenly does not send this data to a publisher-operated server.

## Credentials

Optional OpenAI and Anthropic API keys and GitHub tokens are stored using Visual Studio Code SecretStorage and are never written to the workspace. Users can run **Orqenly: Clear Stored Credentials** at any time. Codex and Claude sign-out are managed by their shared CLIs.

## Retention and deletion

Orqenly does not retain server-side data. Draft panel state and user-authored workspace memory are stored locally by Visual Studio Code. Orqenly does not automatically save prompts, source code, or model outputs as memory. Workspace memory can be reviewed or deleted with **Orqenly: Manage Workspace Memory**. Users can clear extension data by clearing stored credentials, clearing memory, and uninstalling the extension. OpenAI, Anthropic, and GitHub retention are governed by their respective services and account settings.

Project commands do not receive model-provider or GitHub credentials from Orqenly. Command output is bounded and credential patterns are redacted before output can be reused as model context. Source retrieval excludes known environment, credential, key, and certificate file names.

## Contact

Orqenly is published by Murat Komurcu. Privacy and support requests can be submitted through [GitHub Issues](https://github.com/MuratKomurcu1/orqenly/issues). Security vulnerabilities should be reported privately through [GitHub Security Advisories](https://github.com/MuratKomurcu1/orqenly/security/advisories/new).
