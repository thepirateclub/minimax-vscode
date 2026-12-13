import { warmUp } from './warmup';
import { diffFile, revertFile } from './fileRevert';
import { searchSessions } from '../storage/sessionSearch';
import { exportChat } from './exportChat';
import * as vscode from 'vscode';
import { goalMachine, resumeGoal } from '../agent/stateMachines';
import { handleExtrasMessage } from './extras';
import type { MiniMaxController } from '../extension';
import type { WebToExt } from '../ui/protocol';
import { sendQueued, sendAllQueued, removeQueued } from './queue';
import { dropApprovalCard, dropApprovalCards, agentsByPriority } from './approvals';
import { dropAskCard, dropAskCards } from './asks';
import { alwaysConfirms, ruleFor } from '../ui/approvalScope';
import { persist, loadOlder, selectSession, deleteSession, startNewSession } from './sessions';
import { handleSend } from './turn';
import { rememberInput } from './inputHistory';
import { retryTurn, rewindTo } from './rewind';
import { dismissSummary, postSummary, openFile, sendSuggestions } from './workspace';
import { updateSetting, pickFiles, postSettings, saveSettings, storeApiKey, clearApiKey, applySettings } from './settings';
import { isStatusBarLimits } from '../config/models';
import { undoLastChange } from './commands';
import { savePastedImage } from './pasteImage';
import { sendImagePreview } from './imagePreview';

// The panel calls this for every message of the reader. A rejected request
// is logged: an unhandled rejection would leave the chat busy with no trace
// of the reason.
export function handlePanelMessage(host: MiniMaxController, message: WebToExt): void {
  void handleWebviewMessage(host, message).catch((error: unknown) => {
    host.logger.error('the message of the panel failed', error);
  });
}

