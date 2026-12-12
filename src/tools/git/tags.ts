import type { ToolEntry } from '../types';
import { runGit } from '../../git/cli';
import {
  checkRef,
  commandFailure,
  DIRECTORY_PROPERTY,
  END_OF_OPTIONS,
  failure,
  openRepository,
  runGitWithSeparator
} from './common';

// The tools of the tag: one creates a tag on a commit, the other deletes a
// tag of the local repository. They live apart from the other writing tools
// so that every file stays under the limit of the size.

const gitTag: ToolEntry = {
  name: 'git_tag',
  description:
    'Create a tag on a commit, a mark of a release. A tag with a message is an annotated tag, a tag without a message is a light one. The tag names a version of the project, for example 1.2.0.',
  approval: 'always',
  sideEffect: true,
  inputSchema: {
    type: 'object',
    properties: {
      name: { type: 'string', description: 'The name of the tag, for example 1.2.0.' },
      message: { type: 'string', description: 'The message of the tag, it makes the tag annotated.' },
      ref: {
        type: 'string',
        description: 'The commit or the branch to tag, the current HEAD by default.'
      },
      force: {
        type: 'boolean',
        description: 'Move the tag to the commit when it exists already.'
      },
      directory: DIRECTORY_PROPERTY
    },
    required: ['name']
  },
  async execute(input, ctx) {
    const opened = await openRepository(ctx.workspaceRoot, input);
    if (!opened.ok) {
      return failure(opened.error);
    }
    const repository = opened.repository;
    const name = String(input['name'] ?? '').trim();
    if (name.length === 0) {
      return failure('git_tag failed: name must not be empty');
    }
    const nameProblem = checkRef(name, 'git_tag');
    if (nameProblem) {
      return failure(nameProblem);
    }
    const ref = String(input['ref'] ?? '').trim();
    const refProblem = checkRef(ref, 'git_tag');
    if (refProblem) {
      return failure(refProblem);
    }
    const message = String(input['message'] ?? '').trim();
    const args = ['tag'];
    if (message.length > 0) {
      args.push('-a', name, '-m', message);
    } else {
      args.push(name);
    }
    if (input['force'] === true) {
      args.push('--force');
    }
    if (ref.length > 0) {
      // The separator goes before the ref, the ref of the model cannot be
      // read as an option of the tag.
      args.push(END_OF_OPTIONS, ref);
    }
    const result = await runGitWithSeparator(repository.base, args, {
      signal: ctx.signal
    });
    if (result.code !== 0) {
      return commandFailure(result);
    }
    return {
      content:
        'created the tag ' +
        name +
        (ref.length > 0 ? ' on ' + ref : '') +
        (message.length > 0 ? '' : ' (a light tag)')
    };
  }
};

const gitTagDelete: ToolEntry = {
  name: 'git_tag_delete',
  description:
    'Delete a tag of the local repository. The commit the tag pointed to stays, only the name of the tag goes, and the tag of the remote is not touched. A tag that does not exist is a refusal.',
  approval: 'always',
  sideEffect: true,
  inputSchema: {
    type: 'object',
    properties: {
      name: { type: 'string', description: 'The name of the tag to delete.' },
      directory: DIRECTORY_PROPERTY
    },
    required: ['name']
  },
  async execute(input, ctx) {
    const opened = await openRepository(ctx.workspaceRoot, input);
    if (!opened.ok) {
      return failure(opened.error);
    }
    const repository = opened.repository;
    const name = String(input['name'] ?? '').trim();
    if (name.length === 0) {
      return failure('git_tag_delete failed: name must not be empty');
    }
    const nameProblem = checkRef(name, 'git_tag_delete');
    if (nameProblem) {
      return failure(nameProblem);
    }
    // The check of the name is the wall here: a name with a dash never
    // reaches git, so it cannot be read as an option of the command.
    const result = await runGit(repository.base, ['tag', '--delete', name], {
      signal: ctx.signal
    });
    if (result.code !== 0) {
      return commandFailure(result);
    }
    // Git names the commit the tag pointed to, the model has to know what
    // lost its name.
    const line = result.stdout.trim();
    return { content: line.length > 0 ? line : 'deleted the tag ' + name };
  }
};

export function gitTagTools(): ToolEntry[] {
  return [gitTag, gitTagDelete];
}
