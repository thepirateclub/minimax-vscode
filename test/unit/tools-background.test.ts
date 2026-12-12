import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  addProcess,
  createBackgroundTools,
  findProcess,
  listProcesses,
  MAX_BACKGROUND_PROCESSES,
  MAX_STREAM_CHARS,
  pushOutput,
  resetBackgroundProcesses,
  stopBackgroundSession,
  takeOutput,
  unreadOf
} from '../../src/tools/background';
import { toolAllowedForRole } from '../../src/tools/task';
import type { ToolContext } from '../../src/tools/types';

// A command that does not end by itself: it stands for a dev server. It
// ends after two minutes all the same, so that a run which was interrupted
// leaves no process behind.
const FOREVER = 'node -e "setTimeout(() => process.exit(0), 120000)"';
const LINES =
  'node -e "console.log(\'one\'); setTimeout(() => console.log(\'two\'), 400); setTimeout(() => process.exit(0), 120000)"';

function makeContext(root: string, sessionId = 'chat-1', signal = new AbortController().signal): ToolContext {
  return { workspaceRoot: root, signal, logger: { info: () => undefined, error: () => undefined }, sessionId };
}

function tool(name: string) {
  const entry = createBackgroundTools().find((candidate) => candidate.name === name);
  if (!entry) {
    throw new Error('the tool ' + name + ' is missing');
  }
  return entry;
}

