// The history of the input field: the last messages the reader sent, the
// arrows Up and Down walk through them like in a terminal. The host keeps
// the list between the sessions, the field keeps the place of the walk.

export interface InputEntry {
  // The text of the message, a reference to a file stays in it as "@path".
  text: string;
  mentions: string[];
}

export const HISTORY_LIMIT = 10;

export function sameEntry(left: InputEntry, right: InputEntry): boolean {
  return left.text === right.text && left.mentions.join('\n') === right.mentions.join('\n');
}

// The message joins the history as the newest one. An empty message is not
// remembered, a message that is already there moves to the end, the list
// keeps the last ten.
export function pushEntry(history: InputEntry[], entry: InputEntry): InputEntry[] {
  const text = entry.text.trim();
  if (text.length === 0) {
    return history;
  }
  const fresh = { text, mentions: entry.mentions };
  return [...history.filter((item) => !sameEntry(item, fresh)), fresh].slice(-HISTORY_LIMIT);
}

// What the storage holds is not trusted: only the entries of the right
// shape stay.
export function validEntries(raw: unknown): InputEntry[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const entries = raw as Array<{ text?: unknown; mentions?: unknown } | null>;
  return entries
    .filter(
      (item): item is InputEntry =>
        typeof item?.text === 'string' &&
        item.text.trim().length > 0 &&
        Array.isArray(item.mentions) &&
        item.mentions.every((path) => typeof path === 'string')
    )
    .slice(-HISTORY_LIMIT);
}

// The place of the walk: how many messages back from the newest one. Zero
// is the draft in the field.
export interface Recall {
  steps: number;
  // The draft that was in the field when the walk began.
  draft?: InputEntry;
}

// A step up goes to the older message, the first step keeps the draft, so
// the way down brings it back. The oldest message ends the walk.
export function recallUp(history: InputEntry[], recall: Recall, draft: InputEntry): Recall {
  if (history.length === 0) {
    return recall;
  }
  return {
    steps: Math.min(history.length, recall.steps + 1),
    draft: recall.steps === 0 ? draft : recall.draft
  };
}

// A step down goes to the newer message, the last step returns the draft.
export function recallDown(recall: Recall): Recall {
  return { steps: Math.max(0, recall.steps - 1), draft: recall.draft };
}

// The words of the field while it walks the history: which message is in
// the field, the newest is the first, and how many messages there are.
// Nothing while the field holds the draft or the history is empty.
export function historyPlace(
  history: InputEntry[],
  recall: Recall
): { place: number; total: number } | undefined {
  if (recall.steps === 0 || history.length === 0) {
    return undefined;
  }
  return { place: recall.steps, total: history.length };
}

// The message at the place of the walk.
export function entryAt(history: InputEntry[], recall: Recall): InputEntry | undefined {
  if (recall.steps === 0) {
    return recall.draft;
  }
  return history[history.length - recall.steps];
}

// The arrows walk the history only from an empty field, and along the walk
// that has begun: the message the walk brought is in the field. A text the
// reader typed stays where it is and the arrows move the caret in it, so
// an arrow cannot lose a message.
export function walksHistory(key: string, text: string, walking: boolean): boolean {
  return (key === 'ArrowUp' || key === 'ArrowDown') && (walking || text.length === 0);
}
