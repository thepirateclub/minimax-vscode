import type { MiniMaxController } from '../extension';
import type { RuntimeSession } from './runtime';
import type { UiSelection } from '../ui/protocol';
import { moveQueued } from './queueMachine';
export { moveQueued, queueMachine } from './queueMachine';
export type { QueueEvent } from './queueMachine';
import { persist } from './sessions';
import { postFor, setState } from './channel';
import { runTurn } from './turn';
import { dropApprovalCards } from './approvals';
import { verifyTurn } from './verify';

// How many messages wait in the queue of a chat.
const MAX_QUEUE_ITEMS = 30;

export function sendQueued(host: MiniMaxController, id: string): void {
  const runtime = host.activeSession();
  if (!runtime) {
    return;
  }
  const index = runtime.queue.findIndex((item) => item.id === id);
  if (index === -1) {
    return;
  }
  const item = runtime.queue[index]!;
  if (!moveQueued(item, 'retry')) {
    return;
  }
  runtime.queue.splice(index, 1);
  runtime.queuePaused = false;
  if (runtime.busy) {
    // Send now does not wait for the turn: the message leaves the queue
    // panel at once, the turn stops, and its end sends the message. The
    // turn may still be getting ready, the flag stops it before its first
    // request.
    // Only one message goes right now: the one that waited for it before
    // is first in the queue again.
    if (runtime.interrupt) {
      runtime.queue.unshift(runtime.interrupt);
    }
    runtime.interrupt = item;
    postQueue(host, runtime);
    runtime.sendNow = true;
    runtime.stopRequested = true;
    runtime.agent?.stop();
    // The turn may be over and the check of the project may be running:
    // the message of the queue does not wait for it.
    runtime.verifyAbort?.abort();
    dropApprovalCards(host, runtime, false);
    return;
  }
  runtime.queue.unshift(item);
  postQueue(host, runtime);
  void pumpQueue(host, runtime);
}


export function sendAllQueued(host: MiniMaxController): void {
  const runtime = host.activeSession();
  if (!runtime) {
    return;
  }
  runtime.queuePaused = false;
  for (const item of runtime.queue.filter((queued) => queued.state === 'error')) {
    moveQueued(item, 'retry');
  }
  if (runtime.busy) {
    // Send all does not wait for the turn, as Send now does not: the turn
    // stops and its end sends the queue, one message after another. The
    // turn of a message of the queue is not touched, the rest of the queue
    // follows it anyway.
    const sending = runtime.queue.some((item) => item.state === 'sending');
    if (!sending || runtime.stopRequested) {
      // A stop that is already on its way must not put the queue on hold
      // again when the turn ends, the reader asked to send it.
      runtime.sendNow = true;
    }
    if (!sending) {
      runtime.stopRequested = true;
      runtime.agent?.stop();
      // The turn may be over and the check of the project may be running:
      // the queue does not wait for it.
      runtime.verifyAbort?.abort();
      dropApprovalCards(host, runtime, false);
    }
    postQueue(host, runtime);
    return;
  }
  postQueue(host, runtime);
  void pumpQueue(host, runtime);
}


// After the turn: the check of the project, then the queue. The chat stays
// busy while the check runs, a request of the reader waits in the queue.
export async function afterTurn(host: MiniMaxController, runtime: RuntimeSession,
  startedAt: number): Promise<void> {
  // The reader asked for a message of the queue now or stopped the turn:
  // the check of the project and the turn of the fix would hold the
  // message back.
  if (runtime.sendNow || runtime.stopRequested) {
    runtime.sendNow = false;
    await pumpQueue(host, runtime);
    return;
  }
  runtime.busy = true;
  const fix = await verifyTurn(host, runtime, startedAt).catch((error: unknown) => {
    host.logger.error('the project check failed to run', error);
    return undefined;
  });
  runtime.busy = false;
  // Send now could come while the check ran: the fix would go first.
  const urgent = runtime.sendNow;
  runtime.sendNow = false;
  // Stop came while the check ran: a round of fixes after it would go on
  // with the work the reader stopped.
  if (fix !== undefined && !runtime.deleted && !urgent && !runtime.stopRequested) {
    runtime.fixing = true;
    await runTurn(host, runtime, fix, [], []);
    return;
  }
  // The check left the chat in the state of a command and no turn follows
  // it: without this the panel would show a running command for ever.
  if (!runtime.deleted) {
    setState(host, 'idle', runtime);
  }
  void pumpQueue(host, runtime);
}


export function removeQueued(host: MiniMaxController, id: string): void {
  const runtime = host.activeSession();
  if (!runtime) {
    return;
  }
  const index = runtime.queue.findIndex((item) => item.id === id);
  if (index === -1) {
    return;
  }
  // A message that goes out now belongs to the turn, it is not removed.
  if (runtime.queue[index]!.state === 'sending') {
    return;
  }
  runtime.queue.splice(index, 1);
  postQueue(host, runtime);
  persist(host, runtime);
}


export function enqueue(host: MiniMaxController, runtime: RuntimeSession,
  text: string,
  mentions: string[],
  selections: UiSelection[]): void {
  runtime.queue.push({
    id: host.nextId('q'),
    text,
    mentions,
    selections,
    state: 'waiting'
  });
  trimQueue(host, runtime);
  postQueue(host, runtime);
  persist(host, runtime);
}


export function trimQueue(_host: MiniMaxController, runtime: RuntimeSession): void {
  while (runtime.queue.length > MAX_QUEUE_ITEMS) {
    const index = runtime.queue.findIndex((item) => item.state === 'done');
    if (index === -1) {
      return;
    }
    runtime.queue.splice(index, 1);
  }
}


export function postQueue(host: MiniMaxController, runtime: RuntimeSession): void {
  postFor(host, runtime, {
    type: 'queue',
    items: runtime.queue.map((item) => ({
      id: item.id,
      text: item.text,
      state: item.state,
      error: item.error
    }))
  });
}


export async function pumpQueue(host: MiniMaxController, runtime: RuntimeSession): Promise<void> {
  if (runtime.busy || runtime.queuePaused || runtime.deleted) {
    // A message sent right now does not wait in the panel: nothing pumps
    // the queue now, it comes back to the front of it.
    if (runtime.interrupt) {
      runtime.queue.unshift(runtime.interrupt);
      runtime.interrupt = undefined;
      postQueue(host, runtime);
    }
    return;
  }
  // The message the reader sent right now goes first: it interrupted the
  // turn for this.
  const next = runtime.interrupt ?? runtime.queue.find((item) => item.state === 'waiting');
  if (!next) {
    return;
  }
  runtime.interrupt = undefined;
  moveQueued(next, 'send');
  postQueue(host, runtime);
  await runTurn(host, runtime, next.text, next.mentions, next.selections, next);
}

