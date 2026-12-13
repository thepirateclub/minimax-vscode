import { calledSkillBlocks } from './skillBlocks';
import { selectionBlock } from '../agent/editorPrompts';
import type { MiniMaxController } from '../extension';
import type { RuntimeSession } from './runtime';
import type { UiSelection, QueuedMessage } from '../ui/protocol';
import { afterTurn, enqueue, moveQueued, postQueue } from './queue';
import { dropAskCards } from './asks';
import { postFor, setState } from './channel';
import { persist, startNewSession } from './sessions';
import { stopNotice } from '../agent/stopReason';
import { withInterruptNote } from '../agent/interruptNote';
import { getSettings } from '../config/settings';
import { readMentionedFiles } from '../agent/mentions';
import { formatWorkspaceProblems, mentionsProblems } from '../agent/problems';
import { goalBudgetOk, ensureAgent, planRequest } from './setup';
import { refreshQuota } from './commands';
import * as vscode from 'vscode';
import { isAbsolute, relative } from 'node:path';

// The limit of the title of a chat.
const TITLE_LIMIT = 60;

// A message sent right now is out of the queue panel while its turn runs.
// A turn that did not go out or was stopped brings it back to the front of
// the queue: the reader must not lose it.
function bringBack(runtime: RuntimeSession, queued: QueuedMessage): void {
  if (!runtime.queue.includes(queued)) {
    runtime.queue.unshift(queued);
  }
}

export async function handleSend(host: MiniMaxController, text: string,
  mentions: string[],
  selections: UiSelection[]): Promise<void> {
  let runtime = host.activeSession();
  if (!runtime) {
    startNewSession(host);
    runtime = host.activeSession();
  }
  if (!runtime) {
    return;
  }
  if (runtime.busy) {
    // The agent works, the request waits in the queue. The reader writes
    // several messages in a row, they go out one after another.
    enqueue(host, runtime, text, mentions, selections);
    return;
  }
  // The reader wrote a new request, the queue is not on hold anymore.
  runtime.queuePaused = false;
  await runTurn(host, runtime, text, mentions, selections);
}


