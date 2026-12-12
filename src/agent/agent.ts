import { findLeakedCall, leakedCallNotice } from '../api/leakedCalls';

import { clearOldToolResults } from '../api/clearResults';
import { balanceHistory } from '../api/history';
import type {
  AnthropicContentBlock,
  AnthropicMessage,
  StreamEvent,
  Usage,
} from '../api/types';
import {
  addUsage,
  progressCheck, todoCheck, noteCheck, isReadingCall } from './toolRunner';
import { callTool } from './toolCall';
import { streamWithRetry } from './retry';
import { applyDelta, assistantMachine, deltasOf } from './assistant';
import type { AssistantMessageState } from './assistant';
import type { AgentOptions, AgentRunResult } from './types';
export { DEFAULT_MAX_RETRIES, retryDelay } from './retry';
export { assistantMachine, applyDelta, deltasOf } from './assistant';
export type { AssistantDelta, AssistantMessageState, DeltaKind } from './assistant';
export type { AgentEvent, AgentOptions, AgentRunOptions, AgentRunResult } from './types';

// The answers in a row with a call of a tool in the text, then the turn ends.
const MAX_LEAKS = 2;
// The sub-agents of one answer that run at the same time.
export const MAX_PARALLEL_TASKS = 3;



// One action can send several requests to the API, the spend of the action
// is the sum of all of them.

export class Agent {
  private readonly options: AgentOptions;
  // The turn that moved to the fallback model stays on it.
  private readonly route = { onFallback: false };
  private readonly controller = new AbortController();
  // The state of the machine of the message of the assistant: the process
  // changes it by the result of the step.
  private assistantState: AssistantMessageState = assistantMachine.initial;
  // The work of the turn so far: the request, the answers, the calls of the
  // tools and their results. A turn that was interrupted keeps it, the next
  // request has to know what the agent was doing.
  private working: AnthropicMessage[] = [];
  // The text of the answer that came before an interruption.
  private partial = '';

  constructor(options: AgentOptions) {
    this.options = options;
  }

  abort(): void {
    this.controller.abort();
  }

  // What the turn has done by the moment it was interrupted.
  getWorking(): AnthropicMessage[] {
    return this.working;
  }

