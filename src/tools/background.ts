export {
  addProcess,
  findProcess,
  killProcess,
  listProcesses,
  markExited,
  pushOutput,
  resetBackgroundProcesses,
  runningCount,
  stopBackgroundSession,
  takeOutput,
  unreadOf,
  waitForOutput
} from './background/registry';
export {
  MAX_BACKGROUND_PROCESSES,
  MAX_FINISHED_ENTRIES,
  MAX_READ_CHARS,
  MAX_STREAM_CHARS,
  MAX_WAIT_MS,
  type BackgroundProcess,
  type BackgroundState
} from './background/types';
export { createBackgroundTools } from './background/tools';