export async function runTurn(host: MiniMaxController, runtime: RuntimeSession,
  text: string,
  mentions: string[],
  selections: UiSelection[],
  queued?: QueuedMessage): Promise<void> {
  // A deleted chat sends nothing: the queue of a chat removed in the middle
  // of a turn would start a new turn on a chat that is gone.
  if (runtime.deleted) {
    return;
  }
  // The turn is taken at once: the building of the agent takes a moment
  // and a second send in that window would start two turns on one
  // history. The queue of the reader waits behind this flag.
  runtime.busy = true;
  // The request to stop belonged to the turn before this one: that turn is
  // over, the flag must not stop the turn that starts now.
  runtime.stopRequested = false;
  // The reader interrupted the agent with this message: its request carries
  // the hidden note about comparing the work with the message, the panel
  // shows only the message. The flag belonged to the turn before this one.
  const interrupted = runtime.interrupted === true;
  runtime.interrupted = false;
  // A request of the reader starts the count of the automatic fixes anew.
  if (!runtime.fixing) {
    runtime.verifyRound = 0;
  }
  runtime.fixing = false;
  // The moment of the turn: the rewind takes back the files changed since.
  const startedAt = Date.now();
  // The budget of the goal is over, the request does not go out. The user
  // raises the limit and the work continues.
  if (!goalBudgetOk(host, runtime)) {
    runtime.busy = false;
    const notice = stopNotice(
      'goal_limit',
      getSettings().maxIterations,
      runtime.goal
    );
    postFor(host, runtime, {
      type: 'notice',
      message: notice?.message ?? 'The budget of the goal is exhausted.',
      kind: notice?.kind ?? 'warn'
    });
    // The request does not go out, it comes back to the input field, the
    // user does not lose it.
    postFor(host, runtime, { type: 'restore_input', text, mentions, selections });
    if (queued) {
      moveQueued(queued, 'fail', 'The budget of the goal is exhausted.');
      bringBack(runtime, queued);
      postQueue(host, runtime);
    }
    return;
  }
  // The agent is built from the settings, the key and the snapshot of the
  // project. A failure of that build must not leave the chat busy for ever:
  // every later request would wait in a queue that never moves.
  let buildError: string | undefined;
  const agent = await ensureAgent(host, runtime).catch((error: unknown) => {
    host.logger.error('the agent could not be built', error);
    buildError = error instanceof Error ? error.message : String(error);
    return undefined;
  });
  if (!agent) {
    runtime.busy = false;
    if (buildError) {
      postFor(host, runtime, { type: 'error', message: buildError });
      setState(host, 'error', runtime);
      // The request did not reach the chat, it comes back to the input
      // field, the user does not lose it.
      postFor(host, runtime, { type: 'restore_input', text, mentions, selections });
    }
    if (queued) {
      moveQueued(queued, 'fail', buildError ?? 'No API key, the request did not go out.');
      bringBack(runtime, queued);
      postQueue(host, runtime);
    }
    return;
  }

  // The stop of the panel reaches the plan and the build of the prompt too.
  const turnSignal = agent.beginTurn();
  // The stop came while the agent was being built: it reached the turn
  // before this one, so this turn must not go out at all.
  if (runtime.stopRequested) {
    agent.stop();
  }
  runtime.errorReported = false;
  runtime.turnStopped = false;
  runtime.lastError = undefined;
  // The place of the request in the history of the model, the anchor
  // of the turn takes it when the turn is over.
  let requestPlace = -1;
  const userId = host.nextId('user');
  const sentAt = Date.now();
  runtime.uiMessages.push({ id: userId, role: 'user', text, at: sentAt });
  postFor(host, runtime, { type: 'user_message', id: userId, text, at: sentAt });
  if (runtime.title === 'New chat') {
    const firstLine = text.trim().split('\n')[0] ?? '';
    runtime.title = firstLine.slice(0, TITLE_LIMIT) || 'New chat';
  }
  setState(host, 'thinking', runtime);
  runtime.turnStartedAt = Date.now();

  try {
    await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Window,
        title: 'MiniMax is working',
        cancellable: true
      },
      async (_progress, token) => {
        token.onCancellationRequested(() => agent.stop());
        const prompt = await buildPromptText(host, text, mentions, selections);
        requestPlace = await agent.send(
          await planRequest(host, runtime, interrupted ? withInterruptNote(prompt) : prompt, turnSignal)
        );
      }
    );
  } catch (error) {
    host.logger.error('the agent run failed', error);
    if (!runtime.errorReported) {
      const message = error instanceof Error ? error.message : String(error);
      postFor(host, runtime, { type: 'error', message });
      setState(host, 'error', runtime);
    }
  } finally {
    runtime.busy = false;
    // A question nobody can answer anymore does not stay in the chat.
    dropAskCards(host, runtime);
    // The repeats are over whatever way the turn ended.
    postFor(host, runtime, { type: 'retry_status', status: undefined });
    runtime.history = agent.getHistory();
    // The anchor of the request, the chat can roll back to it.
    runtime.turns.push({
      uiId: userId,
      text,
      historyIndex: requestPlace,
      mentions,
      selections,
      startedAt
    });
    if (queued) {
      // A message the reader sent right now is not in the queue: its turn
      // has begun and its request is in the chat. A turn that was stopped
      // or failed does not bring it back to the queue, the chat keeps the
      // request and the reader repeats it from the chat. Only a turn that
      // never began returns the message to the queue.
      const taken = !runtime.queue.includes(queued);
      if (runtime.turnStopped) {
        // The user stopped the turn, the message waits for the next
        // command. The queue is on hold until the reader asks for it.
        moveQueued(queued, 'stop');
        runtime.queuePaused = !runtime.sendNow;
      } else if (runtime.errorReported) {
        moveQueued(queued, 'fail', runtime.lastError);
      } else if (!taken) {
        // The message was sent and its request is done: it leaves the
        // queue, the chat keeps the request. Nothing in the panel stays
        // in the state "sent", the queue holds only what still waits.
        moveQueued(queued, 'sent');
        runtime.queue.splice(runtime.queue.indexOf(queued), 1);
      }
      if (!taken) {
        postQueue(host, runtime);
      }
    }
    // The reader interrupted this turn with a message of the queue: the
    // turn of that message compares the work of this one with it.
    if (runtime.turnStopped && runtime.sendNow) {
      runtime.interrupted = true;
    }
    persist(host, runtime);
    void refreshQuota(host);
    // The check of the project goes before the queue: a failure is the
    // next request of the chat, the turn of the fix pumps the queue itself.
    // Send now skips both, the flag of it is cleared there.
    void afterTurn(host, runtime, startedAt);
  }
}


export async function buildPromptText(host: MiniMaxController, text: string,
  mentions: string[],
  selections: UiSelection[]): Promise<string> {
  const blocks: string[] = [];
  const files = await readMentionedFiles(host.workspaceRoot(), text, mentions);
  if (files.length > 0) {
    host.logger.info('attached ' + files.length + ' file(s) mentioned in the request');
  }
  for (const file of files) {
    blocks.push('Attached file: ' + file.path + '\n' + file.content);
  }
  if (mentionsProblems(text)) {
    blocks.push(formatWorkspaceProblems(workspaceDiagnostics(host.workspaceRoot())));
  }
  // A skill or a command called with `/name` comes with the request.
  blocks.push(...(await calledSkillBlocks(host.workspaceRoot(), text)));
  for (const selection of selections) {
    blocks.push(selectionBlock(selection));
  }
  if (blocks.length === 0) {
    return text;
  }
  return text + '\n\n' + blocks.join('\n\n');
}

// The Problems of the editor inside the workspace, the paths relative to it.
function workspaceDiagnostics(root: string): Array<{ path: string; diagnostics: Array<{ severity: number; line: number; message: string; source?: string }> }> {
  return vscode.languages
    .getDiagnostics()
    .map(([uri, items]) => ({ path: relative(root, uri.fsPath).replace(/\\/g, '/'), items }))
    .filter((file) => root.length > 0 && !file.path.startsWith('..') && !isAbsolute(file.path))
    .map((file) => ({
      path: file.path,
      diagnostics: file.items.map((item) => ({
        severity: item.severity,
        line: item.range.start.line,
        message: item.message,
        ...(item.source ? { source: item.source } : {})
      }))
    }));
}
