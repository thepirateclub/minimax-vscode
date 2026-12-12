import type { MiniMaxController } from '../extension';
import { pushEntry, validEntries, type InputEntry } from '../ui/inputHistory';

// The history of the input field belongs to the project, the same as the
// chats: it lives in the storage of the workspace and survives the reload
// of the panel and the restart of the editor.
const KEY = 'minimax.inputHistory';

export function readInputHistory(host: MiniMaxController): InputEntry[] {
  return validEntries(host.context.workspaceState.get<unknown>(KEY));
}

// The reader sent a message: it joins the history as the newest one.
export async function rememberInput(host: MiniMaxController, entry: InputEntry): Promise<void> {
  await host.context.workspaceState.update(KEY, pushEntry(readInputHistory(host), entry));
}
