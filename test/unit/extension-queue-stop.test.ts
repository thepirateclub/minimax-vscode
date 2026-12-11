import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { state } from '../helpers/vscodeMock';
import { waitForState, TEXT_SSE, TOOL_SSE, PROBE_MARK, stubFetch, boot, ofType } from '../helpers/extensionHarness';

vi.mock('vscode', async () => (await import('../helpers/vscodeMock')).vscodeMock());

// A check of the project that lasts long enough for the test to act while
// it runs, and that fails: a failure starts the round of fixes.
const LONG_CHECK = 'node -e "setTimeout(() => process.exit(1), 30000)"';

function send(text: string): void {
  state.receive?.({ type: 'send', text, mentions: [], selections: [] });
}

// The requests that went to the model: the probe of the address carries its
// own mark and is not a turn.
function turnBodies(): string[] {
  return state.bodies.filter((body) => !body.includes(PROBE_MARK));
}

async function start(responses: string[], settings: Record<string, unknown> = {}): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'mm-ext-'));
  state.config.set('root', root);
  state.secrets.set('minimax.apiKey', 'test-key');
  for (const [key, value] of Object.entries(settings)) {
    state.config.set(key, value);
  }
  state.responses.push(...responses);
  await boot();
}

// A turn that writes a file and answers. The changed file makes the check
// of the project run after the turn.
async function writeTurn(): Promise<void> {
  send('write the note');
  await waitForState(() => {
    expect(ofType('approval_request').length).toBe(1);
  });
  state.receive?.({ type: 'approve', id: ofType('approval_request')[0]!.approval.id, allowForSession: false });
}

function checkStarted(): boolean {
  return ofType('tool_start').some((message) => message.name === 'run_terminal');
}

describe('extension activation', () => {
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
    state.failSecrets = false;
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

  it('keeps the chat alive when the agent cannot be built', async () => {
    await start([TEXT_SSE]);
    // Reading the key fails while the agent is being built: the failure
    // used to leave the chat busy, and every later request waited for ever.
    state.failSecrets = true;
    send('first question');
    await waitForState(() => {
      expect(ofType('error').at(-1)?.message).toBe('the storage of the secrets is locked');
      expect(ofType('status').at(-1)?.state).toBe('error');
    });
    expect(turnBodies()).toHaveLength(0);
    expect(ofType('restore_input').at(-1)?.text).toBe('first question');

    // The chat is not busy anymore: the next request goes out at once. The
    // first one never reached the chat, so it has the only user message.
    state.failSecrets = false;
    send('second question');
    await waitForState(() => {
      expect(ofType('user_message').length).toBe(1);
      expect(ofType('status').at(-1)?.state).toBe('idle');
    });
    expect(turnBodies()).toHaveLength(1);
  });

  it('stops the turn that has not reached the model yet', async () => {
    await start([TEXT_SSE]);
    // Stop comes while the agent is still being built, before the first
    // request of the turn. The turn must not go out after it.
    send('first question');
    state.receive?.({ type: 'stop' });
    await waitForState(() => {
      expect(ofType('status').at(-1)?.state).toBe('idle');
    });
    expect(ofType('notice').at(-1)?.message).toBe('The request was stopped.');
    expect(turnBodies()).toHaveLength(0);
  });

  it('sends the message of the queue without waiting for the check of the project', async () => {
    await start([TOOL_SSE, TEXT_SSE, TEXT_SSE], { verifyCommand: LONG_CHECK });
    await writeTurn();
    await waitForState(() => {
      expect(checkStarted()).toBe(true);
    });
    send('second question');
    await waitForState(() => {
      expect(ofType('queue').at(-1)?.items.length).toBe(1);
    });
    const queued = ofType('queue').at(-1)!.items[0]!;
    // The check would run for 30 seconds and would start a round of fixes.
    state.receive?.({ type: 'send_queued', id: queued.id });
    await waitForState(() => {
      expect(ofType('user_message').length).toBe(2);
      expect(ofType('status').at(-1)?.state).toBe('idle');
    });
    // The turn, its answer and the message of the queue, nothing more.
    expect(turnBodies()).toHaveLength(3);
  });

  it('does not start the round of fixes after a stop during the check', async () => {
    await start([TOOL_SSE, TEXT_SSE, TEXT_SSE], { verifyCommand: LONG_CHECK });
    await writeTurn();
    await waitForState(() => {
      expect(checkStarted()).toBe(true);
    });
    state.receive?.({ type: 'stop' });
    await waitForState(() => {
      expect(ofType('status').at(-1)?.state).toBe('idle');
    });
    // The turn and its answer. The check failed and would ask for a fix.
    expect(turnBodies()).toHaveLength(2);
    expect(ofType('user_message')).toHaveLength(1);
  });

  it('keeps the queue on hold after a stop of the direct turn', async () => {
    await start(['HOLD', TEXT_SSE]);
    send('first question');
    await waitForState(() => {
      expect(ofType('user_message').length).toBe(1);
    });
    send('second question');
    await waitForState(() => {
      expect(ofType('queue').at(-1)?.items.length).toBe(1);
    });
    state.receive?.({ type: 'stop' });
    await waitForState(() => {
      expect(ofType('status').at(-1)?.state).toBe('idle');
    });
    // The stop was meant for the turn that was running, the queued message
    // waits for the reader.
    expect(ofType('user_message')).toHaveLength(1);
    expect(ofType('queue').at(-1)?.items[0]!.state).toBe('waiting');

    state.receive?.({ type: 'send_all_queued' });
    await waitForState(() => {
      expect(ofType('user_message').length).toBe(2);
    });
  });
});
