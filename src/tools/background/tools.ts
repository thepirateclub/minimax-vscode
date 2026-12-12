import { spawn, type ChildProcess } from 'node:child_process';
import { relative } from 'node:path';
import { dropExitEcho, posixScript, powershellScript, splitLeadingCd, tailLines } from '../commandOutput';
import { deleteToolFor } from '../deleteCommand';
import { killTree, TREE_OPTIONS } from '../processTree';
import { SCRATCH_REFUSAL, writesScratch } from '../scratch';
import { gitToolFor, resolveCwd, windowsShell } from '../terminal';
import type { ToolContext, ToolEntry, ToolExecutionResult } from '../types';
import {
  addProcess,
  findProcess,
  killProcess,
  listProcesses,
  markExited,
  pushOutput,
  runningCount,
  takeOutput,
  unreadOf,
  waitForOutput
} from './registry';
import {
  MAX_BACKGROUND_PROCESSES,
  MAX_READ_CHARS,
  MAX_WAIT_MS,
  STOP_WAIT_MS,
  type BackgroundProcess
} from './types';

function age(entry: BackgroundProcess): string {
  const seconds = Math.max(0, Math.round((Date.now() - entry.startedAt) / 1000));
  if (seconds < 60) {
    return seconds + 's';
  }
  if (seconds < 3600) {
    return Math.floor(seconds / 60) + 'm ' + String(seconds % 60).padStart(2, '0') + 's';
  }
  return Math.floor(seconds / 3600) + 'h ' + String(Math.floor((seconds % 3600) / 60)).padStart(2, '0') + 'm';
}

function stateOf(entry: BackgroundProcess): string {
  if (entry.state === 'running') {
    return 'running for ' + age(entry);
  }
  const code = entry.exitCode === null ? 'killed by a signal' : 'exit code ' + entry.exitCode;
  return 'exited (' + code + ') after ' + age(entry);
}

function unknownPid(pid: number): string {
  return (
    'pid ' +
    pid +
    ' is not a background process started by run_background. Only the processes of background_list can be read or stopped.'
  );
}

function failed(message: string): ToolExecutionResult {
  return { content: message, isError: true };
}

// The command starts in the same shell as run_terminal. The standard input
// is closed: a process that waits for a line of input would hang for ever.
async function startProcess(command: string, cwd: string): Promise<ChildProcess> {
  const stdio: ['ignore', 'pipe', 'pipe'] = ['ignore', 'pipe', 'pipe'];
  if (process.platform === 'win32') {
    const shell = await windowsShell();
    return spawn(shell, ['-NoProfile', '-NonInteractive', '-Command', powershellScript(command)], {
      cwd,
      stdio,
      windowsHide: true
    });
  }
  return spawn('/bin/sh', ['-c', posixScript(command)], { cwd, stdio, windowsHide: true, ...TREE_OPTIONS });
}

// Resolves when the shell is up, rejects when it cannot be started at all.
function spawned(child: ChildProcess): Promise<void> {
  return new Promise((resolve, reject) => {
    child.once('spawn', () => resolve());
    child.once('error', (error) => reject(error));
  });
}

