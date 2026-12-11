import { STRINGS } from '../../strings';
import { IconList, IconTerminal } from '../../icons';
import { firstLine, text } from '../toolCardHelpers';
import type { Describer } from './table';

// The background processes: commands that keep running after the turn. They
// live apart from the table so the table stays under the limit of the size
// of a file.
export const BACKGROUND_DESCRIBERS: Record<string, Describer> = {
  run_background: ({ input }) => ({
    icon: <IconTerminal />,
    title: STRINGS.toolBackgroundRun,
    summary: text(input['command'])
  }),
  background_list: ({ content }) => ({
    icon: <IconList />,
    title: STRINGS.toolBackgroundList,
    summary: firstLine(content)
  }),
  background_output: ({ input }) => ({
    icon: <IconTerminal />,
    title: STRINGS.toolBackgroundOutput + ' ' + text(input['pid']),
    summary: ''
  }),
  background_stop: ({ input }) => ({
    icon: <IconTerminal />,
    title: STRINGS.toolBackgroundStop,
    summary: 'pid ' + text(input['pid'])
  })
};
