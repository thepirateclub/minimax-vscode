import { describe, expect, it } from 'vitest';
import { createScriptTools } from '../../src/tools/script';
import { runScript, type ScriptCallResult } from '../../src/tools/script/process';
import {
  SCRIPT_DENIED_TOOLS,
  resolveScriptTimeout,
  truncateScriptOutput
} from '../../src/tools/script/protocol';

const cwd = process.cwd();

function echo(name: string, input: unknown): ScriptCallResult {
  return { content: JSON.stringify({ name, input }) };
}

async function run(
  code: string,
  callTool: (name: string, input: unknown) => Promise<ScriptCallResult> = async (name, input) => echo(name, input),
  timeoutMs = 20_000,
  signal?: AbortSignal
) {
  return await runScript({ code, cwd, timeoutMs, callTool, signal });
}

describe('runScript', () => {
  it('calls a tool, prints the answer and returns a value', async () => {
    const result = await run(
      "const answer = await tools.echo({ value: 1 });\nconsole.log('got', answer);\nreturn answer.length;"
    );
    const answer = JSON.stringify({ name: 'echo', input: { value: 1 } });
    expect(result.isError).toBe(false);
    expect(result.calls).toBe(1);
    expect(result.output).toBe('got ' + answer + '\n' + String(answer.length));
  });

  it('keeps the results of the tools out of the output', async () => {
    const result = await run(
      "let total = 0;\nfor (const path of ['a', 'b', 'c']) {\n  total += (await tools.read_file({ path })).length;\n}\nreturn total;"
    );
    expect(result.calls).toBe(3);
    expect(result.output).toBe(String(3 * JSON.stringify({ name: 'read_file', input: { path: 'a' } }).length));
  });

  it('calls the tools in parallel', async () => {
    const result = await run('const [a, b] = await Promise.all([tools.echo({ n: 1 }), tools.echo({ n: 2 })]);\nreturn a + b;');
    const first = JSON.stringify({ name: 'echo', input: { n: 1 } });
    const second = JSON.stringify({ name: 'echo', input: { n: 2 } });
    expect(result.output).toBe(first + second);
  });

  it('throws inside the program when a tool fails', async () => {
    const result = await run(
      "try {\n  await tools.bad({});\n} catch (error) {\n  console.log('caught', error.message);\n}",
      async () => ({ content: 'boom', isError: true })
    );
    expect(result.isError).toBe(false);
    expect(result.output).toBe('caught boom');
  });

  it('throws inside the program when a call breaks', async () => {
    const result = await run(
      "try {\n  await tools.bad({});\n} catch (error) {\n  return error.message;\n}",
      async () => {
        throw new Error('no disk');
      }
    );
    expect(result.output).toBe('The call failed: no disk');
  });

  it('reports a syntax error of the program', async () => {
    const result = await run('const x = ;');
    expect(result.isError).toBe(true);
    expect(result.output).toContain('SyntaxError');
    expect(result.calls).toBe(0);
  });

  it('reports a runtime error with the line of the program', async () => {
    const result = await run("console.log('before');\nthrow new Error('nope');");
    expect(result.isError).toBe(true);
    expect(result.output).toContain('before');
    expect(result.output).toContain('Error: nope');
    expect(result.output).toContain('script.js:2');
  });

  it('has no modules, no process, no files and no timers', async () => {
    const result = await run(
      "return [typeof require, typeof process, typeof fetch, typeof setTimeout, typeof Buffer, typeof __dirname, typeof eval].join(',');"
    );
    expect(result.output).toBe('undefined,undefined,undefined,undefined,undefined,undefined,function');
  });

  it('cannot reach the functions of the host', async () => {
    const result = await run(
      [
        "const tries = [];",
        "try {",
        "  tries.push(typeof tools.echo.constructor('return process')());",
        "} catch (error) {",
        "  tries.push('blocked');",
        "}",
        "tries.push(typeof (await tools.echo({})));",
        "tries.push(tools.echo({}) instanceof Promise);",
        "let frames;",
        "try {",
        "  Error.prepareStackTrace = (error, list) => { frames = list; return ''; };",
        "  new Error('x').stack;",
        "  tries.push('hook');",
        "} catch (error) {",
        "  tries.push('blocked');",
        "}",
        "const original = Promise.prototype.then;",
        "Promise.prototype.then = function () {",
        "  throw new Error('then of the context was called');",
        "};",
        "const answer = await tools.echo({});",
        "Promise.prototype.then = original;",
        "return tries.join(',') + '|' + typeof frames + '|' + typeof answer;"
      ].join('\n')
    );
    expect(result.isError).toBe(false);
    expect(result.output).toBe('blocked,string,true,blocked|undefined|string');
  });

  it('stops a program that never ends', async () => {
    const result = await run('while (true) {}', undefined, 1_500);
    expect(result.isError).toBe(true);
    expect(result.output).toBe('The script did not finish in 2 s and was stopped.');
  });

  it('stops when the request is stopped', async () => {
    const controller = new AbortController();
    const pending = run(
      'await tools.slow({});',
      async () => await new Promise<ScriptCallResult>((resolve) => setTimeout(() => resolve({ content: 'late' }), 10_000)),
      20_000,
      controller.signal
    );
    setTimeout(() => controller.abort(), 200);
    const result = await pending;
    expect(result.isError).toBe(true);
    expect(result.output).toBe('The request was stopped.');
  });

  it('refuses to start when the request is already stopped', async () => {
    const controller = new AbortController();
    controller.abort();
    const result = await run('return 1;', undefined, 20_000, controller.signal);
    expect(result.output).toBe('The request was stopped.');
    expect(result.calls).toBe(0);
  });

  it('limits the number of calls', async () => {
    const result = await run(
      "for (let i = 0; i < 250; i += 1) {\n  try {\n    await tools.echo({ i });\n  } catch (error) {\n    return error.message;\n  }\n}\nreturn 'no limit';"
    );
    expect(result.output).toBe('The script called more than 200 tools.');
    expect(result.calls).toBe(200);
  });

  it('says so when the program prints nothing', async () => {
    const result = await run('const x = 1;');
    expect(result.isError).toBe(false);
    expect(result.output).toBe('[no output]');
  });
});

