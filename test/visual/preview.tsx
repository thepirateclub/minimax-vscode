// A stand of the panel for the eye: the real webview with a fake host. It
// posts one chat that holds every kind of message, so a change of the styles
// is checked on the whole panel at once. Build and serve: npm run preview.
import { nextSuggestionId } from '../../src/ui/webview/suggestRequest';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from '../../src/ui/webview/App';
import { styles } from '../../src/ui/webview/styles';
import { MODELS } from '../../src/config/models';
// The version comes from the manifest, the stand shows the same badge as the
// panel and never falls behind the build.
import manifest from '../../package.json';
import type { ExtToWeb, UiState } from '../../src/ui/protocol';
import { SETTINGS } from '../helpers/settingsFixture';
import {
  MESSAGES,
  PREVIEW_MESSAGES,
  RETRY_MESSAGES,
  RETRY_PAGE,
  RETRY_TAIL,
  SECTIONS,
  SECTIONS_STEPS,
  USAGE,
  sessions
} from './fixture';
import dark from './themes/dark.json';
import light from './themes/light.json';

// The colors of the themes of VS Code, taken from a live webview of the editor
// (Dark Modern and Light Modern of VS Code 1.145). Guessed colors hid that the
// modern themes draw a secondary button with a clear fill.
const THEMES: Record<string, Record<string, string>> = { dark, light };

const params = new URLSearchParams(location.search);
const themeKind = params.get('theme') === 'light' ? 'light' : 'dark';
const busy = params.get('busy') === '1';

const root = document.documentElement;
for (const [name, value] of Object.entries(THEMES[themeKind]!)) {
  root.style.setProperty('--vscode-' + name, value);
}
document.body.classList.add('mm-theme-' + themeKind);

// The default styles VS Code puts into every webview, in the same layer, so
// the stand shows what the host does to the panel.
const hostDefaults = document.createElement('style');
hostDefaults.textContent =
  '@layer vscode-default { html { scrollbar-color: var(--vscode-scrollbarSlider-background) var(--vscode-editor-background); } }';
document.head.appendChild(hostDefaults);

const styleElement = document.createElement('style');
styleElement.textContent = styles;
document.head.appendChild(styleElement);

const STATE: UiState = {
  sessions: sessions(Date.now()),
  activeSessionId: 's1',
  // The project of the stand: the list of the chats belongs to it.
  workspaceRoot: 'C:/projects/minimax-vscode',
  workspaceLabel: 'minimax-vscode',
  // The queue of the chat, the stand shows it above the field.
  queue: params.get('queue') === '1'
    ? [
        { id: 'q1', text: 'Read the parser and tell me what it does', state: 'done' as const },
        { id: 'q2', text: 'Then add the tests for it', state: 'waiting' as const }
      ]
    : [],
  olderMessages: params.get('retry') === '1' ? RETRY_MESSAGES.length - RETRY_PAGE : 0,
  // The last messages of the input field, the arrows of the field walk
  // through them.
  inputHistory: [
    { text: 'Read the parser and tell me what it does', mentions: [] },
    { text: 'Then add the tests for it', mentions: [] }
  ],
  // ?sections=1 shows the chat with the folding sections: the heads of the
  // sections have to stand on one grid. ?steps=1 shows the steps of the work:
  // the group of the actions ends at the thought of the model.
  messages:
    params.get('empty') === '1'
      ? []
      : params.get('retry') === '1'
        ? RETRY_TAIL
        : params.get('preview') === '1'
          ? PREVIEW_MESSAGES
          : params.get('sections') === '1'
          ? SECTIONS
          : params.get('steps') === '1'
            ? SECTIONS_STEPS
            : MESSAGES,
  model: MODELS[0]!.id,
  models: MODELS,
  effort: 'max',
  mode: 'code',
  thinking: false,
  // The chat of the steps of the work holds a running action, the panel
  // works and the status over the field stands.
  state: busy || params.get('steps') === '1' ? 'streaming' : 'idle',
  tokens: 184_320,
  usage: USAGE,
  // The limits of the M Plan: plenty left in the window, the week asks for care.
  quota: { fiveHour: 64, weekly: 22, resetsAt: Date.now() + 2 * 3_600_000 + 14 * 60_000 },
  hasApiKey: params.get('nokey') !== '1',
  theme: themeKind,
  fontSize: 13,
  collapseTools: params.get('collapse') === '1',
  collapseCode: params.get('collapse') === '1',
  showToolSteps: params.get('steps') !== '0',
  // The files of the last action, the panel shows them under the feed.
  summary:
    params.get('summary') === '1'
      ? [
          { path: 'src/ui/webview/components/SummaryBar.tsx', status: 'added' as const },
          { path: 'src/ui/webview/styles.css', status: 'modified' as const },
          { path: 'src/old/file.ts', status: 'deleted' as const }
        ]
      : [],
  version: manifest.version,
  // The widgets over the feed: ?goal=1 shows the goal and the tasks.
  todos:
    params.get('goal') === '1'
      ? [
          { content: 'Read format.ts', status: 'completed', priority: 'high' },
          { content: 'Add the B suffix to formatCount and keep the status bar on the same helper', status: 'in_progress', priority: 'high' },
          { content: 'Run the tests', status: 'pending', priority: 'low' }
        ]
      : [],
  goal:
    params.get('goal') === '1'
      ? {
          objective: 'Round the token counts with K, M and B everywhere in the panel',
          tokenBudget: 500_000,
          requestLimit: 40,
          status: 'active',
          used: { tokens: 184_320, requests: 12, seconds: 754 }
        }
      : undefined
};

