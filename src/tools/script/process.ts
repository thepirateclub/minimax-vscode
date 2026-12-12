import { execFile, spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { guardTree, killTree, TREE_OPTIONS } from '../processTree';
import { SCRIPT_BOOTSTRAP } from './bootstrap';
import { SCRIPT_MAX_CALLS, type HostToScript, type ScriptToHost } from './protocol';

export interface ScriptCallResult {
  content: string;
  isError?: boolean;
}

export interface ScriptRunOptions {
  code: string;
  cwd: string;
  timeoutMs: number;
  // A tool of the agent called by the program, with the checks of a call
  // of the model.
  callTool: (name: string, input: unknown) => Promise<ScriptCallResult>;
  signal?: AbortSignal;
}

export interface ScriptRunResult {
  output: string;
  isError: boolean;
  calls: number;
}

const NODE_CACHE_MS = 60_000;
const MAX_STDERR_CHARS = 10_000;
// The answer of a program that has just ended may still be in the channel.
const EXIT_GRACE_MS = 300;
// Only what the process needs to start. The environment of the editor
// holds keys of the user, a script must not see them.
const ENV_NAMES = ['PATH', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR', 'HOME', 'USERPROFILE', 'LANG', 'LC_ALL'];

let nodeProbe: { at: number; found: boolean } | undefined;
let bootstrapFile: string | undefined;

function findNode(): Promise<boolean> {
  const now = Date.now();
  if (nodeProbe && now - nodeProbe.at < NODE_CACHE_MS) {
    return Promise.resolve(nodeProbe.found);
  }
  return new Promise<boolean>((resolve) => {
    execFile('node', ['--version'], { timeout: 5_000, windowsHide: true }, (error) => {
      nodeProbe = { at: Date.now(), found: !error };
      resolve(!error);
    });
  });
}

// The bootstrap is written into a temporary folder: a file next to the
// sources would not get into the build of esbuild.
function bootstrapPath(): string {
  if (!bootstrapFile) {
    bootstrapFile = join(mkdtempSync(join(tmpdir(), 'minimax-script-')), 'bootstrap.cjs');
    writeFileSync(bootstrapFile, SCRIPT_BOOTSTRAP, 'utf8');
  }
  return bootstrapFile;
}

function scriptEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const name of ENV_NAMES) {
    const value = process.env[name];
    if (value !== undefined) {
      env[name] = value;
    }
  }
  return env;
}

export async function runScript(options: ScriptRunOptions): Promise<ScriptRunResult> {
  if (!(await findNode())) {
    return { output: 'run_tool_script failed: Node.js was not found on PATH.', isError: true, calls: 0 };
  }
  if (options.signal?.aborted) {
    return { output: 'The request was stopped.', isError: true, calls: 0 };
  }
  return await new Promise<ScriptRunResult>((resolve) => {
    let calls = 0;
    let finished = false;
    let stderr = '';
    const child = spawn('node', [bootstrapPath()], {
      cwd: options.cwd,
      windowsHide: true,
      ...TREE_OPTIONS,
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      env: scriptEnv()
    });
    const guard = guardTree(child, options.timeoutMs, options.signal);
    const done = (result: ScriptRunResult): void => {
      if (finished) {
        return;
      }
      finished = true;
      guard.dispose();
      // A process that did not end by itself goes away a moment later.
      setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) {
          killTree(child.pid);
        }
      }, 1_000).unref();
      resolve(result);
    };
    const reply = (id: number, outcome: { content?: string; error?: string }): void => {
      if (child.connected) {
        const message: HostToScript = { kind: 'reply', id, result: JSON.stringify(outcome) };
        child.send(message);
      }
    };
    const callTool = async (message: Extract<ScriptToHost, { kind: 'call' }>): Promise<void> => {
      let input: unknown;
      try {
        input = JSON.parse(message.input);
      } catch {
        reply(message.id, { error: 'The input is not valid JSON.' });
        return;
      }
      try {
        const result = await options.callTool(message.name, input);
        if (result.isError) {
          reply(message.id, { error: String(result.content) });
        } else {
          reply(message.id, { content: String(result.content) });
        }
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        reply(message.id, { error: 'The call failed: ' + reason });
      }
    };
    child.stdout?.on('data', () => undefined);
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString('utf8')).slice(-MAX_STDERR_CHARS);
    });
    child.on('message', (message: ScriptToHost) => {
      if (message.kind === 'done') {
        done({ output: message.output.length > 0 ? message.output : '[no output]', isError: false, calls });
        return;
      }
      if (message.kind === 'error') {
        done({ output: message.message.length > 0 ? message.message : 'The script failed.', isError: true, calls });
        return;
      }
      if (calls >= SCRIPT_MAX_CALLS) {
        reply(message.id, { error: 'The script called more than ' + SCRIPT_MAX_CALLS + ' tools.' });
        return;
      }
      calls += 1;
      void callTool(message);
    });
    child.on('error', (error) => {
      done({ output: 'run_tool_script failed: ' + error.message, isError: true, calls });
    });
    child.on('exit', (code) => {
      setTimeout(() => {
        if (finished) {
          return;
        }
        if (guard.timedOut()) {
          const seconds = Math.round(options.timeoutMs / 1_000);
          done({ output: 'The script did not finish in ' + seconds + ' s and was stopped.', isError: true, calls });
          return;
        }
        if (options.signal?.aborted) {
          done({ output: 'The request was stopped.', isError: true, calls });
          return;
        }
        const tail = stderr.trim();
        const how = code === null ? '' : ' (exit code ' + code + ')';
        const details = tail.length > 0 ? ':\n' + tail : '.';
        done({ output: 'The process of the script ended without an answer' + how + details, isError: true, calls });
      }, EXIT_GRACE_MS);
    });
    const start: HostToScript = { kind: 'run', code: options.code };
    child.send(start, (error) => {
      if (error) {
        done({ output: 'run_tool_script failed: ' + error.message, isError: true, calls });
      }
    });
  });
}
