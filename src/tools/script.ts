import { runScript } from './script/process';
import { resolveScriptTimeout, truncateScriptOutput } from './script/protocol';
import type { ToolEntry } from './types';

export interface ScriptToolDeps {
  // The setting of programmatic tool calling.
  enabled: () => boolean;
}

const DESCRIPTION = [
  'Run a JavaScript program that calls the tools of the agent as functions.',
  'Inside the program every tool is await tools.name({ ...arguments }) with the arguments of its schema,',
  'and it answers with the text of the tool; a tool that fails throws an Error the program can catch.',
  'The program has no files, no network and no modules of its own, the tools are the only way to reach anything.',
  'Only what the program prints with console.log and the value it returns come back, the results of the tools stay inside it: print a summary, not raw data.',
  'Use it when several calls follow one pattern, a loop, a fan-out, filtering or counting;',
  'call a tool directly when the next step depends on what the previous one answered.',
  'Tools that write or run commands wait for the approval of the user, as they do for a direct call.'
].join(' ');

// The tool of programmatic tool calling. A script acts only through the
// tools it calls, so it is not a tool with a side effect of its own: the
// mode decides which tools the program gets.
export function createScriptTools(deps: ScriptToolDeps): ToolEntry[] {
  return [
    {
      name: 'run_tool_script',
      description: DESCRIPTION,
      inputSchema: {
        type: 'object',
        properties: {
          code: {
            type: 'string',
            description: 'The program, the body of an async function: top-level await and return are allowed'
          },
          timeout_ms: {
            type: 'integer',
            description: 'How long the program may run, 60000 by default, at most 300000'
          }
        },
        required: ['code']
      },
      approval: 'always',
      sideEffect: false,
      available: () => deps.enabled(),
      execute: async (input, ctx) => {
        const code = typeof input['code'] === 'string' ? input['code'] : '';
        if (code.trim().length === 0) {
          return { content: 'run_tool_script failed: the code is empty.', isError: true };
        }
        if (!ctx.callTool) {
          return { content: 'run_tool_script failed: the tool is not available here.', isError: true };
        }
        const result = await runScript({
          code,
          cwd: ctx.workspaceRoot,
          timeoutMs: resolveScriptTimeout(input['timeout_ms']),
          callTool: ctx.callTool,
          signal: ctx.signal
        });
        return { content: truncateScriptOutput(result.output), isError: result.isError };
      }
    }
  ];
}