const runBackground: ToolEntry = {
  name: 'run_background',
  description:
    'Start a shell command in the background and return its pid. The process keeps running after the turn ends, so use it for a command that does not end by itself: a dev server, a watcher, a queue worker. Read what it prints with background_output(pid), see every process with background_list() and stop one with background_stop(pid). A command that ends by itself belongs in run_terminal, which waits for it and reports its exit code.',
  approval: 'always',
  sideEffect: true,
  inputSchema: {
    type: 'object',
    properties: {
      command: { type: 'string', description: 'Shell command to start.' },
      cwd: { type: 'string', description: 'The folder to run in, relative to the workspace root, for example "app". Use it instead of cd.' }
    },
    required: ['command']
  },
  async execute(input, ctx) {
    let command = String(input['command'] ?? '');
    const leading = input['cwd'] === undefined ? splitLeadingCd(command) : undefined;
    if (leading) {
      input = { ...input, cwd: leading.cwd };
      command = leading.command;
    }
    command = dropExitEcho(command);
    if (command.trim().length === 0) {
      return failed('run_background failed: command must not be empty');
    }
    if (writesScratch(command)) {
      return failed('[stderr] ' + SCRATCH_REFUSAL);
    }
    const deleteTool = deleteToolFor(command);
    if (deleteTool) {
      return failed(
        '[stderr] The delete commands do not run in the shell, use the ' +
          deleteTool +
          ' tool instead, it shows the files to the user before it deletes them.'
      );
    }
    const gitTool = gitToolFor(command);
    if (gitTool) {
      return failed(
        '[stderr] The git commands do not run in the shell, use the ' + gitTool + ' tool instead, it reads the output of git in the code.'
      );
    }
    if (ctx.signal.aborted) {
      return failed('run_background failed: the turn was stopped before the process started');
    }
    if (runningCount() >= MAX_BACKGROUND_PROCESSES) {
      const pids = listProcesses()
        .filter((entry) => entry.state === 'running')
        .map((entry) => String(entry.pid))
        .join(', ');
      return failed(
        'run_background failed: ' +
          MAX_BACKGROUND_PROCESSES +
          ' background processes are already running (pids ' +
          pids +
          '). Stop one with background_stop before starting another.'
      );
    }
    let cwd: string;
    try {
      cwd = resolveCwd(ctx.workspaceRoot, input['cwd'] === undefined ? undefined : String(input['cwd']));
    } catch (error) {
      return failed('run_background failed: ' + (error instanceof Error ? error.message : String(error)));
    }
    let child: ChildProcess;
    try {
      child = await startProcess(command, cwd);
      await spawned(child);
    } catch (error) {
      return failed('run_background failed: ' + (error instanceof Error ? error.message : String(error)));
    }
    const pid = child.pid;
    if (pid === undefined || ctx.signal.aborted) {
      // The stop came while the shell was being chosen: nothing may stay
      // running behind a stopped turn.
      void killTree(pid);
      return failed('run_background failed: the turn was stopped before the process started');
    }
    addProcess({ pid, command, cwd, sessionId: ctx.sessionId ?? '' });
    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => pushOutput(pid, chunk));
    child.stderr?.on('data', (chunk: string) => pushOutput(pid, chunk));
    child.on('error', (error) => {
      pushOutput(pid, '\n[the process failed: ' + error.message + ']\n');
      markExited(pid, null);
    });
    child.on('exit', (code) => markExited(pid, code));
    return {
      content: [
        'Started in the background: pid ' + pid,
        'command: ' + command,
        'cwd: ' + (relative(ctx.workspaceRoot, cwd) || '.'),
        'The process is not tied to this turn: it runs until background_stop(pid: ' + pid + ') or the chat is deleted.',
        'Read its output with background_output(pid: ' + pid + ').'
      ].join('\n'),
      isError: false
    };
  }
};

const listBackground: ToolEntry = {
  name: 'background_list',
  description:
    'List the background processes started with run_background: pid, state, exit code, how long they run, the folder and the command, and how many characters of output nobody has read yet.',
  approval: 'never',
  sideEffect: false,
  inputSchema: { type: 'object', properties: {} },
  async execute(_input, ctx: ToolContext) {
    const entries = listProcesses();
    if (entries.length === 0) {
      return { content: 'No background processes. Start one with run_background.', isError: false };
    }
    const lines = entries.map((entry) => {
      const unread = unreadOf(entry);
      return [
        'pid ' + entry.pid,
        stateOf(entry),
        unread > 0 ? 'unread ' + unread + ' chars' : 'no unread output',
        'cwd ' + (relative(ctx.workspaceRoot, entry.cwd) || '.'),
        entry.command
      ].join('  ');
    });
    return { content: entries.length + ' background process(es):\n' + lines.join('\n'), isError: false };
  }
};

