import type { ReactNode } from 'react';
import type { UiToolCall } from '../../../protocol';
import { STRINGS } from '../../strings';
import { todoItems } from '../../todoItems';
import { countLines, firstLine, readRange, text } from '../toolCardHelpers';
import { BACKGROUND_DESCRIBERS } from './background';
import { GIT_DESCRIBERS } from './git';
import { INSPECT_DESCRIBERS } from './inspect';
import {
  IconCheck,
  IconDelete,
  IconEdit,
  IconGlobe,
  IconList,
  IconModel,
  IconQuestion,
  IconRead,
  IconSearch,
  IconTerminal,
  IconWrite,
} from '../../icons';

export interface ToolView {
  icon: ReactNode;
  title: string;
  summary: string;
}

// One describer for every tool of the panel: the name of the tool picks
// the row, a new tool is one row of this table and not another branch of
// a long chain of if.
export interface DescriberContext {
  tool: UiToolCall;
  input: Record<string, unknown>;
  paths: string[];
  content: string | undefined;
  folded: boolean;
}

export type Describer = (ctx: DescriberContext) => ToolView;

// The REPL of node and the REPL of python are the same card, only the
// name of the language differs. Both rows point at one describer.
const REPL_TITLES: Record<string, string> = {
  repl_node: STRINGS.toolReplNode,
  repl_python: STRINGS.toolReplPython
};

const replDescriber: Describer = ({ tool, content }) => ({
  icon: <IconTerminal />,
  // An unknown REPL keeps its own name: the card must not call a language
  // that it does not know.
  title: REPL_TITLES[tool.name] ?? tool.name,
  summary: firstLine(content)
});

// A program that calls the tools is the same card: the code and what it
// printed.
const scriptDescriber: Describer = ({ content }) => ({
  icon: <IconTerminal />,
  title: STRINGS.toolRunToolScript,
  summary: firstLine(content)
});

// The questions of the agent: the card names the first one.
const askDescriber: Describer = ({ input }) => {
  const questions = input['questions'];
  const first = Array.isArray(questions) ? questions[0] : undefined;
  const question =
    typeof first === 'object' && first !== null
      ? (first as Record<string, unknown>)['question']
      : undefined;
  return {
    icon: <IconQuestion />,
    title: STRINGS.toolAskUser,
    summary: typeof question === 'string' ? question : ''
  };
};

// The names of the tools the panel knows. A tool without a row here falls
// to the generic card, so the list is worth checking against the tools of
// the extension.
export function describerNames(): string[] {
  return Object.keys(DESCRIBERS);
}

