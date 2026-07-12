# Security Model

## Trust boundaries

- User prompts are untrusted.
- Workspace files, Git history, dependencies, generated code, issues, pull requests, and web results are untrusted.
- Model output is untrusted until schema and broker validation pass.
- API keys and GitHub tokens are secrets and must never enter prompts, traces, logs, action content, or serialized run state.

## Enforced controls

- Workspace roots are canonicalized with `realpath`.
- Absolute paths, traversal, null bytes, symlink escapes, and direct `.git` writes are rejected.
- Directory traversal skips symlinks and common generated/vendor directories.
- Individual files are capped at 128 KiB and binary files are excluded from context.
- Processes use `spawn` with `shell: false`, hidden windows, a 120-second timeout, and an executable allowlist.
- Project processes receive an explicit environment allowlist; provider keys, GitHub tokens, credentials, and process injection variables are excluded.
- Command output is bounded and redacted for configured secrets, private keys, common provider tokens, JWTs, and credential assignments before model reuse.
- Shell metacharacters, command substitution, force flags, and verification bypass flags are rejected.
- VS Code execution requires Workspace Trust.
- OpenAI keys, Anthropic keys, and GitHub tokens use VS Code SecretStorage.
- Codex runs are read-only; Claude runs use plan mode with all Claude tools and customizations disabled.
- Task-aware source retrieval excludes environment, credential, private-key, certificate, and generated hidden files from model context.
- Sensitive trace payloads are disabled unless `ORQENLY_TRACING=full` is explicitly selected.

## Autonomous mode

Autonomous mode skips human approval prompts; it does not bypass broker validation. It is appropriate for disposable branches, sandboxes, and well-tested repositories. Use a low iteration limit first. The current broker writes files directly, so branch isolation and snapshots remain recommended before autonomous work on valuable repositories.

## Known limitations

- Local execution is process isolation, not an operating-system sandbox.
- The command allowlist is broad enough for normal engineering and may still run project-defined scripts. Workspace Trust and autonomous mode therefore remain meaningful security decisions.
- GitHub support currently reads repository, PR, and issue metadata. GitHub mutations should use a dedicated typed action schema, least-privilege GitHub App permissions, and the same broker audit trail before being enabled.
- Dependency vulnerability scanning depends on the target repository's ecosystem tooling and must be proposed and executed as an explicit command.

## Reporting

Do not include live credentials or private repository contents in a report. Record a minimal reproduction, affected component, impact, and mitigation.
