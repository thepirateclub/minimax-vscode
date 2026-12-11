// A background process is a command that does not end by itself: a dev
// server, a watcher, a queue worker. The turn must not wait for it, so the
// tool starts the command, registers it and returns its pid at once. The
// registry keeps what the process prints so the agent can read the stream
// later, and it is the only place that knows the pid: a process that
// run_background did not start cannot be stopped through the tools.

export const MAX_BACKGROUND_PROCESSES = 8;
export const MAX_FINISHED_ENTRIES = 20;
export const MAX_STREAM_CHARS = 200_000;
export const MAX_READ_CHARS = 30_000;
export const MAX_WAIT_MS = 30_000;
export const STOP_WAIT_MS = 3_000;

export type BackgroundState = 'running' | 'exited';

export interface BackgroundProcess {
  pid: number;
  command: string;
  cwd: string;
  sessionId: string;
  startedAt: number;
  state: BackgroundState;
  // The code of the exit, null when a signal killed the process.
  exitCode: number | null;
  // The last MAX_STREAM_CHARS characters of the stream, colors removed.
  stream: string;
  // How many characters of the stream were cut from its head.
  dropped: number;
  // How many characters of the stream the reader has already taken.
  read: number;
  // Resolves when the process is gone.
  exited: Promise<void>;
}