async function makeRoot(): Promise<string> {
  return await mkdtemp(join(tmpdir(), 'mm-bg-'));
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// Every process the tests start: the end of a test makes sure that none of
// them is left behind.
const started: number[] = [];

async function start(ctx: ToolContext, command = FOREVER): Promise<number> {
  const result = await tool('run_background').execute({ command }, ctx);
  expect(result.isError).toBe(false);
  const pid = Number(/pid (\d+)/.exec(result.content)?.[1]);
  expect(pid).toBeGreaterThan(0);
  started.push(pid);
  return pid;
}

const output = (ctx: ToolContext, input: Record<string, unknown>) => tool('background_output').execute(input, ctx);

afterEach(async () => {
  // The kill is waited for: a test that leaves its processes behind makes
  // every next run slower, and a machine full of them stalls.
  await resetBackgroundProcesses();
  const pids = started.splice(0);
  await vi.waitFor(() => expect(pids.filter(alive)).toEqual([]), { timeout: 8000 });
});

describe('background processes', () => {
  it('starts a command, returns its pid and leaves the process running', async () => {
    const ctx = makeContext(await makeRoot());
    const result = await tool('run_background').execute({ command: FOREVER }, ctx);
    expect(result.isError).toBe(false);
    expect(result.content).toContain('Started in the background: pid ');
    expect(result.content).toContain('background_stop(pid: ');
    const pid = Number(/pid (\d+)/.exec(result.content)?.[1]);
    started.push(pid);
    expect(findProcess(pid)?.state).toBe('running');
    expect(alive(pid)).toBe(true);
  });

  it('keeps the process alive after the turn that started it was stopped', async () => {
    const controller = new AbortController();
    const ctx = makeContext(await makeRoot(), 'chat-1', controller.signal);
    const pid = await start(ctx);
    controller.abort();
    await new Promise((resolve) => setTimeout(resolve, 300));
    // A background process is not tied to the turn: Stop stops the turn,
    // background_stop stops the process.
    expect(findProcess(pid)?.state).toBe('running');
    expect(alive(pid)).toBe(true);
  });

  it('reads what the process printed since the last call', async () => {
    const ctx = makeContext(await makeRoot());
    const pid = await start(ctx, LINES);
    const first = await output(ctx, { pid, wait_ms: 10000 });
    expect(first.content).toContain('one');
    const second = await output(ctx, { pid, wait_ms: 10000 });
    expect(second.content).toContain('two');
    expect(second.content).not.toContain('one');
    const third = await output(ctx, { pid });
    expect(third.content).toContain('[no new output]');
  });

  it('returns the last lines of the whole output and keeps the cursor', async () => {
    const ctx = makeContext(await makeRoot());
    const pid = await start(ctx, LINES);
    await vi.waitFor(() => expect(unreadOf(findProcess(pid)!)).toBeGreaterThan(0), { timeout: 10000 });
    const tail = await output(ctx, { pid, tail_lines: 1 });
    expect(tail.content).toContain('one');
    expect(tail.content).not.toContain('two');
    // tail_lines reads the buffer without reading it up: the new output
    // stays for the next call.
    expect(unreadOf(findProcess(pid)!)).toBeGreaterThan(0);
  });

  it('lists the processes with the exit code of a finished one', async () => {
    const ctx = makeContext(await makeRoot());
    const pid = await start(ctx, 'node -e "process.exit(3)"');
    await vi.waitFor(() => expect(findProcess(pid)?.state).toBe('exited'), { timeout: 10000 });
    const list = await tool('background_list').execute({}, ctx);
    expect(list.content).toContain('pid ' + pid);
    expect(list.content).toContain('exit code 3');
    expect(list.content).toContain('node -e "process.exit(3)"');
  });

  it('says that nobody runs when the registry is empty', async () => {
    const list = await tool('background_list').execute({}, makeContext(await makeRoot()));
    expect(list.content).toContain('No background processes');
  });

  it('stops the tree of the process, the output stays readable', async () => {
    const ctx = makeContext(await makeRoot());
    const pid = await start(ctx, LINES);
    await vi.waitFor(() => expect(unreadOf(findProcess(pid)!)).toBeGreaterThan(0), { timeout: 10000 });
    const stop = await tool('background_stop').execute({ pid }, ctx);
    expect(stop.isError).toBe(false);
    expect(stop.content).toContain('Stopped pid ' + pid);
    expect(findProcess(pid)?.state).toBe('exited');
    await vi.waitFor(() => expect(alive(pid)).toBe(false), { timeout: 10000 });
    const tail = await output(ctx, { pid, tail_lines: 5 });
    expect(tail.content).toContain('one');
  });

  it('refuses a pid that run_background did not start', async () => {
    const ctx = makeContext(await makeRoot());
    const read = await output(ctx, { pid: 999999 });
    expect(read.isError).toBe(true);
    expect(read.content).toContain('is not a background process');
    const stop = await tool('background_stop').execute({ pid: 999999 }, ctx);
    expect(stop.isError).toBe(true);
    expect(stop.content).toContain('is not a background process');
  });

  it('refuses the commands that have a tool of their own and a stopped turn', async () => {
    const ctx = makeContext(await makeRoot());
    const git = await tool('run_background').execute({ command: 'git status' }, ctx);
    expect(git.isError).toBe(true);
    expect(git.content).toContain('git_status');
    const remove = await tool('run_background').execute({ command: 'rm -rf build' }, ctx);
    expect(remove.isError).toBe(true);
    expect(remove.content).toContain('delete_files');
    const aborted = new AbortController();
    aborted.abort();
    const stopped = await tool('run_background').execute(
      { command: FOREVER },
      makeContext(ctx.workspaceRoot, 'chat-1', aborted.signal)
    );
    expect(stopped.isError).toBe(true);
    expect(listProcesses()).toEqual([]);
  });

  it('refuses to start more than the limit of processes', async () => {
    const ctx = makeContext(await makeRoot());
    for (let index = 0; index < MAX_BACKGROUND_PROCESSES; index += 1) {
      await start(ctx);
    }
    const extra = await tool('run_background').execute({ command: FOREVER }, ctx);
    expect(extra.isError).toBe(true);
    expect(extra.content).toContain(MAX_BACKGROUND_PROCESSES + ' background processes are already running');
  }, 60000);

  it('kills the processes of a deleted chat and keeps the others', async () => {
    const root = await makeRoot();
    const mine = await start(makeContext(root, 'chat-1'));
    const other = await start(makeContext(root, 'chat-2'));
    await stopBackgroundSession('chat-1');
    expect(findProcess(mine)).toBeUndefined();
    expect(findProcess(other)?.state).toBe('running');
    await vi.waitFor(() => expect(alive(mine)).toBe(false), { timeout: 10000 });
    expect(alive(other)).toBe(true);
  });

  it('cuts the stream to its limit, says how much was cut and drops the colors', () => {
    const entry = addProcess({ pid: 424242, command: 'fake', cwd: '/', sessionId: 'chat-1' });
    pushOutput(424242, 'x'.repeat(MAX_STREAM_CHARS + 500));
    const taken = takeOutput(entry, MAX_STREAM_CHARS);
    expect(taken.cut).toBe(500);
    expect(taken.text).toHaveLength(MAX_STREAM_CHARS);
    expect(taken.rest).toBe(0);
    const colored = addProcess({ pid: 424243, command: 'fake', cwd: '/', sessionId: 'chat-1' });
    pushOutput(424243, '\u001b[31mred\u001b[0m\n');
    expect(colored.stream).toBe('red\n');
  });

  it('gives the role that writes the tools that change, the readers only the registry', () => {
    const run = tool('run_background');
    const list = tool('background_list');
    expect(toolAllowedForRole(run, 'worker')).toBe(true);
    expect(toolAllowedForRole(run, 'explore')).toBe(false);
    expect(toolAllowedForRole(run, 'verifier')).toBe(false);
    expect(toolAllowedForRole(list, 'explore')).toBe(true);
    expect(toolAllowedForRole(list, 'worker')).toBe(true);
  });
});
