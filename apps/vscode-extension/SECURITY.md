# Security

Orqenly enforces canonical workspace paths, rejects path traversal and symlink escapes, blocks direct `.git` writes, launches commands without a shell, limits executable names, rejects shell metacharacters and bypass flags, and applies process timeouts.

VS Code Workspace Trust is required before agent execution. Auto mode skips prompts but does not disable deterministic broker controls.

Report vulnerabilities privately through GitHub Security Advisories at https://github.com/MuratKomurcu1/orqenly/security/advisories/new. Do not include credentials, private source code, or customer data in public issues.
