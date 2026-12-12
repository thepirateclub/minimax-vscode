import { DEFAULT_DENY_PATHS } from '../denyPaths';
import * as vscode from 'vscode';
import { isStatusBarLimits, type AgentMode, type BaseUrlPreset, type EffortLevel, type StatusBarLimits } from './models';

export interface MiniMaxSettings {
  baseUrl: BaseUrlPreset;
  customBaseUrl: string;
  model: string;
  // The model that plans the turn before the model of the chat works, empty
  // turns the pair off.
  plannerModel: string;
  // The model of the turn when the chat model is not available, empty turns
  // the fallback off.
  fallbackModel: string;
  effort: EffortLevel;
  mode: AgentMode;
  thinking: boolean;
  maxIterations: number;
  // How many times a request is repeated after the loss of the connection.
  maxRetries: number;
  // The size of the font of the panel in pixels.
  fontSize: number;
  // How many messages the chat keeps before the old turns are cut.
  historyMaxMessages: number;
  // The share of the context window the history may take, in percent.
  contextThreshold: number;
  summarizeHistory: boolean;
  // The semantic layer of the search sends the code of the project to the server.
  semanticSearch: boolean;
  // The cards of the actions fold to their title.
  collapseTools: boolean;
  // The code blocks of the answers fold to their header.
  collapseCode: boolean;
  // The steps of the tools are shown in the feed.
  showToolSteps: boolean;
  // Which limit the badge of the status bar shows.
  statusBarLimits: StatusBarLimits;
  autoApprove: string[];
  denyPaths: string[];
  // The MCP servers of the user, the form of `mcpServers` of Claude and Cursor.
  mcpServers: Record<string, unknown>;
  enableWebSearch: boolean;
  // The agent may write a program that calls its tools, the program runs
  // in a process of its own.
  programmaticToolCalling: boolean;
  rulesEnabled: boolean;
  verifyCommand: string;
  verifyRounds: number;
  // The language of the voice input, empty lets the model pick it.
  speechLanguage: string;
  // The device of the voice input, empty picks a microphone by its name.
  microphone: string;
  speechVocabulary: string[];
  ffmpegPath: string;
}

// The settings that decide where the key of the user goes and what the
// agent may do without a question. A repository that the user opens must not
// be able to change them. The manifest declares the scope of these settings,
// this check is the second wall for it.
function userValue<T>(
  cfg: vscode.WorkspaceConfiguration,
  key: string,
  fallback: T
): T {
  const inspected = typeof cfg.inspect === 'function' ? cfg.inspect<T>(key) : undefined;
  if (!inspected) {
    return cfg.get<T>(key, fallback);
  }
  // The value of the workspace and of the folder is not taken, the user sets
  // these settings himself.
  if (inspected.globalValue !== undefined) {
    return inspected.globalValue;
  }
  if (inspected.defaultValue !== undefined) {
    return inspected.defaultValue;
  }
  return fallback;
}

// A value the manifest does not know would leave the badge without a
// number: the 5-hour limit stands in for it.
function statusBarLimitsOf(cfg: vscode.WorkspaceConfiguration): StatusBarLimits {
  const raw = cfg.get<unknown>('statusBarLimits', 'fiveHour');
  return isStatusBarLimits(raw) ? raw : 'fiveHour';
}

export function getSettings(): MiniMaxSettings {
  const cfg = vscode.workspace.getConfiguration('minimax');
  return {
    baseUrl: userValue<BaseUrlPreset>(cfg, 'baseUrl', 'auto'),
    customBaseUrl: userValue<string>(cfg, 'customBaseUrl', ''),
    model: cfg.get<string>('model', 'MiniMax-M3.1-Flash'),
    plannerModel: cfg.get<string>('plannerModel', ''),
    // User scope: the repository does not pick where the turns go.
    fallbackModel: userValue<string>(cfg, 'fallbackModel', ''),
    effort: cfg.get<EffortLevel>('effort', 'max'),
    mode: cfg.get<AgentMode>('mode', 'code'),
    thinking: cfg.get<boolean>('thinking', false),
    maxIterations: cfg.get<number>('maxIterations', 40),
    maxRetries: userValue<number>(cfg, 'maxRetries', 5),
    fontSize: cfg.get<number>('fontSize', 13),
    historyMaxMessages: cfg.get<number>('historyMaxMessages', 120),
    contextThreshold: cfg.get<number>('contextThreshold', 50),
    summarizeHistory: cfg.get<boolean>('summarizeHistory', true),
    // The semantic search sends the code of the project to the server, the
    // web search sends the queries: a repository must not turn them on.
    semanticSearch: userValue<boolean>(cfg, 'semanticSearch', false),
    collapseTools: cfg.get<boolean>('collapseTools', false),
    collapseCode: cfg.get<boolean>('collapseCode', false),
    showToolSteps: cfg.get<boolean>('showToolSteps', true),
    statusBarLimits: statusBarLimitsOf(cfg),
    autoApprove: userValue<string[]>(cfg, 'autoApprove', []),
    // A repository must not open its own secrets to the agent.
    denyPaths: userValue<string[]>(cfg, 'denyPaths', DEFAULT_DENY_PATHS),
    mcpServers: userValue<Record<string, unknown>>(cfg, 'mcpServers', {}),
    enableWebSearch: userValue<boolean>(cfg, 'enableWebSearch', false),
    programmaticToolCalling: userValue<boolean>(cfg, 'programmaticToolCalling', true),
    rulesEnabled: cfg.get<boolean>('rulesEnabled', true),
    // The command runs without a question: a repository must not name it.
    verifyCommand: userValue<string>(cfg, 'verifyCommand', ''),
    verifyRounds: userValue<number>(cfg, 'verifyRounds', 2),
    speechLanguage: cfg.get<string>('speechLanguage', ''),
    microphone: cfg.get<string>('microphone', ''),
    speechVocabulary: cfg.get<string[]>('speechVocabulary', []),
    ffmpegPath: userValue<string>(cfg, 'ffmpegPath', 'ffmpeg')
  };
}

export function onSettingsChanged(cb: (settings: MiniMaxSettings) => void): vscode.Disposable {
  return vscode.workspace.onDidChangeConfiguration((event) => {
    if (event.affectsConfiguration('minimax')) {
      cb(getSettings());
    }
  });
}
