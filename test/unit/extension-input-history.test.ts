import { describe, expect, it, vi } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { state } from '../helpers/vscodeMock';
import { boot, ofType, waitForState } from '../helpers/extensionHarness';

vi.mock('vscode', async () => (await import('../helpers/vscodeMock')).vscodeMock());

// The history of the input field lives in the storage of the workspace and
// comes back to the panel with the state.
describe('the history of the input field in the host', () => {
  it('keeps the last ten messages and sends them with the state', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mm-ext-'));
    state.config.set('root', root);
    await boot();
    for (let index = 1; index <= 11; index += 1) {
      state.receive?.({ type: 'input_history', text: 'message ' + index, mentions: [] });
    }
    // The same message again moves to the end, it is not kept twice.
    state.receive?.({ type: 'input_history', text: 'message 5', mentions: [] });
    await waitForState(() => {
      expect(state.workspaceState.get('minimax.inputHistory')).toHaveLength(10);
    });
    const stored = state.workspaceState.get('minimax.inputHistory') as Array<{ text: string }>;
    // The repeat of the fifth message took its place out of the ten: the
    // second message is the oldest one left.
    expect(stored[0]?.text).toBe('message 2');
    expect(stored.at(-1)?.text).toBe('message 5');

    // The panel reloads: the history comes with the state.
    state.receive?.({ type: 'ready' });
    await waitForState(() => {
      const init = ofType('init').at(-1);
      expect(init?.state.inputHistory).toHaveLength(10);
      expect(init?.state.inputHistory.at(-1)?.text).toBe('message 5');
    });
  });
});
