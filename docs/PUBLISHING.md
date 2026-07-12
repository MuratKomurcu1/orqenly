# Publishing the VS Code Extension

The generated VSIX is installable but is not a Marketplace release. A local installation appears under the user's installed extensions; it does not become searchable for other users.

## Marketplace prerequisites

1. Use the Visual Studio Marketplace publisher with ID `MuratKomurrcu`.
2. Keep the `publisher` field in `apps/vscode-extension/package.json` aligned with that permanent ID.
3. Add a public repository URL, support URL, privacy policy, marketplace-safe PNG icon, screenshots, and final license terms.
4. Review model/provider costs, telemetry policy, data handling, and third-party notices.
5. Authenticate `vsce` using the current Microsoft publishing flow and publish from `apps/vscode-extension`.

```powershell
npx vsce login <publisher-id>
npx vsce publish
```

Manual publication is also supported: build the VSIX and upload it from the Visual Studio Marketplace publisher management page.

## Automated releases

The repository contains a `marketplace` environment. Configure Microsoft Entra ID workload identity federation for GitHub Actions, authorize that identity as a Contributor on the Marketplace publisher, and add the non-secret environment variables `AZURE_CLIENT_ID` and `AZURE_TENANT_ID`. The workflow uses Azure Login's tenant-only mode, so an Azure subscription ID is not required after the Entra tenant and app registration exist. No long-lived Marketplace PAT is stored.

Pushing a tag that exactly matches the extension version publishes only after the complete release check and real Extension Host test pass:

```powershell
git tag v0.5.0
git push origin v0.5.0
```

The workflow rejects tags that do not match `apps/vscode-extension/package.json`, authenticates with GitHub OIDC through `azure/login@v3`, publishes through `vsce --azure-credential`, and serializes releases to prevent concurrent publication. Microsoft is retiring global Azure DevOps PATs on December 1, 2026, so PAT-based publishing is intentionally not used.

## Release checklist

- `npm run check` passes.
- A clean VS Code profile passes installation and activation tests.
- Codex/ChatGPT, Claude Code, OpenAI API, and Anthropic API provider paths pass their applicable smoke tests.
- Workspace Trust, approval modes, GitHub auth, cancellation, and failure states are exercised.
- No secret, local path, private repository content, source map, or development dependency is present in the VSIX.
- Version and changelog are updated.
- Publisher identity and legal metadata are final.
