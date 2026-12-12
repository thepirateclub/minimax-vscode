import { describe, expect, it } from 'vitest';
import {
  entryAt,
  HISTORY_LIMIT,
  historyPlace,
  pushEntry,
  recallDown,
  recallUp,
  validEntries,
  walksHistory,
  type InputEntry
} from '../../src/ui/inputHistory';

const entry = (text: string, mentions: string[] = []): InputEntry => ({ text, mentions });

describe('the history of the input field', () => {
  it('keeps the last ten messages, the newest is last', () => {
    let history: InputEntry[] = [];
    for (let index = 1; index <= 12; index += 1) {
      history = pushEntry(history, entry('message ' + index));
    }
    expect(history).toHaveLength(HISTORY_LIMIT);
    expect(history[0]?.text).toBe('message 3');
    expect(history.at(-1)?.text).toBe('message 12');
  });

  it('names the place of the walk, the newest message is the first', () => {
    const history = [entry('oldest'), entry('middle'), entry('newest')];
    expect(historyPlace(history, { steps: 1 })).toEqual({ place: 1, total: 3 });
    expect(historyPlace(history, { steps: 2 })).toEqual({ place: 2, total: 3 });
    expect(historyPlace(history, { steps: 3 })).toEqual({ place: 3, total: 3 });
  });

  it('names no place for the draft and for an empty history', () => {
    expect(historyPlace([entry('one')], { steps: 0 })).toBeUndefined();
    expect(historyPlace([], { steps: 1 })).toBeUndefined();
  });

  it('does not remember an empty message', () => {
    expect(pushEntry([], entry('   '))).toEqual([]);
  });

  it('moves a message that is already there to the end', () => {
    let history = pushEntry(pushEntry(pushEntry([], entry('one')), entry('two')), entry('three'));
    history = pushEntry(history, entry('one'));
    expect(history.map((item) => item.text)).toEqual(['two', 'three', 'one']);
  });

  it('tells a message by its text and by its files', () => {
    const history = pushEntry([], entry('read @a.ts', ['src/a.ts']));
    expect(pushEntry(history, entry('read @b.ts', ['src/b.ts']))).toHaveLength(2);
    expect(pushEntry(history, entry('read @a.ts', ['src/a.ts']))).toHaveLength(1);
  });

  it('walks up to the older message and down to the draft', () => {
    const history = [entry('one'), entry('two')];
    const draft = entry('half typed');
    const first = recallUp(history, { steps: 0 }, draft);
    expect(first).toEqual({ steps: 1, draft });
    expect(entryAt(history, first)?.text).toBe('two');
    const second = recallUp(history, first, draft);
    expect(entryAt(history, second)?.text).toBe('one');
    // The oldest message ends the walk.
    expect(recallUp(history, second, draft).steps).toBe(2);
    // The way down brings the newer messages and the draft at the end.
    expect(entryAt(history, recallDown(second))?.text).toBe('two');
    const last = recallDown(recallDown(second));
    expect(last.steps).toBe(0);
    expect(entryAt(history, last)?.text).toBe('half typed');
  });

  it('leaves the walk alone when the history is empty', () => {
    expect(recallUp([], { steps: 0 }, entry('draft'))).toEqual({ steps: 0 });
    expect(entryAt([], { steps: 0 })).toBeUndefined();
  });

  it('walks with the arrows only from an empty field and along the walk', () => {
    expect(walksHistory('ArrowUp', '', false)).toBe(true);
    expect(walksHistory('ArrowDown', '', false)).toBe(true);
    // A text of the reader stays in the field, the arrows move the caret in
    // it: an arrow must not lose what was typed.
    expect(walksHistory('ArrowUp', 'one line', false)).toBe(false);
    expect(walksHistory('ArrowDown', 'one line', false)).toBe(false);
    expect(walksHistory('ArrowUp', 'two\nlines', false)).toBe(false);
    // The walk that has begun goes on with both arrows: the field holds
    // the message it brought.
    expect(walksHistory('ArrowUp', 'two\nlines', true)).toBe(true);
    expect(walksHistory('ArrowDown', 'two\nlines', true)).toBe(true);
    expect(walksHistory('Enter', '', true)).toBe(false);
  });

  it('takes only entries of the right shape from the storage', () => {
    expect(validEntries('nonsense')).toEqual([]);
    expect(
      validEntries([
        null,
        { text: 1 },
        { text: '  ' },
        { text: 'no mentions', mentions: 'src/a.ts' },
        { text: 'ok', mentions: ['src/a.ts'] }
      ])
    ).toEqual([{ text: 'ok', mentions: ['src/a.ts'] }]);
  });
});
