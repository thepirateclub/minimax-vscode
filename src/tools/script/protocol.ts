// The channel between the extension host and the process of a script of
// programmatic tool calling, and the limits of a script.

// A script that hangs is killed. The default is a minute.
export const SCRIPT_DEFAULT_TIMEOUT_MS = 60_000;
export const SCRIPT_MIN_TIMEOUT_MS = 1_000;
export const SCRIPT_MAX_TIMEOUT_MS = 300_000;

// The calls of the tools of one script. A program that loops over the tools
// must not fill the chat with cards.
export const SCRIPT_MAX_CALLS = 200;
export const SCRIPT_MAX_OUTPUT_CHARS = 20_000;

// What the process of a script sends to the host. The input of a call and
// the output of a script are strings: nothing but text crosses the border
// between the program and the host.
export type ScriptToHost =
  | { kind: 'call'; id: number; name: string; input: string }
  | { kind: 'done'; output: string }
  | { kind: 'error'; message: string };

export type HostToScript =
  | { kind: 'run'; code: string }
  // The result is the JSON text of { content } or of { error }: the
  // program parses it itself and gets nothing of the host.
  | { kind: 'reply'; id: number; result: string };

// The tools a script may not call: they start an agent, an interpreter or
// a process of their own, a script cannot drive them.
export const SCRIPT_DENIED_TOOLS: readonly string[] = [
  'task',
  'repl_node',
  'repl_python',
  'run_tool_script',
  'run_background',
  'ask_user'
];

export function resolveScriptTimeout(value: unknown): number {
  const wanted =
    typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : SCRIPT_DEFAULT_TIMEOUT_MS;
  return Math.min(SCRIPT_MAX_TIMEOUT_MS, Math.max(SCRIPT_MIN_TIMEOUT_MS, wanted));
}

// The head of a long output is what the program meant to print, the tail
// is where an error hides.
export function truncateScriptOutput(text: string, limit = SCRIPT_MAX_OUTPUT_CHARS): string {
  if (text.length <= limit) {
    return text;
  }
  const cut = text.length - limit;
  const tail = Math.min(2_000, Math.floor(limit / 5));
  const head = limit - tail;
  return text.slice(0, head) + '\n[output truncated: ' + cut + ' characters cut]\n' + text.slice(text.length - tail);
}
