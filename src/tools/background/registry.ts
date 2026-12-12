import { stripAnsi } from '../commandOutput';
import { killTree } from '../processTree';
import {
  MAX_FINISHED_ENTRIES,
  MAX_STREAM_CHARS,
  type BackgroundProcess
} from './types';

const processes = new Map<number, BackgroundProcess>();
const exits = new Map<number, () => void>();
const waiters = new Map<number, Set<() => void>>();

function wake(pid: number): void {
  const pending = waiters.get(pid);
  if (!pending) {
    return;
  }
  waiters.delete(pid);
  for (const resolve of pending) {
    resolve();
  }
}

function forget(pid: number): void {
  exits.get(pid)?.();
  exits.delete(pid);
  processes.delete(pid);
  wake(pid);
}

// The finished processes stay in the registry so their output can still be
// read. Only the oldest go when the list grows.
function trimFinished(): void {
  const finished = [...processes.values()]
    .filter((entry) => entry.state === 'exited')
    .sort((a, b) => a.startedAt - b.startedAt);
  while (finished.length > MAX_FINISHED_ENTRIES) {
    const oldest = finished.shift();
    if (oldest) {
      forget(oldest.pid);
    }
  }
}

export function listProcesses(): BackgroundProcess[] {
  return [...processes.values()].sort((a, b) => b.startedAt - a.startedAt);
}

export function findProcess(pid: number): BackgroundProcess | undefined {
  return processes.get(pid);
}

export function runningCount(): number {
  return listProcesses().filter((entry) => entry.state === 'running').length;
}

export function addProcess(start: {
  pid: number;
  command: string;
  cwd: string;
  sessionId: string;
}): BackgroundProcess {
  trimFinished();
  // The system gives the pid of a dead process to a new one sooner or later:
  // the entry of the old process goes away with its stream.
  if (processes.has(start.pid)) {
    forget(start.pid);
  }
  let markExited: () => void = () => undefined;
  const exited = new Promise<void>((resolve) => {
    markExited = resolve;
  });
  const entry: BackgroundProcess = {
    ...start,
    startedAt: Date.now(),
    state: 'running',
    exitCode: null,
    stream: '',
    dropped: 0,
    read: 0,
    exited
  };
  processes.set(entry.pid, entry);
  exits.set(entry.pid, markExited);
  return entry;
}

export function pushOutput(pid: number, text: string): void {
  const entry = processes.get(pid);
  if (!entry || text.length === 0) {
    return;
  }
  const clean = stripAnsi(text);
  entry.stream += clean;
  if (entry.stream.length > MAX_STREAM_CHARS) {
    const extra = entry.stream.length - MAX_STREAM_CHARS;
    entry.stream = entry.stream.slice(extra);
    entry.dropped += extra;
  }
  wake(pid);
}

export function markExited(pid: number, code: number | null): void {
  const entry = processes.get(pid);
  if (!entry || entry.state === 'exited') {
    return;
  }
  entry.state = 'exited';
  entry.exitCode = code;
  exits.get(pid)?.();
  exits.delete(pid);
  wake(pid);
}

// The characters of the stream nobody has read yet.
export function unreadOf(entry: BackgroundProcess): number {
  return entry.dropped + entry.stream.length - entry.read;
}

// Takes up to limit unread characters of the stream and moves the cursor.
// cut tells how many unread characters went away with the head of the
// buffer, rest how many stay for the next call.
export function takeOutput(
  entry: BackgroundProcess,
  limit: number
): { text: string; cut: number; rest: number } {
  const cut = Math.max(0, entry.dropped - entry.read);
  const start = Math.max(entry.read, entry.dropped);
  const from = start - entry.dropped;
  const text = entry.stream.slice(from, from + limit);
  entry.read = start + text.length;
  return { text, cut, rest: unreadOf(entry) };
}

// Resolves when the process prints something new, when it exits, or after
// the timeout, whichever comes first.
export function waitForOutput(pid: number, timeoutMs: number): Promise<void> {
  const entry = processes.get(pid);
  if (!entry || entry.state === 'exited') {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const pending = waiters.get(pid) ?? new Set<() => void>();
    waiters.set(pid, pending);
    const done = (): void => {
      clearTimeout(timer);
      pending.delete(done);
      resolve();
    };
    const timer = setTimeout(done, timeoutMs);
    pending.add(done);
  });
}

export function killProcess(entry: BackgroundProcess): Promise<void> {
  return entry.state === 'running' ? killTree(entry.pid) : Promise.resolve();
}

// The chat is gone: its processes go with it, the entries leave the registry.
// The promise is done when the processes are killed.
export async function stopBackgroundSession(sessionId: string): Promise<void> {
  const kills: Promise<void>[] = [];
  for (const entry of listProcesses()) {
    if (entry.sessionId !== sessionId) {
      continue;
    }
    kills.push(killProcess(entry));
    forget(entry.pid);
  }
  await Promise.all(kills);
}

// The extension is closing: nothing is left running behind it.
export async function resetBackgroundProcesses(): Promise<void> {
  const kills: Promise<void>[] = [];
  for (const entry of listProcesses()) {
    kills.push(killProcess(entry));
    forget(entry.pid);
  }
  await Promise.all(kills);
}
