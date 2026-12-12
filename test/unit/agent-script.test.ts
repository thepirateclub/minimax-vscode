import { describe, expect, it } from 'vitest';
import { Agent, type AgentEvent } from '../../src/agent/agent';
import { createScriptTools } from '../../src/tools/script';
import { ToolRegistry } from '../../src/tools/registry';
import type { ToolEntry } from '../../src/tools/types';
import { ApprovalGate, type ApprovalDecision, type ApprovalRequest } from '../../src/ui/approvals';
import { FakeClient, textResponse, toolResponse } from '../helpers/agentFixture';

// The tool of a script and the tools the script calls: every call of the
// program goes through the checks of a call of the model.
const TOOLS: ToolEntry[] = [
  {
    name: 'read_file',
    description: 'read',
    approval: 'never',
    sideEffect: false,
    inputSchema: { type: 'object', properties: {} },
    execute: async (input) => ({ content: 'file:' + String(input['path']) })
  },
  {
    name: 'write_file',
    description: 'write',
    approval: 'always',
    sideEffect: true,
    inputSchema: { type: 'object', properties: {} },
    execute: async (input) => ({
      content: 'written',
      changed: [{ path: String(input['path']), status: 'modified' }]
    })
  },
  {
    name: 'todo_write',
    description: 'todos',
    approval: 'never',
    sideEffect: false,
    inputSchema: { type: 'object', properties: {} },
    execute: async () => ({
      content: 'The list of tasks has 1 items.',
      state: { kind: 'todos', todos: [{ content: 'Read the parser', status: 'pending', priority: 'high' }] }
    })
  },
  {
    name: 'task',
    description: 'sub-agent',
    approval: 'never',
    sideEffect: false,
    inputSchema: { type: 'object', properties: {} },
    execute: async () => ({ content: 'agent' })
  },
  {
    name: 'repl_node',
    description: 'repl',
    approval: 'always',
    sideEffect: true,
    inputSchema: { type: 'object', properties: {} },
    execute: async () => ({ content: 'repl' })
  }
];

interface Harness {
  agent: Agent;
  events: AgentEvent[];
  requests: ApprovalRequest[];
}

function makeScriptAgent(
  code: string,
  decide: (request: ApprovalRequest) => ApprovalDecision = () => ({ approved: true, allowForSession: false }),
  mode: 'code' | 'plan' = 'code'
): Harness {
  const events: AgentEvent[] = [];
  const requests: ApprovalRequest[] = [];
  const registry = new ToolRegistry();
  for (const tool of [...createScriptTools({ enabled: () => true }), ...TOOLS]) {
    registry.register(tool);
  }
  const agent = new Agent({
    client: new FakeClient([toolResponse('run_tool_script', { code }), textResponse('done')]),
    registry,
    approval: new ApprovalGate({
      autoApprove: [],
      request: async (request) => {
        requests.push(request);
        return decide(request);
      }
    }),
    model: 'MiniMax-M3.1-Flash',
    maxTokens: 32000,
    maxIterations: 5,
    effort: 'max',
    mode,
    systemPrompt: 'system',
    workspaceRoot: process.cwd(),
    logger: { info: () => undefined, error: () => undefined },
    onEvent: (event) => events.push(event)
  });
  return { agent, events, requests };
}

async function runScript(harness: Harness): Promise<{ text: string; isError: boolean }> {
  const result = await harness.agent.run('go', []);
  const blocks = result.messages
    .flatMap((message) => message.content)
    .filter((block) => block.type === 'tool_result');
  const block = blocks[blocks.length - 1]!;
  const content = block.type === 'tool_result' ? block.content : '';
  return {
    text: typeof content === 'string' ? content : JSON.stringify(content),
    isError: block.type === 'tool_result' && block.is_error === true
  };
}

function ends(harness: Harness): Array<Extract<AgentEvent, { type: 'tool_end' }>> {
  return harness.events.filter(
    (event): event is Extract<AgentEvent, { type: 'tool_end' }> => event.type === 'tool_end'
  );
}

