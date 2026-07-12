const assert = require("node:assert/strict");
const vscode = require("vscode");

async function run() {
  const extension = vscode.extensions.getExtension("MuratKomurrcu.orqenly")
    || vscode.extensions.getExtension("muratkomurrcu.orqenly");
  assert.ok(extension, "Orqenly extension is available in the Extension Host");
  await extension.activate();
  assert.equal(extension.isActive, true, "Orqenly activates successfully");

  const commands = await vscode.commands.getCommands(true);
  for (const command of [
    "orqenly.openPanel",
    "orqenly.manageMemory",
    "orqenly.runDoctor",
    "orqenly.connectCodex",
    "orqenly.connectClaude",
  ]) {
    assert.ok(commands.includes(command), `${command} is registered`);
  }

  await vscode.commands.executeCommand("orqenly.openPanel");
  await new Promise((resolve) => setTimeout(resolve, 500));
}

module.exports = { run };
