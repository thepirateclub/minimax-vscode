import type { AnthropicContentBlock, Usage } from '../api/types';
import type { ChangedFile } from '../tools/types';
import type { ToolStateUpdate } from './state';
import { forgetReadCalls, MAX_IDENTICAL_CALLS, previewOf, signatureOf } from './toolRunner';
import type { AgentOptions } from './types';

// One call of a tool: the checks, the approval, the run and its events.
export async function callTool(
  options: AgentOptions,
  signal: AbortSignal,
  toolUse: Extract<AnthropicContentBlock, { type: 'tool_use' }>,
  identicalCalls: Map<string, number>
): Promise<{ block: AnthropicContentBlock; usage?: Usage }> {
  const results: AnthropicContentBlock[] = [];
  let extra: Usage | undefined;
  const signature = signatureOf(toolUse.name, toolUse.input);
  const seen = (identicalCalls.get(signature) ?? 0) + 1;
  identicalCalls.set(signature, seen);

  if (seen > MAX_IDENTICAL_CALLS) {
    const message =
      'The same tool call was repeated ' +
      MAX_IDENTICAL_CALLS +
      ' times with identical arguments. Change the approach instead of repeating it.';
    // The refusal is a card of its own. The model sees the reason, the
    // reader has to see it too, a silent refusal is a defect.
    options.onEvent({
      type: 'tool_start',
      id: toolUse.id,
      name: toolUse.name,
      input: toolUse.input
    });
    options.onEvent({
      type: 'tool_end',
      id: toolUse.id,
      name: toolUse.name,
      content: message,
      isError: true
    });
    results.push({
      type: 'tool_result',
      tool_use_id: toolUse.id,
      content: message,
      is_error: true
    });
    return { block: results[0]!, usage: extra };
  }

  const entry = options.registry.get(toolUse.name);
  if (!entry) {
    const message = 'Unknown tool: ' + toolUse.name;
    // The refusal is a card of its own, the reader sees the reason.
    options.onEvent({
      type: 'tool_start',
      id: toolUse.id,
      name: toolUse.name,
      input: toolUse.input
    });
    options.onEvent({
      type: 'tool_end',
      id: toolUse.id,
      name: toolUse.name,
      content: message,
      isError: true
    });
    results.push({
      type: 'tool_result',
      tool_use_id: toolUse.id,
      content: message,
      is_error: true
    });
    return { block: results[0]!, usage: extra };
  }

  // The model should not even see this tool in plan mode, but a tool
  // call that slipped through is refused instead of executed.
  if (!options.registry.isAllowed(entry, options.mode)) {
    const message =
      'This tool is disabled in plan mode. The user has to switch the agent to code mode first.';
    options.onEvent({
      type: 'tool_start',
      id: toolUse.id,
      name: toolUse.name,
      input: toolUse.input
    });
    options.onEvent({
      type: 'tool_end',
      id: toolUse.id,
      name: toolUse.name,
      content: message,
      isError: true
    });
    results.push({
      type: 'tool_result',
      tool_use_id: toolUse.id,
      content: message,
      is_error: true
    });
    return { block: results[0]!, usage: extra };
  }

  const decision = await options.approval.approve(entry, toolUse.input);
  options.onEvent({
    type: 'approval_resolved',
    id: toolUse.id,
    approved: decision.approved
  });

  if (!decision.approved) {
    options.onEvent({
      type: 'tool_start',
      id: toolUse.id,
      name: toolUse.name,
      input: toolUse.input
    });
    options.onEvent({
      type: 'tool_end',
      id: toolUse.id,
      name: toolUse.name,
      content: 'Rejected by the user.',
      isError: true
    });
    results.push({
      type: 'tool_result',
      tool_use_id: toolUse.id,
      content: 'Rejected by the user.',
      is_error: true
    });
    return { block: results[0]!, usage: extra };
  }

  options.onEvent({
    type: 'tool_start',
    id: toolUse.id,
    name: toolUse.name,
    input: toolUse.input
  });

  // The change of a file is taken before the write. After the write the
  // file on disk is already the new one and the change is gone.
  const diff = await previewOf(options.workspaceRoot, toolUse.name, toolUse.input);

  let content: string;
  let isError = false;
  let state: ToolStateUpdate | undefined;
  // The files the tool changed, the panel shows them with their
  // status.
  let changed: ChangedFile[] | undefined;
  try {
    const result = await entry.execute(toolUse.input, {
      workspaceRoot: options.workspaceRoot,
      signal,
      logger: options.logger,
      depth: options.depth,
      sessionId: options.sessionId,
      sessionState: options.sessionState,
      progress: (line) =>
        options.onEvent({ type: 'tool_progress', id: toolUse.id, line })
    });
    // The spend of the child belongs to the action of the parent, the
    // column of the graph of the spend holds the sum. It is not added to
    // the `usage` event of the parent: the host counts the budget of the
    // goal from the `usage` events only, and the child sends its own
    // `usage` events to the host, so the child would be counted twice
    // against the budget of the goal.
    if (result.usage) {
      extra = result.usage;
    }
    content = result.content;
    isError = result.isError === true;
    state = result.state;
    changed = result.changed;
  } catch (error) {
    content = error instanceof Error ? error.message : String(error);
    isError = true;
  }

  options.onEvent({
    type: 'tool_end',
    id: toolUse.id,
    name: toolUse.name,
    content,
    isError,
    diff,
    state,
    changed
  });
  results.push({
    type: 'tool_result',
    tool_use_id: toolUse.id,
    content,
    is_error: isError
  });
  // The write worked, the world changed: the same read is a new read.
  if (entry.sideEffect && !isError) {
    forgetReadCalls(identicalCalls, options.registry);
  }
  return { block: results[0]!, usage: extra };
}