export async function handleWebviewMessage(host: MiniMaxController, message: WebToExt): Promise<void> {
  if (
    message.type === 'request_extras' ||
    message.type === 'open_skill' ||
    message.type === 'mcp_restart' ||
    message.type === 'mcp_open_settings' ||
    message.type === 'mcp_add' ||
    message.type === 'mcp_remove'
  ) {
    await handleExtrasMessage(host, message);
    return;
  }
  if (message.type === 'ready') {
    // The reader looked at the panel: the index and the servers start.
    warmUp(host);
    // The panel has just loaded, it holds nothing of the chat yet.
    await host.sendInit(true);
    return;
  }
  if (message.type === 'load_older') {
    loadOlder(host);
    return;
  }
  if (message.type === 'send') {
    await handleSend(host, message.text, message.mentions, message.selections);
    return;
  }
  if (message.type === 'input_history') {
    await rememberInput(host, { text: message.text, mentions: message.mentions });
    return;
  }
  if (message.type === 'send_queued') {
    sendQueued(host, message.id);
    return;
  }
  if (message.type === 'send_all_queued') {
    sendAllQueued(host);
    return;
  }
  if (message.type === 'revert_file') {
    await revertFile(host, message.path);
    return;
  }
  if (message.type === 'diff_file') {
    await diffFile(host, message.path);
    return;
  }
  if (message.type === 'clear_summary') {
    await dismissSummary(host);
    return;
  }
  if (message.type === 'remove_queued') {
    removeQueued(host, message.id);
    return;
  }
  if (message.type === 'open_link') {
    // Only a web address leaves the panel, the editor asks the reader about
    // a domain it does not trust.
    if (/^https?:\/\//i.test(message.url)) {
      void vscode.env.openExternal(vscode.Uri.parse(message.url, true));
    }
    return;
  }
  if (message.type === 'open_file') {
    await openFile(host, message.path, message.line);
    return;
  }
  if (message.type === 'preview_image') {
    await sendImagePreview(host, message);
    return;
  }
  if (message.type === 'stop') {
    const runtime = host.activeSession();
    // The click of the Stop button reached the host. Its absence in the log
    // tells that the panel itself did not react to the click.
    host.logger.info('stop requested: busy=' + Boolean(runtime?.busy) + ', agent=' + Boolean(runtime?.agent));
    if (runtime?.busy) {
      // The turn may still be getting ready: the flag stops it before its
      // first request. The queue stays on hold until the reader asks for
      // it, the same as after a stopped turn of the queue.
      runtime.stopRequested = true;
      runtime.queuePaused = true;
    }
    runtime?.agent?.stop();
    // The check of the project runs after the turn: its command stops too,
    // and no round of fixes follows a stopped turn.
    runtime?.verifyAbort?.abort();
    // The stop rejects every approval that waits, the cards of them leave
    // the chat with the answer. The questions that wait for an answer leave
    // it too.
    if (runtime) {
      dropApprovalCards(host, runtime, false);
      dropAskCards(host, runtime);
      // The reader stops the turn: the panel drops the status of the
      // attempt of a lost connection at once, it must not wait for the
      // end of the turn.
      host.panel.post({ type: 'retry_status', status: undefined });
    }
    return;
  }
  if (message.type === 'retry') {
    await retryTurn(host, message.id);
    return;
  }
  if (message.type === 'rewind') {
    await rewindTo(host, message.id);
    return;
  }
  if (message.type === 'approve') {
    const handled = agentsByPriority(host).some(
      (agent) => agent.approve(message.id, message.allowForSession)
    );
    if (!handled) {
      const pending = host.childApprovals.get(message.id);
      if (pending) {
        host.childApprovals.delete(message.id);
        if (message.allowForSession && !alwaysConfirms(pending.toolName, pending.input)) {
          // The permission belongs to the chat of the child. The chat that
          // is active now has nothing to do with it, the reader answered
          // from another chat. A tool that always asks keeps no grant.
          host.sessions
            .get(pending.sessionId)
            ?.approvedTools.add(ruleFor(pending.toolName, pending.input));
        }
        pending.resolve({ approved: true, allowForSession: message.allowForSession });
      }
    }
    if (!dropApprovalCard(host, message.id, true)) {
      // The card has no owner, the panel of the open chat still has to
      // let it go.
      host.panel.post({ type: 'approval_resolved', id: message.id, approved: true });
    }
    return;
  }
  if (message.type === 'reject') {
    const handled = agentsByPriority(host).some((agent) => agent.reject(message.id));
    if (!handled) {
      const pending = host.childApprovals.get(message.id);
      if (pending) {
        host.childApprovals.delete(message.id);
        pending.resolve({ approved: false, allowForSession: false });
      }
    }
    if (!dropApprovalCard(host, message.id, false)) {
      host.panel.post({ type: 'approval_resolved', id: message.id, approved: false });
    }
    return;
  }
  if (message.type === 'answer') {
    // The answers of the questions of ask_user. The card leaves the chat
    // with the answers, whatever took them: the turn goes on, and a card
    // that waits for the end of the turn stays in the feed until a second
    // click on an option lets it go.
    const handled = agentsByPriority(host).some((agent) => agent.answer(message.id, message.answers));
    if (!dropAskCard(host, message.id) && !handled) {
      // The card has no owner, the panel of the open chat still has to
      // let it go.
      host.panel.post({ type: 'ask_resolved', id: message.id });
    }
    return;
  }
  if (message.type === 'new_session') {
    startNewSession(host);
    return;
  }
  if (message.type === 'select_session') {
    selectSession(host, message.id);
    return;
  }
  if (message.type === 'search_sessions') {
    // The text of the chats lives in the host, the panel holds only titles.
    host.panel.post({ type: 'session_search', query: message.query, hits: searchSessions(host.store.list(), message.query) });
    return;
  }
  if (message.type === 'export_session') {
    void exportChat(host, message.id);
    return;
  }
  if (message.type === 'delete_session') {
    deleteSession(host, message.id);
    return;
  }
  if (message.type === 'set_goal') {
    const runtime = host.activeSession();
    const objective = message.objective.trim();
    if (!runtime) {
      return;
    }
    if (objective.length === 0) {
      host.panel.post({
        type: 'notice',
        message: 'The goal is empty.',
        kind: 'error'
      });
      return;
    }
    // The limits are numbers the user typed. A limit that is not a
    // positive number would stop the agent before it starts, and a limit
    // that is not a number would take the limit away.
    const limits = [
      message.tokenBudget,
      message.requestLimit,
      message.secondsLimit
    ];
    if (
      limits.some(
        (limit) => limit !== undefined && (!Number.isFinite(limit) || limit <= 0)
      )
    ) {
      host.panel.post({
        type: 'notice',
        message: 'The limits of the goal must be positive numbers.',
        kind: 'error'
      });
      return;
    }
    // The same goal with new limits keeps the spend: the user raises the
    // limit of the goal that is already running and the work continues from
    // where it stopped. A new objective is a new goal and starts from zero.
    const previous = runtime.goal;
    const used =
      previous && previous.objective === objective
        ? { ...previous.used }
        : { tokens: 0, requests: 0, seconds: 0 };
    runtime.goal = {
      objective,
      tokenBudget: message.tokenBudget,
      requestLimit: message.requestLimit,
      secondsLimit: message.secondsLimit,
      // The same goal is resumed by its table, a new one starts anew.
      status: previous && previous.objective === objective ? resumeGoal(previous.status) : goalMachine.initial,
      used
    };
    host.panel.post({ type: 'goal', goal: runtime.goal });
    persist(host, runtime);
    return;
  }
  if (message.type === 'clear_todos') {
    const runtime = host.activeSession();
    if (!runtime) {
      return;
    }
    // The list lives in the host, the next turn shows the model an empty
    // section of the tasks and the reload does not bring them back.
    runtime.todos = [];
    host.panel.post({ type: 'todos', todos: [] });
    persist(host, runtime);
    // The tasks are cancelled, the reader sees what the work changed.
    void postSummary(host, runtime);
    return;
  }
  if (message.type === 'clear_goal') {
    const runtime = host.activeSession();
    if (!runtime) {
      return;
    }
    runtime.goal = undefined;
    host.panel.post({ type: 'goal', goal: undefined });
    persist(host, runtime);
    return;
  }
  if (message.type === 'set_model') {
    await updateSetting(host, 'model', message.model);
    return;
  }
  if (message.type === 'set_effort') {
    await updateSetting(host, 'effort', message.effort);
    return;
  }
  if (message.type === 'set_mode') {
    await updateSetting(host, 'mode', message.mode);
    return;
  }
  if (message.type === 'set_thinking') {
    await updateSetting(host, 'thinking', message.thinking);
    return;
  }
  if (message.type === 'set_status_bar_limits') {
    // A value the settings do not know stays out of them.
    if (!isStatusBarLimits(message.limits)) {
      return;
    }
    await updateSetting(host, 'statusBarLimits', message.limits);
    // The badge draws itself from the setting: it has to be told now, the
    // listener of the configuration speaks a moment later.
    applySettings(host);
    return;
  }
  if (message.type === 'pick_files') {
    await pickFiles(host, message.requestId);
    return;
  }
  if (message.type === 'paste_image') {
    await savePastedImage(host, message.name, message.dataUrl);
    return;
  }
  if (message.type === 'undo_last_change') {
    await undoLastChange(host);
    return;
  }
  if (message.type === 'files_picked') {
    return;
  }
  if (message.type === 'request_suggestions') {
    await sendSuggestions(host, message.requestId, message.prefix);
    return;
  }
  if (message.type === 'request_settings') {
    await postSettings(host);
    return;
  }
  if (message.type === 'save_settings') {
    await saveSettings(host, message.values);
    return;
  }
  if (message.type === 'set_api_key') {
    await storeApiKey(host, message.key);
    return;
  }
  if (message.type === 'clear_api_key') {
    await clearApiKey(host);
    return;
  }
  if (message.type === 'voice_start') {
    await host.voice.start();
    return;
  }
  if (message.type === 'voice_stop') {
    await host.voice.stop();
    return;
  }
  if (message.type === 'voice_cancel') {
    host.voice.cancel();
    return;
  }
}

