import { IconGit } from '../../icons';
import { STRINGS } from '../../strings';
import { countLines, firstLine, pushTarget, text } from '../toolCardHelpers';
import type { Describer } from './table';

// The tools of git: the card names the ref, the branch or the folder the
// action works with. They live apart from the table so the table stays
// under the limit of the size of a file.
export const GIT_DESCRIBERS: Record<string, Describer> = {
  git_status: ({ content }) => {
    return {
      icon: <IconGit />,
      title: STRINGS.toolGitStatus,
      summary: firstLine(content)
    };
  },
  git_diff: ({ input, content }) => {
    const staged = input['staged'] === true;
    return {
      icon: <IconGit />,
      title:
        STRINGS.toolGitDiff + (staged ? ' (' + STRINGS.toolGitStaged + ')' : ''),
      summary: countLines(content) + ' ' + STRINGS.toolLines
    };
  },
  git_log: ({ content }) => {
    return {
      icon: <IconGit />,
      title: STRINGS.toolGitLog,
      summary: countLines(content) + ' ' + STRINGS.toolGitCommits
    };
  },
  git_show: ({ input, content }) => {
    return {
      icon: <IconGit />,
      title: STRINGS.toolGitShow + ' ' + text(input['ref']),
      summary: firstLine(content)
    };
  },
  git_merge: ({ input, content }) => {
    return {
      icon: <IconGit />,
      title: STRINGS.toolGitMerge + ' ' + text(input['branch']),
      summary: firstLine(content)
    };
  },
  git_tag: ({ input, content }) => {
    return {
      icon: <IconGit />,
      title: STRINGS.toolGitTag + ' ' + text(input['name']),
      summary: firstLine(content)
    };
  },
  git_tag_delete: ({ input, content }) => {
    return {
      icon: <IconGit />,
      title: STRINGS.toolGitTagDelete + ' ' + text(input['name']),
      summary: firstLine(content)
    };
  },
  git_branch: ({ content }) => {
    return {
      icon: <IconGit />,
      title: STRINGS.toolGitBranch,
      summary: countLines(content) + ' ' + STRINGS.toolGitBranches
    };
  },
  git_blame: ({ paths, content }) => {
    return {
      icon: <IconGit />,
      title: STRINGS.toolGitBlame + ' ' + (paths[0] ?? ''),
      summary: countLines(content) + ' ' + STRINGS.toolLines
    };
  },
  git_stage: ({ paths, content }) => {
    const title =
      paths.length > 1
        ? STRINGS.toolGitStage + ' ' + paths.length + ' ' + STRINGS.toolFiles
        : STRINGS.toolGitStage + ' ' + (paths[0] ?? '');
    return {
      icon: <IconGit />,
      title,
      summary: firstLine(content)
    };
  },
  git_commit: ({ content }) => {
    return {
      icon: <IconGit />,
      title: STRINGS.toolGitCommit,
      summary: firstLine(content)
    };
  },
  git_branch_create: ({ input, content }) => {
    return {
      icon: <IconGit />,
      title: STRINGS.toolGitBranchCreate + ' ' + text(input['name']),
      summary: firstLine(content)
    };
  },
  git_checkout: ({ input, content }) => {
    return {
      icon: <IconGit />,
      title: STRINGS.toolGitCheckout + ' ' + text(input['ref']),
      summary: firstLine(content)
    };
  },
  git_push: ({ input, content }) => {
    return {
      icon: <IconGit />,
      title: STRINGS.toolGitPush + ' ' + pushTarget(input),
      summary: firstLine(content)
    };
  },
  git_worktree_list: ({ content }) => {
    return {
      icon: <IconGit />,
      title: STRINGS.toolGitWorktrees,
      summary: countLines(content) + ' ' + STRINGS.toolGitWorktreeCount
    };
  },
  git_worktree_add: ({ paths, content }) => {
    return {
      icon: <IconGit />,
      title: STRINGS.toolGitWorktreeAdd + ' ' + (paths[0] ?? ''),
      summary: firstLine(content)
    };
  },
  git_worktree_remove: ({ paths, content }) => {
    return {
      icon: <IconGit />,
      title: STRINGS.toolGitWorktreeRemove + ' ' + (paths[0] ?? ''),
      summary: firstLine(content)
    };
  }
};
