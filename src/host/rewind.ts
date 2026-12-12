import { relative } from 'node:path';
import { cutHistory, findRequestIndex, turnOfMessage } from '../agent/turns';
import type { TurnAnchor } from '../agent/turns';
import type { MiniMaxController } from '../extension';
import { planRestore, restoreFiles } from '../storage/backups';
import { forgetChangedFiles } from './changedFiles';
import type { RuntimeSession } from './runtime';
import { persist, postHistory } from './sessions';
import { handleSend } from './turn';

// Taking a request back and repeating it. A turn that goes away takes its
// messages, its tasks and the files it changed with it.

export async function rewindTo(host: MiniMaxController, id: string): Promise<void> {
  const runtime = host.activeSession();
  if (!runtime) {
    return;
  }
  if (runtime.busy) {
    host.panel.post({
      type: 'notice',
      message: 'The agent is busy, wait for the turn to end.',
      kind: 'warn'
    });
    return;
  }
  const index = runtime.uiMessages.findIndex((message) => message.id === id);
  if (index === -1) {
    return;
  }
  const message = runtime.uiMessages[index]!;
  if (message.role !== 'user') {
    host.panel.post({
      type: 'notice',
      message: 'Only a request of the user can be taken back.',
      kind: 'warn'
    });
    return;
  }
  const turn = runtime.turns.find((item) => item.uiId === id);
  const text = turn?.text ?? message.text ?? '';
  const mentions = turn?.mentions ?? [];
  const selections = turn?.selections ?? [];
  // The history of the model is cut before the request, the next
  // request starts from the same state.
  cutHistoryBefore(host, runtime, turn, text);
  // The turns after this one go away with the messages.
  runtime.turns = runtime.turns.filter((item) => {
    const at = runtime.uiMessages.findIndex((entry) => entry.id === item.uiId);
    return at !== -1 && at < index;
  });
  runtime.uiMessages = runtime.uiMessages.slice(0, index);
  // The list of the tasks belongs to the turn that goes away, it goes
  // away with it.
  runtime.todos = [];
  host.panel.post({ type: 'todos', todos: runtime.todos });
  // The panel gets a copy, the chat grows right after this line.
  postHistory(host, runtime);
  // The request comes back to the input field, the agent waits.
  host.panel.post({ type: 'restore_input', text, mentions, selections });
  persist(host, runtime);
  await restoreTurnFiles(host, runtime, turn?.startedAt);
}

// The rewind takes back the files the agent changed since the request: the
// chat and the disk go back to the same point. A file the user changed after
// the agent stays as it is, the notice names it.
async function restoreTurnFiles(host: MiniMaxController, runtime: RuntimeSession,
  since: number | undefined): Promise<void> {
  if (since === undefined) {
    return;
  }
  const plans = planRestore(await host.backups.takeSince(runtime.id, since));
  if (plans.length === 0) {
    return;
  }
  const { restored, skipped } = await restoreFiles(plans);
  const name = (path: string) => relative(runtime.workspaceRoot, path) || path;
  // The files that went back to the state before the turn leave the list of
  // the changed files.
  runtime.changedFiles = forgetChangedFiles(
    runtime.changedFiles,
    plans.filter((plan) => restored.includes(plan.path)).map((plan) => name(plan.path))
  );
  const parts: string[] = [];
  if (restored.length > 0) {
    parts.push('The files went back to the request: ' + restored.map(name).join(', ') + '.');
  }
  if (skipped.length > 0) {
    parts.push(
      'Left as they are, they changed after the agent: ' + skipped.map(name).join(', ') + '.'
    );
  }
  host.panel.post({
    type: 'notice',
    message: parts.join(' '),
    kind: skipped.length > 0 ? 'warn' : 'info'
  });
}

export async function retryTurn(host: MiniMaxController, id: string): Promise<void> {
  const runtime = host.activeSession();
  if (!runtime) {
    return;
  }
  if (runtime.busy) {
    host.panel.post({
      type: 'notice',
      message: 'The agent is busy, wait for the turn to end.',
      kind: 'warn'
    });
    return;
  }
  const turn = turnOfMessage(runtime.turns, runtime.uiMessages, id);
  if (!turn) {
    host.panel.post({
      type: 'notice',
      message: 'This message has no request to repeat, the chat is too old.',
      kind: 'warn'
    });
    return;
  }
  const userIndex = runtime.uiMessages.findIndex(
    (message) => message.id === turn.uiId
  );
  if (userIndex === -1) {
    return;
  }
  // The turns after this one go away with the messages.
  runtime.turns = runtime.turns.filter((item) => {
    const at = runtime.uiMessages.findIndex((message) => message.id === item.uiId);
    return at !== -1 && at < userIndex;
  });
  cutHistoryBefore(host, runtime, turn, turn.text);
  runtime.uiMessages = runtime.uiMessages.slice(0, userIndex);
  // The list of the tasks belongs to the turn that goes away, it goes
  // away with it.
  runtime.todos = [];
  host.panel.post({ type: 'todos', todos: runtime.todos });
  // The panel gets a copy, the chat grows right after this line.
  postHistory(host, runtime);
  await handleSend(host, turn.text, turn.mentions, turn.selections);
}

export function cutHistoryBefore(_host: MiniMaxController, runtime: RuntimeSession,
  turn: TurnAnchor | undefined,
  text: string): void {
  const hint = turn?.historyIndex;
  const found = findRequestIndex(runtime.history, text, hint);
  let cut = found;
  if (cut === -1) {
    // The request is not in the history any more, the place of the
    // anchor is the best guess.
    cut =
      hint !== undefined && hint >= 0
        ? Math.min(hint, runtime.history.length)
        : runtime.history.length;
  }
  // The cut must not split a call of a tool from its result, the model
  // would see a call without the answer and the API would refuse the
  // request.
  runtime.history = cutHistory(runtime.history, cut);
  runtime.agent?.setHistory(runtime.history);
}
