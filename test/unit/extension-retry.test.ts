import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { state } from '../helpers/vscodeMock';
import { waitForState, stubFetch, boot, ofType, TEXT_SSE } from '../helpers/extensionHarness';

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

// The statuses of the attempt that the panel received: a status is the
// number of the attempt, no status means that the panel shows nothing.
function statuses(): Array<{ attempt: number } | undefined> {
  return ofType('retry_status').map((message) => message.status);
}

describe('the status of a lost connection', () => {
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

  it('drops the status when the connection is back, the answer goes on', async () => {
    await start(['LOST', 'HOLD_TEXT']);
    send('hi');
    await waitForState(() => {
      expect(statuses().some((status) => status !== undefined)).toBe(true);
    });
    // The repeated request answers and its answer is still streaming: the
    // status is gone already, it must not wait for the end of the turn.
    await waitForState(() => {
      expect(statuses().at(-1)).toBeUndefined();
    });
    expect(ofType('status').at(-1)?.state).not.toBe('idle');
    state.receive?.({ type: 'stop' });
    await waitForState(() => {
      expect(ofType('status').at(-1)?.state).toBe('idle');
    });
  });

  it('drops the status when the reader stops the turn while it waits for the connection', async () => {
    await start(['LOST', TEXT_SSE]);
    send('hi');
    await waitForState(() => {
      expect(statuses().some((status) => status !== undefined)).toBe(true);
    });
    state.receive?.({ type: 'stop' });
    // The status is gone at once: the stop takes the turn down, nothing
    // waits for the end of the turn.
    expect(statuses().at(-1)).toBeUndefined();
    await waitForState(() => {
      expect(ofType('status').at(-1)?.state).toBe('idle');
    });
  });
});
