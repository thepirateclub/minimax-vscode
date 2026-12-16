import type { ToolEntry } from '../types';
import { runGit } from '../../git/cli';
import {
  checkRef,
  commandFailure,
  DIRECTORY_PROPERTY,
  failure,
  openRepository
} from './common';

// A push talks to a remote, the network can be slow.
const PUSH_TIMEOUT_MS = 120_000;

// The name of a branch or of a tag that the push sends. The tool puts the
// name after `refs/heads/` and after `refs/tags/`, so a name with a colon, a
// tilde or a star would change the refspec itself.
function pushRefProblem(ref: string): string | undefined {
  if (ref.length === 0) {
    return undefined;
  }
  const problem = checkRef(ref, 'git_push');
  if (problem) {
    return problem;
  }
  const plain = /^[A-Za-z0-9._\/-]+$/.test(ref) && !ref.includes('..') && !ref.includes('//');
  const edge = ref.startsWith('/') || ref.endsWith('/') || ref.endsWith('.');
  if (!plain || edge) {
    return 'git_push failed: "' + ref + '" is not the name of a branch or of a tag';
  }
  return undefined;
}

// The output of a push names the URL of the remote, and a URL may hold a
// token. Nobody who reads the answer needs it.
export function redactUrlCredentials(output: string): string {
  return output.replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/gi, '$1');
}

// The push sends the work to a remote, so it asks every time and only pushes
// a fast forward. A push that rewrites the remote (force, delete) has no
// parameter here: the shell asks for it every time.
const gitPush: ToolEntry = {
  name: 'git_push',
  description:
    'Push the current branch, a named branch or a tag to a remote of the repository. The remote has to be configured, origin by default. The push is a fast forward: it never rewrites the history of the remote and never deletes a branch there. A push with a tag alone sends the tag only.',
  approval: 'always',
  sideEffect: true,
  inputSchema: {
    type: 'object',
    properties: {
      remote: {
        type: 'string',
        description: 'The name of a configured remote, origin by default.'
      },
      branch: {
        type: 'string',
        description:
          'The branch to push, the current branch by default. A tag alone goes without a branch.'
      },
      tag: {
        type: 'string',
        description: 'The tag to push, alone or along with the branch.'
      },
      set_upstream: {
        type: 'boolean',
        description:
          'Make the remote branch the upstream of the local one, for a branch that is new on the remote.'
      },
      directory: DIRECTORY_PROPERTY
    }
  },
  async execute(input, ctx) {
    const opened = await openRepository(ctx.workspaceRoot, input);
    if (!opened.ok) {
      return failure(opened.error);
    }
    const repository = opened.repository;
    const options = { signal: ctx.signal };
    const remote = String(input['remote'] ?? '').trim() || 'origin';
    const remotes = await runGit(repository.base, ['remote'], options);
    const known =
      remotes.code === 0
        ? remotes.stdout
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter((line) => line.length > 0)
        : [];
    if (!known.includes(remote)) {
      const list = known.length > 0 ? known.join(', ') : 'none';
      return failure(
        'git_push failed: unknown remote "' + remote + '", the configured remotes are: ' + list
      );
    }
    const branch = String(input['branch'] ?? '').trim();
    const tag = String(input['tag'] ?? '').trim();
    const problem = pushRefProblem(branch) ?? pushRefProblem(tag);
    if (problem) {
      return failure(problem);
    }
    let target = branch;
    if (target.length === 0 && tag.length === 0) {
      const head = await runGit(repository.base, ['rev-parse', '--abbrev-ref', 'HEAD'], options);
      target = head.code === 0 ? head.stdout.trim() : '';
      if (target.length === 0 || target === 'HEAD') {
        return failure('git_push failed: no branch is checked out, give the branch to push');
      }
    }
    if (input['set_upstream'] === true && target.length === 0) {
      return failure('git_push failed: set_upstream needs a branch, a tag alone has no upstream');
    }
    // The name of the remote branch never comes from the model: the branch
    // keeps its name on the remote.
    const refspecs: string[] = [];
    if (target.length > 0) {
      refspecs.push('refs/heads/' + target + ':refs/heads/' + target);
    }
    if (tag.length > 0) {
      refspecs.push('refs/tags/' + tag + ':refs/tags/' + tag);
    }
    const args = ['push'];
    if (input['set_upstream'] === true) {
      args.push('--set-upstream');
    }
    // The separator goes before the remote, the remote of the model cannot
    // be read as an option of the push.
    args.push('--', remote, ...refspecs);
    const result = await runGit(repository.base, args, {
      signal: ctx.signal,
      timeoutMs: PUSH_TIMEOUT_MS
    });
    if (result.code !== 0) {
      return failure(redactUrlCredentials(commandFailure(result).content));
    }
    const names = [target, tag.length > 0 ? 'tag ' + tag : ''].filter((name) => name.length > 0);
    const summary = redactUrlCredentials(result.stderr.trim() || result.stdout.trim());
    const content = 'pushed ' + names.join(' and ') + ' to ' + remote;
    return { content: summary.length > 0 ? content + '\n' + summary : content };
  }
};

export function gitPushTools(): ToolEntry[] {
  return [gitPush];
}