export const DESCRIBERS: Record<string, Describer> = {
  // The range of a read stands in the title, the reader sees which lines
  // the agent has taken.
  read_file: ({ input, paths, content }) => {
    const range = readRange(input);
    const suffix = range.length > 0 ? ' ' + range : '';
    const title =
      paths.length > 1
        ? STRINGS.toolRead + ' ' + paths.length + ' ' + STRINGS.toolFiles + suffix
        : STRINGS.toolRead + ' ' + (paths[0] ?? '') + suffix;
    return {
      icon: <IconRead />,
      title,
      summary: countLines(content) + ' ' + STRINGS.toolLines
    };
  },
  write_file: ({ paths, content }) => {
    return {
      icon: <IconWrite />,
      title: STRINGS.toolWrite + ' ' + (paths[0] ?? ''),
      summary: firstLine(content)
    };
  },
  edit_file: ({ paths, content }) => {
    return {
      icon: <IconEdit />,
      title: STRINGS.toolEdit + ' ' + (paths[0] ?? ''),
      summary: firstLine(content)
    };
  },
  delete_files: ({ paths, content }) => {
    const title =
      paths.length > 1
        ? STRINGS.toolDelete + ' ' + paths.length + ' ' + STRINGS.toolFiles
        : STRINGS.toolDelete + ' ' + (paths[0] ?? '');
    return {
      icon: <IconDelete />,
      title,
      summary: firstLine(content)
    };
  },
  search_code: ({ input, content }) => {
    // The patterns replace the query, the card names them as they are.
    const many = input['patterns'];
    const patterns = Array.isArray(many)
      ? many.filter((item): item is string => typeof item === 'string')
      : [];
    const shown = patterns.length > 0 ? patterns.join(' ') : text(input['query']);
    const noMatch = (content ?? '').startsWith('No matches');
    return {
      icon: <IconSearch />,
      title: STRINGS.toolSearch + ' "' + shown + '"',
      summary: noMatch ? '0 ' + STRINGS.toolMatches : countLines(content) + ' ' + STRINGS.toolMatches
    };
  },
  list_files: ({ input, content }) => {
    const folder =
      (Array.isArray(input['paths']) ? input['paths'].map(String).join(', ') : text(input['path']) || '.') +
      (typeof input['glob'] === 'string' && input['glob'] ? ' ' + input['glob'] : '');
    return {
      icon: <IconList />,
      title: STRINGS.toolList + ' ' + folder,
      summary: countLines(content) + ' ' + STRINGS.toolEntries
    };
  },
  run_terminal: ({ input, content, folded }) => {
    const command = text(input['command']);
    const failed = /exit code (\d+)/.exec(content ?? '');
    return {
      icon: <IconTerminal />,
      // The command stands in the terminal block. The header repeats it
      // only while the card is folded and the block is hidden.
      title: folded ? STRINGS.toolTerminal + ' ' + command : STRINGS.toolTerminal,
      // The output speaks for itself, the summary keeps only the failure.
      summary: failed ? STRINGS.toolExitCode + ' ' + failed[1] : ''
    };
  },
  ...BACKGROUND_DESCRIBERS,
  ...GIT_DESCRIBERS,
  tasks_read: ({ content }) => {
    return {
      icon: <IconList />,
      title: STRINGS.toolTasksRead,
      summary: countLines(content) + ' ' + STRINGS.toolLines
    };
  },
  tasks_update: ({ input, content }) => {
    const action = text(input['action']);
    return {
      icon: <IconList />,
      title:
        STRINGS.toolTasksUpdate +
        (action.length > 0 ? ' (' + action + ')' : ''),
      summary: firstLine(content)
    };
  },
  repl_node: replDescriber,
  repl_python: replDescriber,
  run_tool_script: scriptDescriber,
  ask_user: askDescriber,
  container_list: ({ content }) => {
    return {
      icon: <IconList />,
      title: STRINGS.toolContainers,
      summary: countLines(content) + ' ' + STRINGS.toolEntries
    };
  },
  container_logs: ({ input, content }) => {
    return {
      icon: <IconTerminal />,
      title: STRINGS.toolContainerLogs + ' ' + text(input['name']),
      summary: firstLine(content)
    };
  },
  container_run: ({ input, content }) => {
    return {
      icon: <IconTerminal />,
      title: STRINGS.toolContainerRun + ' ' + text(input['image']),
      summary: firstLine(content)
    };
  },
  container_stop: ({ input, content }) => {
    return {
      icon: <IconTerminal />,
      title: STRINGS.toolContainerStop + ' ' + text(input['name']),
      summary: firstLine(content)
    };
  },
  container_exec: ({ input, content }) => {
    return {
      icon: <IconTerminal />,
      title: STRINGS.toolContainerExec + ' ' + text(input['name']),
      summary: firstLine(content)
    };
  },
  run_cmd: ({ input, content, folded }) => {
    const command = text(input['command']);
    const failed = /exit code (\d+)/.exec(content ?? '');
    return {
      icon: <IconTerminal />,
      title: folded ? STRINGS.toolCmd + ' ' + command : STRINGS.toolCmd,
      summary: failed ? STRINGS.toolExitCode + ' ' + failed[1] : ''
    };
  },
  task: ({ tool, content, folded }) => {
    const description = text(tool.input['description']);
    const role = text(tool.input['role']);
    return {
      icon: <IconModel />,
      title:
        STRINGS.toolTask +
        (description.length > 0 ? ' ' + description : '') +
        (role.length > 0 ? ' (' + role + ')' : ''),
      // An open card shows the answer of the child right under the title,
      // the summary would print it twice.
      summary: folded || tool.isError ? firstLine(content) : ''
    };
  },
  todo_write: ({ tool, input, content }) => {
    const todos = todoItems(input['todos']);
    const done = todos.filter((item) => item.status === 'completed').length;
    return {
      icon: <IconList />,
      title: STRINGS.toolTodo,
      summary: tool.isError
        ? firstLine(content)
        : done + '/' + todos.length + ' ' + STRINGS.toolTodoDone
    };
  },
  read_skill: ({ input }) => {
    const file = text(input['file']);
    return {
      icon: <IconRead />,
      title: STRINGS.toolReadSkill + ' ' + text(input['name']) + (file ? ' ' + file : ''),
      summary: ''
    };
  },
  web_search: ({ input }) => {
    return { icon: <IconSearch />, title: STRINGS.toolWebSearch + ' ' + text(input['query']), summary: '' };
  },
  web_fetch: ({ input }) => {
    return { icon: <IconGlobe />, title: STRINGS.toolWebFetch + ' ' + text(input['url']), summary: '' };
  },
  understand_image: ({ input }) => {
    return { icon: <IconRead />, title: STRINGS.toolUnderstandImage + ' ' + text(input['image']), summary: '' };
  },
  note_write: ({ input }) => ({
    icon: <IconWrite />,
    title: (text(input['content']).length > 0 ? STRINGS.toolNoteWrite : STRINGS.toolNoteDelete) + ' ' + text(input['key']),
    summary: ''
  }),
  note_read: ({ input }) => ({
    icon: <IconRead />,
    title: STRINGS.toolNoteRead + ' ' + (Array.isArray(input['keys']) ? input['keys'].map(String).join(', ') : ''),
    summary: ''
  }),
  note_search: ({ input }) => ({ icon: <IconSearch />, title: STRINGS.toolNoteSearch + ' ' + text(input['query']), summary: '' }),
  ...INSPECT_DESCRIBERS,
  read_symbol: ({ input }) => ({
    icon: <IconRead />,
    title:
      STRINGS.toolReadSymbol + ' ' + text(input['path']) + ' ' +
      (Array.isArray(input['names']) ? input['names'].map(String).join(', ') : ''),
    summary: ''
  }),
  get_goal: ({}) => {
    return { icon: <IconCheck />, title: STRINGS.toolGetGoal, summary: '' };
  },
  update_goal: ({ tool, input, content, folded }) => {
    const status = text(input['status']);
    return {
      icon: <IconCheck />,
      title:
        status === 'complete'
          ? STRINGS.toolGoalComplete
          : status === 'blocked'
            ? STRINGS.toolGoalBlocked
            : STRINGS.toolUpdateGoal,
      // The result speaks to the model, the reader gets the note. An open
      // card shows the whole note in its body, the summary would repeat it.
      summary: tool.isError
        ? firstLine(content)
        : folded
          ? firstLine(text(input['note']))
          : ''
    };
  },
};
