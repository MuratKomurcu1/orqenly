import { spawn } from "node:child_process";

export interface CliCommandResult {
  code: number;
  stdout: string;
  stderr: string;
  output: string;
}

export interface CliCommandOptions {
  cwd: string;
  timeoutMs: number;
  signal?: AbortSignal | undefined;
  env?: NodeJS.ProcessEnv | undefined;
  stdin?: string | undefined;
}

export function runCliCommand(
  program: string,
  args: string[],
  options: CliCommandOptions,
): Promise<CliCommandResult> {
  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) {
      reject(new DOMException("Operation aborted", "AbortError"));
      return;
    }

    const child = spawn(program, args, {
      cwd: options.cwd,
      shell: false,
      windowsHide: true,
      stdio: [options.stdin === undefined ? "ignore" : "pipe", "pipe", "pipe"],
      env: options.env ?? process.env,
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, options.timeoutMs);
    const abort = () => child.kill();

    options.signal?.addEventListener("abort", abort, { once: true });
    child.stdout?.on("data", (data: Buffer) => { stdout += data.toString(); });
    child.stderr?.on("data", (data: Buffer) => { stderr += data.toString(); });
    child.on("error", reject);
    child.on("close", (code) => {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", abort);
      if (options.signal?.aborted) {
        reject(new DOMException("Operation aborted", "AbortError"));
        return;
      }
      if (timedOut) {
        reject(new Error(`Process timed out after ${options.timeoutMs}ms`));
        return;
      }
      resolve({
        code: code ?? 1,
        stdout: stdout.slice(-100_000),
        stderr: stderr.slice(-100_000),
        output: `${stdout}${stderr}`.slice(-100_000),
      });
    });

    if (options.stdin !== undefined) child.stdin?.end(options.stdin);
  });
}
