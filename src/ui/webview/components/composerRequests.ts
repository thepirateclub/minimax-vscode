import { useEffect, type RefObject } from 'react';
import { dictationPiece } from '../dictation';
import { splitRestore } from '../restoreInput';
import { createMentionChip, insertMention, placeCaretAtEnd, readContent } from './composerField';

// What the host puts into the field of the composer: the paths the reader
// picked, a request that came back and the text of the speech. A request
// with the same token twice is the same request, the effect runs once.

export interface InsertRequest {
  paths: string[];
  token: number;
}

// The text the microphone has heard, it goes after the draft of the field.
export interface DictationRequest {
  text: string;
  // A live text is replaced by the next one, a final text stays in the field.
  final: boolean;
  token: number;
}

// The request that the rollback of the chat puts back into the input.
export interface RestoreRequest {
  text: string;
  mentions: string[];
  token: number;
}

// The text of a request with its chips goes into the field after what is
// already there.
export function appendRestore(root: HTMLElement, text: string, mentions: string[]): void {
  for (const segment of splitRestore(text, mentions)) {
    if (segment.kind === 'mention') {
      root.appendChild(createMentionChip(segment.value));
      root.appendChild(document.createTextNode(' '));
      continue;
    }
    root.appendChild(document.createTextNode(segment.value));
  }
}

// The message recalled from the history takes the place of the field.
export function fillField(root: HTMLElement, text: string, mentions: string[]): void {
  root.replaceChildren();
  appendRestore(root, text, mentions);
  placeCaretAtEnd(root);
}

// The paths the reader picked in the tree of the files go into the field.
export function useInsertRequest(
  editorRef: RefObject<HTMLDivElement | null>,
  insert: InsertRequest | undefined,
  onHandled: () => void,
  report: () => void
): void {
  useEffect(() => {
    if (!insert) {
      return;
    }
    const root = editorRef.current;
    if (!root) {
      return;
    }
    for (const path of insert.paths) {
      insertMention(root, path);
    }
    onHandled();
    root.focus();
    report();
  }, [insert?.token]);
}

// The rollback of the chat puts the request back into the input field.
// A draft that is already there stays, the request comes after it.
export function useRestoreRequest(
  editorRef: RefObject<HTMLDivElement | null>,
  restore: RestoreRequest | undefined,
  report: () => void
): void {
  useEffect(() => {
    if (!restore) {
      return;
    }
    const root = editorRef.current;
    if (!root) {
      return;
    }
    appendRestore(root, restore.text, restore.mentions);
    root.focus();
    placeCaretAtEnd(root);
    report();
  }, [restore?.token]);
}

// The speech lives in one span after the draft: a live update replaces it,
// the final text turns it into plain text. The span cannot be edited, the
// typing of the reader goes around it.
export function useDictationRequest(
  editorRef: RefObject<HTMLDivElement | null>,
  dictation: DictationRequest | undefined,
  report: () => void
): void {
  useEffect(() => {
    if (!dictation) {
      return;
    }
    const root = editorRef.current;
    if (!root) {
      return;
    }
    let live = root.querySelector<HTMLElement>('.dictation-live');
    if (!live) {
      live = document.createElement('span');
      live.className = 'dictation-live';
      live.contentEditable = 'false';
      // The space before the speech is chosen once, against the draft.
      live.dataset['spacer'] = dictationPiece(readContent(root).text, 'x').startsWith(' ')
        ? ' '
        : '';
      root.appendChild(live);
    }
    const spoken = dictation.text.trim();
    const shown = spoken.length > 0 ? (live.dataset['spacer'] ?? '') + spoken : '';
    if (!dictation.final) {
      live.textContent = shown;
      report();
      return;
    }
    if (shown.length > 0) {
      live.replaceWith(document.createTextNode(shown));
    } else {
      live.remove();
    }
    root.focus();
    placeCaretAtEnd(root);
    report();
  }, [dictation?.token]);
}
