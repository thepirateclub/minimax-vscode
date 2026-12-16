import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createTerminalTools } from '../../src/tools/terminal';

// A command that prints its line and ends at once, and leaves a process
// behind that holds the output of the command open for a few seconds.
const HOLDER =
  'node -e "const c = require(\'child_process\').spawn(process.execPath, [\'-e\', \'setTimeout(() => {}, 6000)\'], { stdio: \'inherit\', detached: true, windowsHide: true }); c.unref(); console.log(\'held by \' + c.pid)"';

function makeContext(root: string) {
  return {
    workspaceRoot: root,
    signal: new AbortController().signal,
    logger: { info: () => undefined, error: () => undefined }
  };
}

describe('run_terminal', () => {
  it('runs the powershell syntax on windows', async () => {
    if (process.platform !== 'win32') {
      return;
    }
    const root = await mkdtemp(join(tmpdir(), 'mm-'));
    const tool = createTerminalTools().find((t) => t.name === 'run_terminal');
    const result = await tool!.execute(
      { command: 'Write-Output ("ps" + $PSVersionTable.PSVersion.Major)' },
      makeContext(root)
    );
    // The model is told the shell is powershell, the syntax it writes has
    // to work: cmd.exe would take this line for noise.
    expect(result.isError).toBeFalsy();
    expect(result.content.trim()).toMatch(/^ps\d+\n\[exit code 0\]$/);
  });

  it('captures stdout', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mm-'));
    const tool = createTerminalTools().find((t) => t.name === 'run_terminal');
    const result = await tool!.execute({ command: 'node -e "console.log(42)"' }, makeContext(root));
    expect(result.content).toContain('42');
    expect(result.isError).toBeFalsy();
  });

  it('reports a non zero exit code as an error result', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mm-'));
    const tool = createTerminalTools().find((t) => t.name === 'run_terminal');
    const result = await tool!.execute({ command: 'node -e "process.exit(3)"' }, makeContext(root));
    expect(result.isError).toBe(true);
    expect(result.content).toContain('3');
  });

  it('refuses a git command that has its own tool', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mm-'));
    const tool = createTerminalTools().find((t) => t.name === 'run_terminal');
    const result = await tool!.execute({ command: 'git status' }, makeContext(root));
    expect(result.isError).toBe(true);
    expect(result.content).toContain('git_status');
  });

  it('refuses a push that has its own tool', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mm-'));
    const tool = createTerminalTools().find((t) => t.name === 'run_terminal');
    const result = await tool!.execute({ command: 'git push origin main' }, makeContext(root));
    expect(result.isError).toBe(true);
    expect(result.content).toContain('git_push');
  });

  it('names the tool that deletes a tag', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mm-'));
    const tool = createTerminalTools().find((t) => t.name === 'run_terminal');
    const remove = await tool!.execute({ command: 'git tag -d 1.2.0' }, makeContext(root));
    expect(remove.isError).toBe(true);
    expect(remove.content).toContain('git_tag_delete');
    const create = await tool!.execute({ command: 'git tag 1.2.0' }, makeContext(root));
    expect(create.isError).toBe(true);
    expect(create.content).toContain('git_tag');
    expect(create.content).not.toContain('git_tag_delete');
  });

  it('does not wait for a process that holds the output of the command', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mm-'));
    const tool = createTerminalTools().find((t) => t.name === 'run_terminal');
    // The shell is gone, a process of the command still holds its output:
    // the answer comes without it, the turn must not stay busy.
    const result = await tool!.execute({ command: HOLDER }, makeContext(root));
    const pid = Number(/held by (\d+)/.exec(result.content)?.[1]);
    try {
      expect(result.isError).toBe(false);
      expect(result.content).toContain('[exit code 0]');
      expect(result.content).toContain('holds the output open');
    } finally {
      try {
        process.kill(pid);
      } catch {
        // The process has ended by itself already.
      }
    }
  }, 20000);

  it('refuses a git command behind another command', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mm-'));
    const tool = createTerminalTools().find((t) => t.name === 'run_terminal');
    const result = await tool!.execute({ command: 'cd sub && git log -5' }, makeContext(root));
    expect(result.isError).toBe(true);
    expect(result.content).toContain('git_log');
  });

  it('runs a git command that has no tool of its own', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mm-'));
    const tool = createTerminalTools().find((t) => t.name === 'run_terminal');
    const result = await tool!.execute({ command: 'git --version' }, makeContext(root));
    expect(result.isError).toBeFalsy();
  });

  it('runs in the workspace root', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mm-'));
    const tool = createTerminalTools().find((t) => t.name === 'run_terminal');
    const result = await tool!.execute({ command: 'node -e "console.log(process.cwd())"' }, makeContext(root));
    expect(result.content.toLowerCase()).toContain(root.slice(0, 3).toLowerCase());
  });

  it('refuses a git worktree command that has its own tool', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mm-'));
    const tool = createTerminalTools().find((t) => t.name === 'run_terminal');
    const result = await tool!.execute({ command: 'git worktree list' }, makeContext(root));
    expect(result.isError).toBe(true);
    expect(result.content).toContain('git_worktree_list');
  });

  it('refuses a git worktree add behind another command', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mm-'));
    const tool = createTerminalTools().find((t) => t.name === 'run_terminal');
    const result = await tool!.execute(
      { command: 'cd sub && git worktree add wt' },
      makeContext(root)
    );
    expect(result.isError).toBe(true);
    expect(result.content).toContain('git_worktree_add');
  });

  it('runs a git worktree command that has no tool of its own', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mm-'));
    const tool = createTerminalTools().find((t) => t.name === 'run_terminal');
    const result = await tool!.execute({ command: 'git worktree prune' }, makeContext(root));
    // The command runs in the shell, the refusal of the panel does not
    // come. The folder is not a repository, so git complains.
    expect(result.content).not.toContain('use the');
  });
});