describe('run_tool_script in the agent', () => {
  it('runs the tools of the program and answers with its output only', async () => {
    const harness = makeScriptAgent(
      "const a = await tools.read_file({ path: 'a' });\nconst b = await tools.read_file({ path: 'b' });\nreturn a + '|' + b;"
    );
    const result = await runScript(harness);
    expect(result).toEqual({ text: 'file:a|file:b', isError: false });
    // The script and its two calls are three cards.
    expect(harness.events.filter((event) => event.type === 'tool_start').map((event) => event.id)).toEqual([
      'toolu_1',
      'toolu_1/1',
      'toolu_1/2'
    ]);
    expect(ends(harness).map((event) => [event.id, event.name, event.content])).toEqual([
      ['toolu_1/1', 'read_file', 'file:a'],
      ['toolu_1/2', 'read_file', 'file:b'],
      ['toolu_1', 'run_tool_script', 'file:a|file:b']
    ]);
    // A tool without a side effect does not ask the user, the script does.
    expect(harness.requests.map((request) => request.toolName)).toEqual(['run_tool_script']);
  });

  it('asks the user for a tool with a side effect and throws when it is refused', async () => {
    const allowed = makeScriptAgent("return await tools.write_file({ path: 'a' });");
    const result = await runScript(allowed);
    expect(result.text).toBe('written');
    expect(allowed.requests.map((request) => request.toolName)).toEqual(['run_tool_script', 'write_file']);
    expect(ends(allowed)[0]?.changed).toEqual([{ path: 'a', status: 'modified' }]);

    const refused = makeScriptAgent(
      "try {\n  await tools.write_file({ path: 'a' });\n  return 'written';\n} catch (error) {\n  return error.message;\n}",
      (request) => ({ approved: request.toolName !== 'write_file', allowForSession: false })
    );
    const refusedResult = await runScript(refused);
    expect(refusedResult).toEqual({ text: 'Rejected by the user.', isError: false });
    expect(ends(refused)[0]?.isError).toBe(true);
  });

  it('refuses a tool with a side effect in plan mode', async () => {
    const harness = makeScriptAgent(
      "try {\n  await tools.write_file({ path: 'a' });\n} catch (error) {\n  return error.message;\n}",
      undefined,
      'plan'
    );
    const result = await runScript(harness);
    expect(result.text).toContain('disabled in plan mode');
    expect(harness.requests.map((request) => request.toolName)).toEqual(['run_tool_script']);
  });

  it('refuses the tools a script may not call', async () => {
    const harness = makeScriptAgent(
      [
        'const out = [];',
        "for (const name of ['task', 'repl_node', 'run_tool_script']) {",
        '  try {',
        '    await tools[name]({});',
        '  } catch (error) {',
        '    out.push(error.message);',
        '  }',
        '}',
        "return out.join('|');"
      ].join('\n')
    );
    const result = await runScript(harness);
    expect(result.text).toBe(
      [
        'The tool task cannot be called from a script.',
        'The tool repl_node cannot be called from a script.',
        'The tool run_tool_script cannot be called from a script.'
      ].join('|')
    );
    // The denied tools never reach the gate.
    expect(harness.requests).toHaveLength(1);
  });

  it('reports an unknown tool and an input that is not an object', async () => {
    const harness = makeScriptAgent(
      [
        'const out = [];',
        'try {',
        '  await tools.nope({});',
        '} catch (error) {',
        '  out.push(error.message);',
        '}',
        'try {',
        "  await tools.read_file('a');",
        '} catch (error) {',
        '  out.push(error.message);',
        '}',
        "return out.join('|');"
      ].join('\n')
    );
    const result = await runScript(harness);
    expect(result.text).toBe('Unknown tool: nope|The input of read_file must be an object.');
  });

  it('carries the state of a call of the program to the event of the action', async () => {
    const harness = makeScriptAgent('await tools.todo_write({ todos: [] });\nreturn 1;');
    await runScript(harness);
    expect(ends(harness)[0]?.state).toEqual({
      kind: 'todos',
      todos: [{ content: 'Read the parser', status: 'pending', priority: 'high' }]
    });
  });

  it('does not run the program when the user refuses it', async () => {
    const harness = makeScriptAgent(
      "return await tools.read_file({ path: 'a' });",
      () => ({ approved: false, allowForSession: false })
    );
    const result = await runScript(harness);
    expect(result.isError).toBe(true);
    expect(result.text).toBe('Rejected by the user.');
    expect(ends(harness)).toHaveLength(1);
  });
});
