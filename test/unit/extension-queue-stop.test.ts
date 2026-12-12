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

  it('takes the message out of the queue panel when it is sent right now', async () => {
    await start(['HOLD', TEXT_SSE]);
    send('first question');
    await waitForState(() => {
      expect(turnBodies()).toHaveLength(1);
    });
    send('second question');
    await waitForState(() => {
      expect(ofType('queue').at(-1)?.items.length).toBe(1);
    });
    const queued = ofType('queue').at(-1)!.items[0]!;
    state.receive?.({ type: 'send_queued', id: queued.id });
    // The message does not wait for the end of the turn in the panel: it
    // left the queue the moment the reader sent it.
    expect(ofType('queue').at(-1)?.items).toEqual([]);
    await waitForState(() => {
      expect(ofType('user_message').length).toBe(2);
      expect(ofType('status').at(-1)?.state).toBe('idle');
    });
    // And it does not come back as sent.
    expect(ofType('queue').at(-1)?.items).toEqual([]);
    expect(turnBodies()).toHaveLength(2);
  });

  it('interrupts the agent like a new message: no stop, the request keeps the work and the note', async () => {
    await start([TOOL_SSE, 'HOLD_TEXT', TEXT_SSE]);
    await writeTurn();
    await waitForState(() => {
      expect(turnBodies()).toHaveLength(2);
      expect(ofType('text_delta').some((message) => message.text.includes('edit the parser'))).toBe(true);
    });
    send('second question');
    await waitForState(() => {
      expect(ofType('queue').at(-1)?.items.length).toBe(1);
    });
    const queued = ofType('queue').at(-1)!.items[0]!;
    state.receive?.({ type: 'send_queued', id: queued.id });
    await waitForState(() => {
      expect(ofType('user_message').length).toBe(2);
      expect(ofType('status').at(-1)?.state).toBe('idle');
    });
    // Nothing tells the reader that the turn was stopped: the agent was
    // simply interrupted.
    expect(ofType('notice').map((message) => message.message)).not.toContain('The request was stopped.');
    expect(ofType('queue').at(-1)?.items).toEqual([]);

    const messages = JSON.parse(turnBodies().at(-1)!).messages as Array<{
      role: string;
      content: Array<Record<string, unknown>>;
    }>;
    // The request, the call of the tool, its result, the piece of the
    // answer that came before the interruption, the new message.
    expect(messages.map((message) => message.role)).toEqual(['user', 'assistant', 'user', 'assistant', 'user']);
    expect(messages[0]!.content[0]).toMatchObject({ text: 'write the note' });
    expect(messages[1]!.content[0]).toMatchObject({ type: 'tool_use', name: 'write_file' });
    expect(messages[2]!.content[0]).toMatchObject({ type: 'tool_result', tool_use_id: 'toolu_1' });
    expect(messages[3]!.content[0]).toMatchObject({ type: 'text', text: 'I am going to edit the parser' });
    const request = JSON.stringify(messages[4]);
    expect(request).toContain('second question');
    // The note asks the model to compare its work with the message and to
    // tell a change from an addition from an intervention.
    expect(request).toContain('The user interrupted your work');
    expect(request).toContain('A change of the current work');
    expect(request).toContain('An addition to the current work');
    expect(request).toContain('Report what you have done');
    expect(request).toContain('waiting for their further instructions');
  });

  it('keeps the message out of the queue when the turn sent right now is stopped', async () => {
    await start(['HOLD', 'HOLD']);
    send('first question');
    await waitForState(() => {
      expect(turnBodies()).toHaveLength(1);
    });
    send('second question');
    await waitForState(() => {
      expect(ofType('queue').at(-1)?.items.length).toBe(1);
    });
    const queued = ofType('queue').at(-1)!.items[0]!;
    state.receive?.({ type: 'send_queued', id: queued.id });
    await waitForState(() => {
      expect(turnBodies()).toHaveLength(2);
    });
    // The reader stops the turn of the message itself.
    state.receive?.({ type: 'stop' });
    await waitForState(() => {
      expect(ofType('status').at(-1)?.state).toBe('idle');
    });
    // The message was sent, its turn began and was stopped: the request
    // stays in the chat, it does not wait in the queue to be sent again.
    expect(ofType('queue').at(-1)?.items).toEqual([]);
    expect(ofType('user_message').length).toBe(2);
    expect(turnBodies()).toHaveLength(2);
  });

  it('does not bring back to the queue the message whose turn the next one interrupted', async () => {
    await start(['HOLD', 'HOLD', TEXT_SSE]);
    send('first question');
    await waitForState(() => {
      expect(turnBodies()).toHaveLength(1);
    });
    send('second question');
    await waitForState(() => {
      expect(ofType('queue').at(-1)?.items.length).toBe(1);
    });
    const second = ofType('queue').at(-1)!.items[0]!;
    state.receive?.({ type: 'send_queued', id: second.id });
    await waitForState(() => {
      expect(turnBodies()).toHaveLength(2);
    });
    // The third message goes right now as well and interrupts the second.
    send('third question');
    await waitForState(() => {
      expect(ofType('queue').at(-1)?.items.length).toBe(1);
    });
    const third = ofType('queue').at(-1)!.items[0]!;
    state.receive?.({ type: 'send_queued', id: third.id });
    await waitForState(() => {
      expect(ofType('user_message').length).toBe(3);
      expect(ofType('status').at(-1)?.state).toBe('idle');
    });
    // The second message was sent, its turn was interrupted: it stays in
    // the chat and does not wait in the queue to be sent a second time.
    expect(ofType('queue').at(-1)?.items).toEqual([]);
    expect(turnBodies()).toHaveLength(3);
    expect(turnBodies()[2]).toContain('third question');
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
