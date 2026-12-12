import type { MiniMaxController } from '../extension';
import type { RuntimeSession } from './runtime';
import { postFor } from './channel';

// The card of the questions leaves the chat with the answers, the same way
// the card of an approval leaves it. The questions and the answers stay in
// the card of the tool.
export function dropAskCard(host: MiniMaxController, askId: string): boolean {
  let found = false;
  for (const runtime of host.sessions.values()) {
    if (!runtime.uiMessages.some((message) => message.ask?.id === askId)) {
      continue;
    }
    found = true;
    runtime.uiMessages = runtime.uiMessages.filter((message) => message.ask?.id !== askId);
    postFor(host, runtime, { type: 'ask_resolved', id: askId });
  }
  return found;
}

// The questions nobody waits for anymore: the turn is over or was stopped.
export function dropAskCards(host: MiniMaxController, runtime: RuntimeSession): void {
  for (const message of runtime.uiMessages) {
    if (message.ask) {
      dropAskCard(host, message.ask.id);
    }
  }
}
