import { execFile } from 'node:child_process';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { createGitTools } from '../../src/tools/git';
import { redactUrlCredentials } from '../../src/tools/git/push';

const run = promisify(execFile);

function makeContext(root: string) {
  return {
    workspaceRoot: root,
    signal: new AbortController().signal,
    logger: { info: () => undefined, error: () => undefined }
  };
}

async function git(root: string, ...args: string[]): Promise<string> {
  const result = await run('git', ['-C', root, ...args], { windowsHide: true });
  return result.stdout;
}

// A repository with one commit and a bare repository as its remote origin.
async function makeRepo(): Promise<{ root: string; remote: string }> {
  const root = await mkdtemp(join(tmpdir(), 'mm-git-push-'));
  const remote = await mkdtemp(join(tmpdir(), 'mm-git-remote-'));
  await git(remote, 'init', '--bare');
  await git(root, 'init');
  await git(root, 'config', 'user.email', 'agent@example.com');
  await git(root, 'config', 'user.name', 'Agent');
  await git(root, 'config', 'commit.gpgsign', 'false');
  await writeFile(join(root, 'app.ts'), 'const a = 1;\n', 'utf8');
  await git(root, 'add', 'app.ts');
  await git(root, 'commit', '-m', 'feat: first commit');
  await git(root, 'remote', 'add', 'origin', remote);
  return { root, remote };
}

async function commit(root: string, name: string, message: string): Promise<void> {
  await writeFile(join(root, name), 'const b = 2;\n', 'utf8');
  await git(root, 'add', name);
  await git(root, 'commit', '-m', message);
}

function tool(name: string) {
  const entry = createGitTools().find((item) => item.name === name);
  if (!entry) {
    throw new Error('no tool ' + name);
  }
  return entry;
}

function push() {
  return tool('git_push');
}

async function currentBranch(root: string): Promise<string> {
  return (await git(root, 'rev-parse', '--abbrev-ref', 'HEAD')).trim();
}

describe('the push of git', () => {
  it('keeps the push behind the confirmation of the reader', () => {
    expect(push().sideEffect).toBe(true);
    expect(push().approval).toBe('always');
  });

  it('pushes the current branch to origin', async () => {
    const { root, remote } = await makeRepo();
    const branch = await currentBranch(root);
    const head = (await git(root, 'rev-parse', 'HEAD')).trim();
    const result = await push().execute({}, makeContext(root));
    expect(result.isError).toBeFalsy();
    expect(result.content).toContain('pushed ' + branch + ' to origin');
    expect((await git(remote, 'rev-parse', branch)).trim()).toBe(head);
  });

  it('pushes a tag alone, then a named branch with the tag', async () => {
    const { root, remote } = await makeRepo();
    const branch = await currentBranch(root);
    await git(root, 'tag', 'v1.0.0');
    const alone = await push().execute({ tag: 'v1.0.0' }, makeContext(root));
    expect(alone.isError).toBeFalsy();
    expect(alone.content).toContain('pushed tag v1.0.0 to origin');
    expect((await git(remote, 'rev-parse', 'v1.0.0')).trim()).toBe(
      (await git(root, 'rev-parse', 'v1.0.0')).trim()
    );
    await expect(git(remote, 'rev-parse', branch)).rejects.toThrow();
    const both = await push().execute({ branch, tag: 'v1.0.0' }, makeContext(root));
    expect(both.isError).toBeFalsy();
    expect(both.content).toContain('pushed ' + branch + ' and tag v1.0.0 to origin');
    expect((await git(remote, 'rev-parse', branch)).trim()).toBe(
      (await git(root, 'rev-parse', 'HEAD')).trim()
    );
  });

  it('sets the upstream of a branch that is new on the remote', async () => {
    const { root } = await makeRepo();
    await git(root, 'checkout', '-b', 'feature');
    const result = await push().execute({ branch: 'feature', set_upstream: true }, makeContext(root));
    expect(result.isError).toBeFalsy();
    const upstream = await git(root, 'rev-parse', '--abbrev-ref', 'feature@{upstream}');
    expect(upstream.trim()).toBe('origin/feature');
  });

  it('refuses a remote that is not configured and a ref that is not a name', async () => {
    const { root } = await makeRepo();
    const unknown = await push().execute({ remote: 'fork' }, makeContext(root));
    expect(unknown.isError).toBe(true);
    expect(unknown.content).toContain('unknown remote "fork"');
    const dash = await push().execute({ branch: '--force' }, makeContext(root));
    expect(dash.isError).toBe(true);
    expect(dash.content).toContain('dash');
    for (const ref of ['main:other', 'main~1', '+main']) {
      const result = await push().execute({ branch: ref }, makeContext(root));
      expect(result.isError).toBe(true);
      expect(result.content).toContain('not the name of a branch');
    }
    const upstream = await push().execute({ tag: 'v1.0.0', set_upstream: true }, makeContext(root));
    expect(upstream.isError).toBe(true);
    expect(upstream.content).toContain('set_upstream needs a branch');
  });

  it('does not rewrite the history of the remote', async () => {
    const { root, remote } = await makeRepo();
    const other = await mkdtemp(join(tmpdir(), 'mm-git-other-'));
    await run('git', ['clone', remote, other], { windowsHide: true });
    await git(other, 'config', 'user.email', 'other@example.com');
    await git(other, 'config', 'user.name', 'Other');
    await commit(other, 'other.ts', 'feat: other commit');
    await git(other, 'push', 'origin', 'HEAD');
    await commit(root, 'local.ts', 'feat: local commit');
    const before = (await git(remote, 'rev-parse', 'HEAD')).trim();
    const result = await push().execute({}, makeContext(root));
    expect(result.isError).toBe(true);
    expect((await git(remote, 'rev-parse', 'HEAD')).trim()).toBe(before);
  });

  it('cuts the token out of the URL of the remote', () => {
    const output = 'To https://user:token@github.com/owner/repo.git\n   abc..def  main -> main';
    expect(redactUrlCredentials(output)).toBe(
      'To https://github.com/owner/repo.git\n   abc..def  main -> main'
    );
  });
});
