#!/usr/bin/env node
import { createInterface } from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import path from "node:path";
import { ApprovalModeSchema, TaskModeSchema, type ProposedAction } from "@orqenly/contracts";
import {
  createTask,
  createDefaultOrchestrator,
  parseProviderPreference,
  verifyProviderConnection,
  runEngineeringLoop,
  type ProviderPreference,
} from "@orqenly/core";

interface CliOptions {
  prompt: string;
  workspace: string;
  mode: "build" | "review" | "test" | "diagnose" | "plan";
  approval: "ask" | "session" | "autonomous";
  iterations: number;
  network: boolean;
  provider: ProviderPreference;
}

function usage(): never {
  console.log(`Orqenly

Usage:
  npm run orqenly -- run [options] "task"
  npm run orqenly -- doctor [--provider auto|openai-api|codex|claude]

Options:
  --workspace <path>       Workspace root (default: current directory)
  --mode <mode>            build | review | test | diagnose | plan
  --approval <mode>        ask | session | autonomous
  --iterations <number>    Maximum plan-apply-verify loops, 1-20
  --network                Allow current web research and GitHub metadata
  --provider <provider>    auto | openai-api | codex | claude

Examples:
  npm run orqenly -- run --mode review "Review this repository"
  npm run orqenly -- run --approval autonomous --iterations 5 "Build and verify the API"
`);
  process.exit(0);
}

function valueAfter(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}

function parseArgs(argv: string[]): CliOptions {
  if (argv.length === 0 || argv.includes("--help") || argv.includes("-h")) usage();
  const args = argv[0] === "run" ? argv.slice(1) : argv;
  const optionsWithValues = new Set(["--workspace", "--mode", "--approval", "--iterations", "--provider"]);
  const positional: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (!arg) continue;
    if (optionsWithValues.has(arg)) {
      index += 1;
      continue;
    }
    if (!arg.startsWith("--")) positional.push(arg);
  }
  const prompt = positional.join(" ").trim();
  if (!prompt) throw new Error("A task prompt is required");
  const iterations = Number.parseInt(valueAfter(args, "--iterations") ?? "8", 10);
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > 20) {
    throw new Error("--iterations must be between 1 and 20");
  }
  return {
    prompt,
    workspace: path.resolve(valueAfter(args, "--workspace") ?? process.cwd()),
    mode: TaskModeSchema.parse(valueAfter(args, "--mode") ?? "build"),
    approval: ApprovalModeSchema.parse(valueAfter(args, "--approval") ?? "ask"),
    iterations,
    network: args.includes("--network"),
    provider: parseProviderPreference(valueAfter(args, "--provider") ?? process.env.ORQENLY_PROVIDER),
  };
}

async function confirmAction(action: ProposedAction): Promise<boolean> {
  const rl = createInterface({ input, output });
  try {
    const detail = action.type === "write_file"
      ? action.path
      : `${action.program} ${action.args.join(" ")}`;
    const answer = await rl.question(`\nApprove ${action.type} [${action.risk}] ${detail}? [y/N] `);
    return answer.trim().toLowerCase() === "y";
  } finally {
    rl.close();
  }
}

async function main(): Promise<void> {
  if (process.argv[2] === "doctor") {
    const provider = parseProviderPreference(valueAfter(process.argv.slice(3), "--provider") ?? process.env.ORQENLY_PROVIDER);
    console.log(JSON.stringify(await verifyProviderConnection(process.cwd(), provider), null, 2));
    return;
  }
  const options = parseArgs(process.argv.slice(2));
  const task = { ...createTask(options.prompt, options.workspace, options.mode), allowNetwork: options.network, includeGitHub: options.network };
  const orchestrator = await createDefaultOrchestrator(options.provider);
  console.log(`Orqenly started with provider=${options.provider}, approval=${options.approval}, iterations=${options.iterations}`);
  const result = await runEngineeringLoop(orchestrator, task, {
    approvalMode: options.approval,
    maxIterations: options.iterations,
    approve: confirmAction,
    onIteration: ({ iteration, actions }) => {
      const applied = actions.filter((action) => action.status === "applied").length;
      console.log(`Iteration ${iteration}: ${applied}/${actions.length} actions applied`);
    },
  });
  console.log(JSON.stringify(result, null, 2));
  if (result.status === "blocked") process.exitCode = 2;
  if (result.status === "iteration_limit") process.exitCode = 3;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