function post(message: ExtToWeb): void {
  window.postMessage(message, '*');
}

const vscode = {
  postMessage(message: { type: string }): void {
    if (message.type === 'ready') {
      post({ type: 'init', state: STATE });
      // The microphone in a given state: ?voice=recording or ?voice=transcribing.
      const voice = params.get('voice');
      if (voice === 'recording' || voice === 'transcribing') {
        post({ type: 'voice_state', state: voice });
      }
      // The composer with its chips and the popup of the file suggestions.
      if (params.get('composer') === '1') {
        post({ type: 'selection', selection: { id: 'sel1', path: 'src/ui/format.ts', label: 'format.ts', detail: '3-9' } });
        post({ type: 'mention', path: 'src/ui/webview/components/Header.tsx' });
        post({
          type: 'suggestions',
          // The stand answers without a request: it takes the id the panel
          // waits for.
          requestId: nextSuggestionId(),
          items: [
            { id: 'a', path: 'src/ui/format.ts', label: 'format.ts', source: 'open' },
            { id: 'b', path: 'src/ui/statusBar.ts', label: 'statusBar.ts', source: 'workspace' },
            { id: 'c', path: 'src/ui/webview/components/Header.tsx', label: 'Header.tsx', source: 'workspace' }
          ]
        });
      }
    }
    // The host saves a pasted image and answers with its path, the stand
    // answers the same without the file.
    if (message.type === 'paste_image') {
      const name = (message as { type: string; name: string }).name;
      post({ type: 'files', requestId: 'paste', files: [{ path: '.minimax/agent/attachments/' + name, label: name }] });
    }
    // The host drops the tasks, the stand does the same.
    if (message.type === 'clear_todos') {
      post({ type: 'todos', todos: [] });
    }
    // The host runs the request again: the messages of the failed turn go
    // away, the request comes back and the answer of the model follows.
    if (message.type === 'retry') {
      const id = (message as { type: 'retry'; id: string }).id;
      const index = RETRY_MESSAGES.findIndex((item) => item.id === id);
      if (index === -1) {
        // The chat of the stand does not hold this request.
        return;
      }
      const text = RETRY_MESSAGES[index]?.text ?? '';
      // The host cuts the history before the request and sends the tail of
      // it: the panel holds the same number of messages as before, the
      // history under the reader is another one.
      const cut = RETRY_MESSAGES.slice(0, index);
      post({
        type: 'session_loaded',
        messages: cut.slice(-RETRY_PAGE),
        olderMessages: Math.max(0, cut.length - RETRY_PAGE)
      });
      post({ type: 'user_message', id: id + '-again', text, at: Date.now() });
      post({ type: 'assistant_start', id: id + '-answer', at: Date.now() });
      window.setTimeout(() => {
        post({
          type: 'text_delta',
          text: 'The tests run now. The failure was in the helper of the round of the token count.'
        });
      }, 150);
    }
    if (message.type === 'request_settings') {
      post({ type: 'settings', settings: SETTINGS });
    }
  }
};

const container = document.getElementById('root')!;
createRoot(container).render(
  <StrictMode>
    <App vscode={vscode} />
  </StrictMode>
);