describe('limits of a script', () => {
  it('keeps the timeout inside the limits', () => {
    expect(resolveScriptTimeout(undefined)).toBe(60_000);
    expect(resolveScriptTimeout('soon')).toBe(60_000);
    expect(resolveScriptTimeout(10)).toBe(1_000);
    expect(resolveScriptTimeout(900_000)).toBe(300_000);
    expect(resolveScriptTimeout(2_500)).toBe(2_500);
  });

  it('keeps the head and the tail of a long output', () => {
    const text = 'a'.repeat(100) + 'b'.repeat(100);
    const cut = truncateScriptOutput(text, 50);
    expect(cut).toContain('[output truncated: 150 characters cut]');
    expect(cut.startsWith('a'.repeat(40))).toBe(true);
    expect(cut.endsWith('b'.repeat(10))).toBe(true);
    expect(truncateScriptOutput('short', 50)).toBe('short');
  });

  it('denies the tools that start something of their own', () => {
    expect(SCRIPT_DENIED_TOOLS).toContain('task');
    expect(SCRIPT_DENIED_TOOLS).toContain('repl_node');
    expect(SCRIPT_DENIED_TOOLS).toContain('run_tool_script');
    expect(SCRIPT_DENIED_TOOLS).not.toContain('read_file');
  });
});

describe('run_tool_script', () => {
  const tool = createScriptTools({ enabled: () => true })[0]!;
  const ctx = {
    workspaceRoot: cwd,
    signal: new AbortController().signal,
    logger: { info: () => undefined, error: () => undefined },
    callTool: async (name: string, input: unknown) => echo(name, input)
  };

  it('is a tool that the user confirms and the setting switches', () => {
    expect(tool.name).toBe('run_tool_script');
    expect(tool.approval).toBe('always');
    expect(tool.sideEffect).toBe(false);
    expect(tool.available?.()).toBe(true);
    const off = createScriptTools({ enabled: () => false })[0]!;
    expect(off.available?.()).toBe(false);
  });

  it('runs the program through the tools of the agent', async () => {
    const result = await tool.execute({ code: 'return await tools.read_file({ path: "a" });' }, ctx);
    expect(result.isError).toBe(false);
    expect(result.content).toBe(JSON.stringify({ name: 'read_file', input: { path: 'a' } }));
  });

  it('refuses an empty program and a context without tools', async () => {
    const empty = await tool.execute({ code: '  ' }, ctx);
    expect(empty.isError).toBe(true);
    expect(empty.content).toContain('the code is empty');
    const alone = await tool.execute({ code: 'return 1;' }, { ...ctx, callTool: undefined });
    expect(alone.isError).toBe(true);
    expect(alone.content).toContain('not available here');
  });
});
