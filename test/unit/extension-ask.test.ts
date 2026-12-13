import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { state } from '../helpers/vscodeMock';
import { waitForState, TEXT_SSE, stubFetch, boot, ofType } from '../helpers/extensionHarness';

vi.mock('vscode', async () => (await import('../helpers/vscodeMock')).vscodeMock());

const QUESTIONS = [
  { question: 'Which database?', options: ['PostgreSQL', 'SQLite'] },
  { question: 'Which port?' }
];

// The model calls ask_user with two questions.
function askSse(): string {
  const input = JSON.stringify({ questions: QUESTIONS });
  return [
    'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"toolu_1","name":"ask_user","input":{}}}\n\n',
    'event: content_block_delta\ndata: ' +
      JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: input } }) +
      '\n\n',
    'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":9}}\n\n',
    'event: message_stop\ndata: {"type":"message_stop"}\n\n'
  ].join('');
}

function send(text: string): void {
  state.receive?.({ type: 'send', text, mentions: [], selections: [] });
}

async function start(responses: string[]): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'mm-ext-'));
  state.config.set('root', root);
  state.secrets.set('minimax.apiKey', 'test-key');
  state.responses.push(...responses);
  await boot();
}

function toolResults(body: string | undefined): Array<{ content?: unknown; is_error?: boolean }> {
  const parsed = JSON.parse(body ?? '{}') as { messages?: Array<{ content?: unknown }> };
  const messages = parsed.messages ?? [];
  return messages.flatMap((message) =>
    Array.isArray(message.content)
      ? (message.content as Array<{ type?: string; content?: unknown; is_error?: boolean }>).filter(
          (block) => block.type === 'tool_result'
        )
      : []
  );
}

describe('the questions of the agent', () => {
  beforeEach(() => {
    state.commands.clear();
    state.viewProviders.clear();
    state.config.clear();
    state.workspaceConfig.clear();
    state.secrets.clear();
    state.globalState.clear();
    state.posted = [];
    state.fetched = [];
    state.headers = [];
    state.bodies = [];
    state.responses = [];
    state.editor = undefined;
    state.documents.length = 0;
    state.files.length = 0;
    state.failState = false;
    state.receive = undefined;
    state.progressCancel = undefined;
    state.warningAnswer = undefined;
    state.warningCalls.length = 0;
    state.theme = 2;
    state.themeListener = undefined;
    state.opened.length = 0;
    state.shown.length = 0;
    state.holdResponse = undefined;
    stubFetch(state.responses, {
      fetched: state.fetched,
      headers: state.headers,
      bodies: state.bodies
    });
  });

  it('shows the questions, sends the answers to the model and drops the card', async () => {
    await start([askSse(), TEXT_SSE]);
    send('build the app');
    await waitForState(() => {
      expect(ofType('ask_request')).toHaveLength(1);
    });
    const ask = ofType('ask_request')[0]!.ask;
    expect(ask.questions).toEqual(QUESTIONS);
    expect(ask.id).toMatch(/^ask-/);
    // The turn waits: no second request before the answers.
    expect(state.bodies).toHaveLength(1);

    state.receive?.({ type: 'answer', id: ask.id, answers: ['PostgreSQL', ''] });
    await waitForState(() => {
      expect(ofType('status').at(-1)?.state).toBe('idle');
    });
    expect(ofType('ask_resolved').map((message) => message.id)).toEqual([ask.id]);
    expect(state.bodies).toHaveLength(2);
    const results = toolResults(state.bodies[1]);
    expect(results).toHaveLength(1);
    expect(String(results[0]?.content)).toContain('Q: Which database?\nA: PostgreSQL');
    expect(String(results[0]?.content)).toContain('Q: Which port?\nA: (no answer)');
    expect(results[0]?.is_error).toBe(false);
  });

  it('drops the card with the answers, the turn goes on', async () => {
    // The answer of the server to the second request waits for the test.
    await start([askSse(), 'HOLD']);
    send('build the app');
    await waitForState(() => {
      expect(ofType('ask_request')).toHaveLength(1);
    });
    const ask = ofType('ask_request')[0]!.ask;
    state.receive?.({ type: 'answer', id: ask.id, answers: ['PostgreSQL', ''] });
    // The card is gone while the turn still runs: it must not wait for the
    // end of the turn.
    await waitForState(() => {
      expect(ofType('ask_resolved').map((message) => message.id)).toEqual([ask.id]);
    });
    await waitForState(() => {
      expect(state.bodies).toHaveLength(2);
    });
    expect(ofType('status').at(-1)?.state).not.toBe('idle');
    state.holdResponse?.();
    await waitForState(() => {
      expect(ofType('status').at(-1)?.state).toBe('idle');
    });
  });

  it('drops the card and ends the turn when the reader stops it', async () => {
    await start([askSse(), TEXT_SSE]);
    send('build the app');
    await waitForState(() => {
      expect(ofType('ask_request')).toHaveLength(1);
    });
    const ask = ofType('ask_request')[0]!.ask;
    state.receive?.({ type: 'stop' });
    await waitForState(() => {
      expect(ofType('ask_resolved').map((message) => message.id)).toEqual([ask.id]);
    });
    await waitForState(() => {
      expect(ofType('status').at(-1)?.state).toBe('idle');
    });
    // The turn did not go on with an answer that never came.
    expect(ofType('ask_request')).toHaveLength(1);
    const results = toolResults(state.bodies[1]);
    expect(String(results[0]?.content)).toContain('stopped the turn without answering');
    expect(results[0]?.is_error).toBe(true);
  });

  it('lets a card nobody waits for go', async () => {
    await start([TEXT_SSE]);
    await boot();
    state.receive?.({ type: 'answer', id: 'ask-gone', answers: ['PostgreSQL'] });
    await waitForState(() => {
      expect(ofType('ask_resolved').map((message) => message.id)).toEqual(['ask-gone']);
    });
  });
});