const outputBackground: ToolEntry = {
  name: 'background_output',
  description:
    'Read the output of a background process started with run_background. Without tail_lines it returns what the process printed since the last call and remembers how far it read. With tail_lines it returns the last lines of the whole output instead. wait_ms waits for new output, or for the process to exit, before answering. The answer starts with the state of the process.',
  approval: 'never',
  sideEffect: false,
  inputSchema: {
    type: 'object',
    properties: {
      pid: { type: 'integer', description: 'The pid of the process, as returned by run_background and listed by background_list.' },
      tail_lines: { type: 'integer', minimum: 1, description: 'Return the last lines of the whole output instead of what is new since the last call.' },
      wait_ms: { type: 'integer', minimum: 0, maximum: MAX_WAIT_MS, description: 'Wait up to this many milliseconds for new output or for the exit of the process, default 0.' }
    },
    required: ['pid']
  },
  async execute(input) {
    const pid = Number(input['pid']);
    const entry = Number.isInteger(pid) ? findProcess(pid) : undefined;
    if (!entry) {
      return failed(unknownPid(pid));
    }
    const wait = Math.min(MAX_WAIT_MS, Math.max(0, Number(input['wait_ms'] ?? 0) || 0));
    if (wait > 0 && unreadOf(entry) === 0) {
      await waitForOutput(entry.pid, wait);
    }
    const header = 'pid ' + entry.pid + ': ' + stateOf(entry);
    const tail = Math.floor(Number(input['tail_lines'] ?? 0) || 0);
    if (tail > 0) {
      // The stream ends with a line break: the empty line behind it is not
      // the last line of the output.
      const text = tailLines(entry.stream.trimEnd(), tail);
      return {
        content: header + '\n' + (text.length > 0 ? text : '[the process has not printed anything]'),
        isError: false
      };
    }
    const taken = takeOutput(entry, MAX_READ_CHARS);
    if (taken.text.trim().length === 0) {
      return { content: header + '\n[no new output]', isError: false };
    }
    const before: string[] = [];
    if (taken.cut > 0) {
      before.push('[' + taken.cut + ' characters of the output were cut from the buffer]');
    }
    const after: string[] = [];
    if (taken.rest > 0) {
      after.push('[' + taken.rest + ' more characters wait for the next call]');
    }
    return { content: [header, ...before, taken.text.trimEnd(), ...after].join('\n'), isError: false };
  }
};

const stopBackground: ToolEntry = {
  name: 'background_stop',
  description:
    'Stop a background process started with run_background: the whole tree of the process is killed, the pid has to come from background_list. The output stays readable with background_output after the stop.',
  approval: 'always',
  sideEffect: true,
  inputSchema: {
    type: 'object',
    properties: {
      pid: { type: 'integer', description: 'The pid of the process to stop, as listed by background_list.' }
    },
    required: ['pid']
  },
  async execute(input) {
    const pid = Number(input['pid']);
    const entry = Number.isInteger(pid) ? findProcess(pid) : undefined;
    if (!entry) {
      return failed(unknownPid(pid));
    }
    if (entry.state === 'exited') {
      return { content: 'pid ' + pid + ' is not running anymore (' + stateOf(entry) + '), nothing to stop.', isError: false };
    }
    await killProcess(entry);
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      entry.exited,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, STOP_WAIT_MS);
      })
    ]);
    clearTimeout(timer);
    if (entry.state === 'running') {
      return failed('The stop was sent to pid ' + pid + ', but the process is still running.');
    }
    return {
      content: 'Stopped pid ' + pid + ' (' + entry.command + '). Its output is still readable with background_output(pid: ' + pid + ').',
      isError: false
    };
  }
};

export function createBackgroundTools(): ToolEntry[] {
  return [runBackground, listBackground, outputBackground, stopBackground];
}
