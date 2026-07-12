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

## Release checklist

- `npm run check` passes.
- A clean VS Code profile passes installation and activation tests.
- Codex/ChatGPT, Claude Code, OpenAI API, and Anthropic API provider paths pass their applicable smoke tests.
- Workspace Trust, approval modes, GitHub auth, cancellation, and failure states are exercised.
- No secret, local path, private repository content, source map, or development dependency is present in the VSIX.
- Version and changelog are updated.
- Publisher identity and legal metadata are final.