  async run(userText: string, history: AnthropicMessage[]): Promise<AgentRunResult> {
    // A history that breaks the rule of the calls and their results is
    // refused by the API, it is repaired before the request goes out.
    const messages: AnthropicMessage[] = balanceHistory([...history]);
    const last = messages[messages.length - 1];
    // The text of the request goes into its own message. A message that
    // carries the result of a tool call must not hold it, the API refuses
    // such a message with "tool call result does not follow tool call".
    const carriesResult =
      last?.role === 'user' && last.content.some((block) => block.type === 'tool_result');
    if (last && last.role === 'user' && !carriesResult) {
      // The protocol combines consecutive user turns, but a single turn keeps
      // the request valid even for a stricter implementation.
      messages[messages.length - 1] = {
        role: 'user',
        content: [...last.content, { type: 'text', text: userText }]
      };
    } else {
      messages.push({ role: 'user', content: [{ type: 'text', text: userText }] });
    }
    const requestIndex = messages.length - 1;
    // The work of the turn is kept from the start: a throw of the run
    // leaves it whole for the next request.
    this.working = messages;
    const identicalCalls = new Map<string, number>();
    // The actions of the turn, the check of the progress counts them.
    let actions = 0;
    // The actions since the last todo_write, for the reminder of the list.
    let sinceTodo = 0;
    // The reading actions since the last note_write, for the reminder of the notes.
    let sinceNote = 0;
    // The answers in a row whose call of a tool came as text.
    let leaks = 0;
    let usage: Usage = { inputTokens: 0, outputTokens: 0 };

    for (let iteration = 0; iteration < this.options.maxIterations; iteration++) {
      // A new turn of the model: the message of the assistant starts anew.
      this.assistantState = assistantMachine.initial;
      this.partial = '';
      // The request carries the old long results of the tools as stubs, the
      // history of the run keeps them whole (src/api/clearResults.ts).
      const request = clearOldToolResults(messages);
      let streamed: Awaited<ReturnType<typeof streamWithRetry>>;
      try {
        streamed = await streamWithRetry(this.options, this.controller, request, (event) => this.applyAssistant(event), this.route);
      } catch (error) {
        // The turn was interrupted in the middle of the answer: what it
        // said stays in the work, the next request sees it.
        this.keepPartial();
        throw error;
      }
      const blocks = streamed.blocks;
      usage = addUsage(usage, streamed.usage);
      // The spend of every request goes to the host, the limits of the goal
      // are checked there.
      this.options.onEvent({ type: 'usage', usage: streamed.usage });

      messages.push({ role: 'assistant', content: blocks });

      const toolUses = blocks.filter(
        (block): block is Extract<AnthropicContentBlock, { type: 'tool_use' }> =>
          block.type === 'tool_use'
      );
      if (toolUses.length === 0) {
        // The call came as text and did not run: the model is told so and
        // calls again. Two such answers in a row end the turn as they are.
        const text = blocks.map((block) => (block.type === 'text' ? block.text : '')).join('');
        const leak = findLeakedCall(text);
        if (leak && leaks < MAX_LEAKS) {
          leaks += 1;
          messages.push({ role: 'user', content: [{ type: 'text', text: leakedCallNotice(leak) }] });
          continue;
        }
        this.options.onEvent({ type: 'done', stopReason: streamed.stopReason, usage });
        return { messages, stopReason: streamed.stopReason, usage, requestIndex };
      }

      // The budget of the goal. The request that just went out can be the one
      // that broke the budget, then the tools do not run and the model gets no
      // more work. The check does not stand at the top of the loop: an answer
      // that ends the turn without tools stays an answer.
      if (this.options.budget && !this.options.budget()) {
        this.options.onEvent({ type: 'done', stopReason: 'goal_limit', usage });
        return { messages, stopReason: 'goal_limit', usage, requestIndex };
      }

      const results: AnthropicContentBlock[] = [];
      for (let index = 0; index < toolUses.length; ) {
        // The sub-agents of one answer work at the same time: each has its
        // own history, waiting for one before the next only cost time.
        let end = index + 1;
        if (toolUses[index]!.name === 'task') {
          while (end < toolUses.length && end - index < MAX_PARALLEL_TASKS && toolUses[end]!.name === 'task') {
            end += 1;
          }
        }
        const done = await Promise.all(
          toolUses.slice(index, end).map((use) => callTool(this.options, this.controller.signal, use, identicalCalls))
        );
        for (const one of done) {
          results.push(one.block);
          if (one.usage) {
            usage = addUsage(usage, one.usage);
          }
        }
        index = end;
      }

      // The note rides on the last result: a text block next to the results
      // breaks the protocol of MiniMax (2013).
      sinceTodo = toolUses.some((use) => use.name === 'todo_write') ? 0 : sinceTodo + toolUses.length;
      const reminder = (this.options.depth ?? 0) === 0 ? todoCheck(this.options.sessionState?.todos ?? [], sinceTodo) : undefined;
      if (reminder) {
        sinceTodo = 0;
      }
      const main = (this.options.depth ?? 0) === 0;
      const reads = toolUses.filter((use) => isReadingCall(use.name, this.options.registry.get(use.name)?.sideEffect ?? true)).length;
      sinceNote = toolUses.some((use) => use.name === 'note_write') ? 0 : sinceNote + reads;
      const noteReminder = main && this.options.registry.get('note_write') ? noteCheck(sinceNote) : undefined;
      if (noteReminder) {
        sinceNote = 0;
      }
      const check = (progressCheck(actions, actions + toolUses.length) ?? '') + (reminder ?? '') + (noteReminder ?? '');
      actions += toolUses.length;
      const last = results[results.length - 1];
      if (check && last && last.type === 'tool_result') {
        last.content = (typeof last.content === 'string' ? last.content : JSON.stringify(last.content)) + check;
      }
      messages.push({ role: 'user', content: results });
    }

    this.options.onEvent({ type: 'done', stopReason: 'max_iterations', usage });
    return { messages, stopReason: 'max_iterations', usage, requestIndex };
  }

  // The process of the message of the assistant: the machine changes its
  // state by the result of the step, the events of the step go to the panel.
  // The text of the answer that reached the panel before the interruption
  // stays in the work as a message of the assistant.
  private keepPartial(): void {
    const text = this.partial.trim();
    this.partial = '';
    if (text.length > 0) {
      this.working.push({ role: 'assistant', content: [{ type: 'text', text }] });
    }
  }

  private applyAssistant(event: StreamEvent): void {
    for (const delta of deltasOf(event)) {
      const result = applyDelta(this.assistantState, delta);
      this.assistantState = result.state;
      result.events.forEach((item) => {
        if (item.type === 'assistant_text') {
          this.partial += item.text;
        }
        this.options.onEvent(item);
      });
    }
  }

}
