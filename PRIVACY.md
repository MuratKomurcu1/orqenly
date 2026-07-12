# Privacy Policy

Effective date: 2026-07-12

Orqenly is a local-first Visual Studio Code extension. The publisher does not operate an Orqenly account service and does not collect analytics, telemetry, prompts, source code, repository names, credentials, or agent outputs.

## Data processed locally

The extension reads files inside the workspace selected in Visual Studio Code to build task context. Local command execution and approved file writes are performed on the user's machine. Orqenly logs contain run status and error messages, but intentionally exclude task prompts, source file contents, model outputs, API keys, and access tokens.

## OpenAI and Codex

When the user runs an engineering task, selected task context and instructions are sent to OpenAI through the user's authenticated Codex CLI session or optional OpenAI API key. OpenAI's terms and privacy policy govern that processing. Orqenly does not read or copy Codex authentication credentials.

## GitHub

GitHub connection is optional. The access token is stored in Visual Studio Code SecretStorage. When GitHub context is enabled for a run, repository metadata such as the repository name, open pull-request titles, and issue titles may be included in model context. Orqenly does not send this data to a publisher-operated server.

## Credentials

Optional OpenAI API keys and GitHub tokens are stored using Visual Studio Code SecretStorage and are never written to the workspace. Users can run **Orqenly: Clear Stored Credentials** at any time. Codex sign-out is managed by the shared Codex CLI.

## Retention and deletion

Orqenly does not retain server-side data. Draft panel state is stored by Visual Studio Code. Users can clear extension data by clearing stored credentials and uninstalling the extension. OpenAI and GitHub retention are governed by their respective services and account settings.

## Contact

Orqenly is published by Murat Komurcu. Privacy and support requests can be submitted through [GitHub Issues](https://github.com/MuratKomurcu1/orqenly/issues). Security vulnerabilities should be reported privately through [GitHub Security Advisories](https://github.com/MuratKomurcu1/orqenly/security/advisories/new).
