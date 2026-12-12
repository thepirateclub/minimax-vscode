import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import type { EffortLevel } from '../../../api/types';
import type { AgentMode, ModelInfo } from '../../../config/models';
import type {
  UiQueuedMessage,
  UiRetryStatus,
  UiSelection,
  UiSuggestion,
  VoiceState,
  QueuedMessage,
} from '../../protocol';
import { entryAt, historyPlace, recallDown, recallUp, walksHistory, type InputEntry, type Recall } from '../../inputHistory';
import { ComposerInput } from './ComposerInput';
import { usePastedImages } from './pastedImages';
import { matchSkills, skillSuggestion, slashPrefix, typedSkill, type UiSkill } from '../../skillMentions';
import {
  insertLineBreak,
  insertMention,
  insertSkillChip,
  removeSlashTrigger,
  readContent,
  removeTrigger,
  triggerPrefix,
  visibleBeforeCaret,
  type EditorContent,
} from './composerField';
import {
  fillField,
  useDictationRequest,
  useInsertRequest,
  useRestoreRequest,
  type DictationRequest,
  type InsertRequest,
  type RestoreRequest
} from './composerRequests';

export type { DictationRequest, InsertRequest, RestoreRequest };

export function Composer({
  busy,
  selections,
  focusToken,
  suggestions,
  insert,
  restore,
  onInsertHandled,
  resetToken,
  models,
  model,
  effort,
  mode,
  thinking,
  onModel,
  onEffort,
  onMode,
  onThinking,
  onSend,
  onStop,
  onPickFiles,
  onRemoveSelection,
  onSuggest,
  onContentChange,
  voice = 'idle',
  dictation,
  onVoiceStart,
  onVoiceStop,
  goalMode = false,
  onGoalMode,
  retryStatus,
  queue = [],
  onSendQueued,
  onSendAllQueued,
  onRemoveQueued,
  skills = [],
  onPasteImage,
  history = [],
  onRemember
}: {
  busy: boolean;
  selections: UiSelection[];
  focusToken: number;
  suggestions: UiSuggestion[];
  insert: InsertRequest | undefined;
  restore: RestoreRequest | undefined;
  onInsertHandled: () => void;
  resetToken: number;
  models: ModelInfo[];
  model: string;
  effort: EffortLevel;
  mode: AgentMode;
  thinking: boolean;
  onModel: (model: string) => void;
  onEffort: (effort: EffortLevel) => void;
  onMode: (mode: AgentMode) => void;
  onThinking: (thinking: boolean) => void;
  onSend: (text: string, mentions: string[], selections: UiSelection[]) => void;
  onStop: () => void;
  onPickFiles: () => void;
  onRemoveSelection: (id: string) => void;
  onSuggest: (prefix: string | undefined) => void;
  onContentChange?: (content: EditorContent) => void;
  voice?: VoiceState;
  dictation?: DictationRequest;
  onVoiceStart?: () => void;
  onVoiceStop?: () => void;
  // The field takes the goal of the session instead of a request.
  goalMode?: boolean;
  onGoalMode?: (on: boolean) => void;
  // The connection to MiniMax is lost, the request is repeated.
  retryStatus?: UiRetryStatus;
  // The queue of the messages of the chat.
  queue?: UiQueuedMessage[];
  onSendQueued?: (id: string) => void;
  onSendAllQueued?: () => void;
  onRemoveQueued?: (id: string) => void;
  // The skills the host found, the slash of the field suggests them.
  skills?: UiSkill[];
  // A pasted image goes to the host, it saves the file and answers with the path.
  onPasteImage?: (name: string, dataUrl: string) => void;
  // The last messages of the reader, the oldest first.
  history?: InputEntry[];
  // A sent message joins the history of the field.
  onRemember?: (entry: InputEntry) => void;
}) {
  const [active, setActive] = useState(0);
  const pasted = usePastedImages(onPasteImage);
  // The skills after a slash take the place of the files in the list.
  const [skillItems, setSkillItems] = useState<UiSuggestion[]>([]);
  const shown = skillItems.length > 0 ? skillItems : suggestions;
  const [empty, setEmpty] = useState(true);
  const editorRef = useRef<HTMLDivElement>(null);
  const lastReset = useRef(resetToken);
  // The place of the walk through the history of the field.
  const recall = useRef<Recall>({ steps: 0 });
  // The words for the corner of the field: "History 2 of 10".
  const [place, setPlace] = useState<{ place: number; total: number } | undefined>(undefined);

  // The walk ends on an edit, on a click and on any other key: the text
  // that the arrows brought stays in the field.
  const leaveWalk = (): void => {
    recall.current = { steps: 0 };
    setPlace(undefined);
  };

  useEffect(() => {
    editorRef.current?.focus();
  }, [focusToken]);

  useEffect(() => {
    setActive(0);
  }, [suggestions]);

  useEffect(() => {
    if (resetToken === lastReset.current) {
      return;
    }
    lastReset.current = resetToken;
    leaveWalk();
    const root = editorRef.current;
    if (root) {
      root.textContent = '';
      setEmpty(true);
      // The message went out: its files go with it, the pictures above
      // the field go away too.
      pasted.track([]);
      onContentChange?.({ text: '', mentions: [] });
    }
  }, [resetToken]);

  // What the host puts into the field: the picked paths, the request that
  // came back and the speech.
  useInsertRequest(editorRef, insert, onInsertHandled, () => {
    leaveWalk();
    report();
  });
  useRestoreRequest(editorRef, restore, () => {
    leaveWalk();
    report();
  });
  useDictationRequest(editorRef, dictation, () => {
    leaveWalk();
    report();
  });

  const report = (makeChip = true): void => {
    const root = editorRef.current;
    if (!root) {
      return;
    }
    const content = readContent(root);
    setEmpty(content.text.trim().length === 0);
    onContentChange?.({ text: content.text, mentions: content.mentions });
    pasted.track(content.mentions);
    const before = visibleBeforeCaret(root);
    // A name of a skill typed in full and closed with a space is a chip.
    // One chip per report: the second pass only reads the field again.
    const typed = makeChip ? typedSkill(before, skills) : undefined;
    if (typed) {
      removeSlashTrigger();
      insertSkillChip(root, typed);
      setSkillItems([]);
      report(false);
      return;
    }
    const slash = slashPrefix(before);
    const matched = slash === undefined ? [] : matchSkills(skills, slash).map(skillSuggestion);
    setSkillItems(matched);
    if (matched.length > 0) {
      setActive(0);
      onSuggest(undefined);
      return;
    }
    onSuggest(triggerPrefix(before));
  };

  // The arrows walk through the last messages of the reader like in a
  // terminal: Up goes to the older one, Down comes back to the newer one
  // and to the draft at the end. The walk starts from an empty field and
  // goes on with both arrows while the field holds what it brought; a text
  // of the reader stays in the field and the arrows move the caret in it
  // (walksHistory).
  const walk = (key: string): boolean => {
    const root = editorRef.current;
    if (!root || history.length === 0) {
      return false;
    }
    const content = readContent(root);
    if (!walksHistory(key, content.text, recall.current.steps > 0)) {
      return false;
    }
    const next =
      key === 'ArrowUp' ? recallUp(history, recall.current, content) : recallDown(recall.current);
    if (next.steps !== recall.current.steps) {
      recall.current = next;
      setPlace(historyPlace(history, next));
      const entry = entryAt(history, next);
      if (entry) {
        fillField(root, entry.text, entry.mentions);
        report();
      }
    }
    return true;
  };

  const pick = (item: UiSuggestion): void => {
    const root = editorRef.current;
    if (!root) {
      return;
    }
    if (item.source === 'skill') {
      removeSlashTrigger();
      insertSkillChip(root, item.path);
      setSkillItems([]);
    } else {
      removeTrigger();
      insertMention(root, item.path);
    }
    onSuggest(undefined);
    setActive(0);
    report();
  };

  const submit = (): void => {
    const root = editorRef.current;
    if (!root) {
      return;
    }
    const content = readContent(root);
    if (content.text.trim().length === 0) {
      return;
    }
    // A running turn does not hold the requests: the message waits in the
    // queue of the chat, a command of the panel goes through right away.
    onSend(content.text.trim(), content.mentions, selections);
    onRemember?.({ text: content.text.trim(), mentions: content.mentions });
    leaveWalk();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    // Ctrl+Enter (Cmd+Enter on macOS) sends the message at once, whatever
    // the list of the suggestions says.
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      submit();
      return;
    }
    // Escape leaves the field of the goal, the draft stays.
    if (goalMode && shown.length === 0 && event.key === 'Escape') {
      event.preventDefault();
      onGoalMode?.(false);
      return;
    }
    if (shown.length > 0) {
      leaveWalk();
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setActive((value) => (value + 1) % shown.length);
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        setActive((value) => (value - 1 + shown.length) % shown.length);
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        onSuggest(undefined);
        setSkillItems([]);
        return;
      }
      // Tab takes the suggestion like Enter, as in the editor.
      if ((event.key === 'Enter' && !event.shiftKey) || event.key === 'Tab') {
        event.preventDefault();
        const item = shown[active];
        if (item) {
          pick(item);
        }
        return;
      }
    }
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      if (walk(event.key)) {
        event.preventDefault();
      }
      return;
    }
    leaveWalk();
    if (event.key === 'Enter' && event.shiftKey) {
      event.preventDefault();
      insertLineBreak();
      report();
      return;
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      submit();
    }
  };

  const handleMouseDown = (event: MouseEvent<HTMLDivElement>): void => {
    leaveWalk();
    const target = event.target as HTMLElement;
    if (!target.classList.contains('mention-remove')) {
      return;
    }
    event.preventDefault();
    const chip = target.closest('.mention');
    if (chip) {
      chip.remove();
      report();
    }
  };

  return (
    <ComposerInput
      suggestions={shown}
      active={active}
      onPick={pick}
      selections={selections}
      onRemoveSelection={onRemoveSelection}
      editorRef={editorRef}
      empty={empty}
      goalMode={goalMode}
      onInput={() => {
        leaveWalk();
        report();
      }}
      onPaste={pasted.onPaste(() => report())}
      images={pasted.images}
      historyPlace={place}
      onKeyDown={handleKeyDown}
      onMouseDown={handleMouseDown}
      onPickFiles={onPickFiles}
      model={model}
      models={models}
      mode={mode}
      effort={effort}
      thinking={thinking}
      voice={voice}
      busy={busy}
      queue={queue as unknown as QueuedMessage[]}
      retryStatus={retryStatus}
      onSendQueued={onSendQueued}
      onSendAllQueued={onSendAllQueued}
      onRemoveQueued={onRemoveQueued}
      onModel={onModel}
      onEffort={onEffort}
      onMode={onMode}
      onThinking={onThinking}
      onGoalMode={onGoalMode ?? (() => undefined)}
      onVoiceStart={onVoiceStart}
      onVoiceStop={onVoiceStop}
      onStop={onStop}
      onSubmit={submit}
    />
  );
}
