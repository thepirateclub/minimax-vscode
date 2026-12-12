import type { MiniMaxController } from '../extension';
import { MODELS } from '../config/models';
import { getSettings } from '../config/settings';
import { projectLabel } from '../storage/sessions';
import type { UiState } from '../ui/protocol';
import { toUiQuota } from '../ui/quotaMeter';
import { themeKind } from '../ui/theme';
import { usageTotal } from './channel';
import { readInputHistory } from './inputHistory';
import { panelHistory } from './sessions';

// The whole state of the panel: what the webview needs to draw itself from
// nothing, on a reload or after a change of the settings.
export async function buildInitState(
  host: MiniMaxController,
  hasApiKey: boolean,
  reset: boolean
): Promise<UiState> {
  const settings = getSettings();
  const runtime = host.activeSession();
  // The history goes to the panel in parts: the panel holds the last part
  // of it, the older part waits for the request of the reader.
  const history = panelHistory(host, runtime, reset);
  return {
    sessions: host.store.summaryList(),
    activeSessionId: host.activeSessionId,
    // The project of the panel: the list of the chats belongs to it.
    workspaceRoot: host.workspaceRoot(),
    workspaceLabel: projectLabel(host.workspaceRoot()),
    messages: history.messages,
    // How many messages of the chat wait in the host.
    olderMessages: history.olderMessages,
    // The last messages of the input field, the arrows of the field walk
    // through them.
    inputHistory: readInputHistory(host),
    model: settings.model,
    models: MODELS,
    effort: settings.effort,
    mode: settings.mode,
    thinking: settings.thinking,
    state: host.agentState,
    tokens: usageTotal(host, runtime),
    usage: runtime ? [...runtime.usage] : [],
    todos: runtime ? [...runtime.todos] : [],
    goal: runtime?.goal,
    // The queue of the chat survives the reload of the panel.
    queue: runtime
      ? runtime.queue.map((item) => ({
          id: item.id,
          text: item.text,
          state: item.state,
          error: item.error
        }))
      : [],
    ...(host.quota ? { quota: toUiQuota(host.quota) } : {}),
    hasApiKey,
    theme: themeKind(),
    fontSize: settings.fontSize,
    collapseTools: settings.collapseTools,
    collapseCode: settings.collapseCode,
    showToolSteps: settings.showToolSteps,
    // The summary of the files lives in the panel only, the host sends it
    // again after the next action.
    summary: [],
    // The version comes from the manifest, the webview does not know it.
    version: host.context.extension?.packageJSON?.version ?? ''
  };
}
