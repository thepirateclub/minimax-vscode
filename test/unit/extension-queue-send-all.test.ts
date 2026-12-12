import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { state } from '../helpers/vscodeMock';
import { waitForState, TEXT_SSE, stubFetch, boot, ofType } from '../helpers/extensionHarness';

vi.mock('vscode', async () => (await import('../helpers/vscodeMock')).vscodeMock());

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

function texts(): string[] {
  return ofType('user_message').map((message) => message.text);
}

function messageCalls(): number {
  return state.fetched.filter((href) => href.includes('/anthropic/v1/messages')).length;
}

async function held(): Promise<void> {
  await waitForState(() => {
    expect(state.holdResponse).toBeDefined();
  });
}

describe('send all', () => {  beforeEach(() => {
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

  it('sends every message of a queue on hold after a stop', async () => {
    await start(['HOLD', TEXT_SSE, TEXT_SSE]);
    send('first');
    await held();
    send('second');
    send('third');
    await waitForState(() => {
      expect(ofType('queue').at(-1)?.items.length).toBe(2);
    });
    state.receive?.({ type: 'stop' });
    await waitForState(() => {
      expect(ofType('status').at(-1)?.state).toBe('idle');
    });
    expect(texts()).toHaveLength(1);
    state.receive?.({ type: 'send_all_queued' });
    await waitForState(() => {
      expect(ofType('queue').at(-1)?.items.map((item) => item.state)).toEqual(['done', 'done']);
    });
    expect(texts()).toEqual(['first', 'second', 'third']);
  });

  it('sends a queue on hold when send all comes before the stopped turn is over', async () => {
    await start(['HOLD', TEXT_SSE, TEXT_SSE]);
    send('first');
    await held();
    send('second');
    send('third');
    await waitForState(() => {
      expect(ofType('queue').at(-1)?.items.length).toBe(2);
    });
    state.receive?.({ type: 'stop' });
    state.receive?.({ type: 'send_all_queued' });
    await waitForState(() => {
      expect(texts()).toHaveLength(3);
    });
    expect(texts()).toEqual(['first', 'second', 'third']);
  });

  it('stops a direct turn and sends every message of the queue', async () => {
    await start(['HOLD', TEXT_SSE, TEXT_SSE]);
    send('first');
    await held();
    send('second');
    send('third');
    await waitForState(() => {
      expect(ofType('queue').at(-1)?.items.length).toBe(2);
    });
    state.receive?.({ type: 'send_all_queued' });
    await waitForState(() => {
      expect(texts()).toHaveLength(3);
    });
    expect(texts()).toEqual(['first', 'second', 'third']);
  });

  it('leaves the turn of a message of the queue alone', async () => {
    await start(['HOLD', 'HOLD', TEXT_SSE]);
    send('first');
    await held();
    send('second');
    send('third');
    await waitForState(() => {
      expect(ofType('queue').at(-1)?.items.length).toBe(2);
    });
    state.holdResponse?.();
    await waitForState(() => {
      expect(texts()).toHaveLength(2);
      expect(messageCalls()).toBe(2);
    });
    expect(ofType('queue').at(-1)?.items.map((item) => item.state)).toEqual(['sending', 'waiting']);
    state.receive?.({ type: 'send_all_queued' });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(texts()).toHaveLength(2);
    state.holdResponse?.();
    await waitForState(() => {
      expect(texts()).toHaveLength(3);
    });
    expect(texts()).toEqual(['first', 'second', 'third']);
  });

  it('sends the queue when send all comes right after a stop of a turn of the queue', async () => {
    await start(['HOLD', 'HOLD', TEXT_SSE, TEXT_SSE]);
    send('first');
    await held();
    send('second');
    send('third');
    await waitForState(() => {
      expect(ofType('queue').at(-1)?.items.length).toBe(2);
    });
    state.holdResponse?.();
    await waitForState(() => {
      expect(texts()).toHaveLength(2);
      expect(messageCalls()).toBe(2);
    });
    state.receive?.({ type: 'stop' });
    state.receive?.({ type: 'send_all_queued' });
    await waitForState(() => {
      expect(texts()).toHaveLength(4);
    });
    expect(texts()).toEqual(['first', 'second', 'second', 'third']);
    await waitForState(() => {
      expect(ofType('queue').at(-1)?.items.map((item) => item.state)).toEqual(['done', 'done']);
    });
  });
});
