import { execFile, spawn, type ChildProcess, type ExecFileException } from 'node:child_process';

// The timeout and the stop of a command killed only the shell: a server or
// a watcher started by the command lived on after the timeout and after the
// editor closed. The whole tree goes: taskkill /T on Windows, the process
// group on POSIX (the shell is started detached, it leads its own group).

export function killTree(pid: number | undefined): Promise<void> {
  if (pid === undefined) {
    return Promise.resolve();
  }
  if (process.platform === 'win32') {
    // The promise is done when taskkill is done, so that a caller who has
    // to be sure the tree is gone can wait for it.
    return new Promise((resolve) => {
      execFile('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true }, () => resolve());
    });
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // The process is already gone.
    }
  }
  return Promise.resolve();
}

// The options of a shell that leads its own group of processes on POSIX.
export const TREE_OPTIONS = process.platform === 'win32' ? {} : { detached: true };

export interface TreeGuard {
  timedOut: () => boolean;
  dispose: () => void;
}

// Kills the tree of the child on the timeout and on the stop of the turn.
// The tree is walked while the shell is alive: on Windows the children of a
// dead shell cannot be found anymore.
export function guardTree(child: ChildProcess, timeoutMs: number, signal?: AbortSignal): TreeGuard {
  let expired = false;
  const timer = setTimeout(() => {
    expired = true;
    void killTree(child.pid);
  }, timeoutMs);
  const onAbort = (): void => {
    void killTree(child.pid);
  };
  // The stop may come before the command starts: a listener on a signal
  // that is already aborted never fires, and the command would run on.
  if (signal?.aborted) {
    void killTree(child.pid);
  } else {
    signal?.addEventListener('abort', onAbort, { once: true });
  }
  const dispose = (): void => {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  };
  child.once('exit', dispose);
  return { timedOut: () => expired, dispose };
}

// How long the answer waits for the output after the shell is gone.
const OUTPUT_GRACE_MS = 2000;

// What the answer says when a process of the command holds its output open.
const OUTPUT_HELD =
  '\nthe command ended, but a process of it still holds the output open: the answer may be cut';

// The shell of a command, with the output it prints. Only `spawn` makes the
// child a group leader on POSIX: `exec` and `execFile` drop `detached`
// without a word, the kill of the group failed with ESRCH, only the shell
// died and a child of the command held its output open, the turn hung.
//
// The answer comes when the shell is done and its output is closed, or a
// moment after the shell exits when a process of the command keeps the
// output open: the guard of the timeout and of the stop is gone with the
// shell, nothing else could end the wait, and the turn stayed busy forever.
// The answer has the shape of the callback of `exec`.
export function runShell(
  file: string,
  args: string[],
  options: { cwd: string; maxBuffer: number; detached?: boolean },
  done: (error: ExecFileException | null, stdout: string, stderr: string) => void
): ChildProcess {
  const child = spawn(file, args, { cwd: options.cwd, detached: options.detached, windowsHide: true });
  let stdout = '';
  let stderr = '';
  const take = (current: string, chunk: Buffer): string =>
    current.length >= options.maxBuffer ? current : (current + chunk.toString('utf8')).slice(0, options.maxBuffer);
  child.stdout.on('data', (chunk: Buffer) => {
    stdout = take(stdout, chunk);
  });
  child.stderr.on('data', (chunk: Buffer) => {
    stderr = take(stderr, chunk);
  });
  let finished = false;
  let grace: ReturnType<typeof setTimeout> | undefined;
  const finish = (error: ExecFileException | null, held: boolean): void => {
    if (finished) {
      return;
    }
    finished = true;
    if (grace !== undefined) {
      clearTimeout(grace);
    }
    done(error, stdout, held ? stderr + OUTPUT_HELD : stderr);
  };
  const failure = (code: number | null, signal: NodeJS.Signals | null): ExecFileException | null => {
    if (code === 0) {
      return null;
    }
    const error: ExecFileException = new Error(
      'Command failed: ' + (signal ? 'killed by ' + signal : 'exit code ' + String(code))
    );
    if (code !== null) {
      error.code = code;
    }
    if (signal !== null) {
      error.signal = signal;
    }
    error.killed = signal !== null;
    return error;
  };
  child.on('error', (error) => finish(error, false));
  child.on('exit', (code, signal) => {
    grace = setTimeout(() => finish(failure(code, signal), true), OUTPUT_GRACE_MS);
  });
  child.on('close', (code, signal) => finish(failure(code, signal), false));
  return child;
}
