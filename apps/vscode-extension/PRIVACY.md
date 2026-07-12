# Privacy

Orqenly does not collect publisher-operated telemetry or analytics. Workspace context is processed locally and sent directly to OpenAI or Anthropic only when the user starts a task with that provider. Optional GitHub metadata is included only when enabled. Optional tokens are stored in Visual Studio Code SecretStorage. Run **Orqenly: Clear Stored Credentials** to remove extension-managed credentials.

Orqenly does not read or copy Codex or Claude authentication credentials. Claude runs use plan mode with file, command, skill, plugin, hook, and MCP tools disabled; proposed actions return to Orqenly's broker. OpenAI, Anthropic, GitHub, and Visual Studio Code process data under their own terms and account settings.

Workspace memory contains only notes explicitly added by the user and is stored locally in Visual Studio Code workspace state. Prompts, source code, and model outputs are not automatically saved as memory. Use **Orqenly: Manage Workspace Memory** to review or delete it.

Project commands receive a credential-free allowlisted environment. Their output is bounded and credential patterns are redacted before model reuse. Task-aware source retrieval excludes known environment, credential, private-key, and certificate file names.

Orqenly is published by Murat Komurcu. Privacy and support requests can be submitted at https://github.com/MuratKomurcu1/orqenly/issues. Security vulnerabilities should be reported privately at https://github.com/MuratKomurcu1/orqenly/security/advisories/new.
