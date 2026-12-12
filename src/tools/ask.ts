import type { AskQuestion, ToolEntry } from './types';

const MAX_QUESTIONS = 5;
const MAX_OPTIONS = 5;
const MAX_ANSWER_CHARS = 4_000;

const DESCRIPTION = [
  'Ask the user a list of questions and wait for the answers.',
  'Use it when the request is ambiguous and the answer changes what you do next; do not ask in plain text what this tool can ask.',
  'The questions are shown one after another, the user may write an answer of his own and may leave a question unanswered.',
  'It answers with the question and the answer of every question.'
].join(' ');

// The questions of a call: a list of at least one and at most five
// questions, a question takes at most five options.
export function parseQuestions(value: unknown): AskQuestion[] | string {
  if (!Array.isArray(value) || value.length === 0) {
    return 'questions must be a list with at least one question';
  }
  if (value.length > MAX_QUESTIONS) {
    return 'one call takes at most ' + MAX_QUESTIONS + ' questions';
  }
  const questions: AskQuestion[] = [];
  for (const item of value) {
    const record = typeof item === 'object' && item !== null ? (item as Record<string, unknown>) : {};
    const question = typeof record['question'] === 'string' ? record['question'].trim() : '';
    if (question.length === 0) {
      return 'every question needs a text';
    }
    const raw = record['options'];
    const options = Array.isArray(raw)
      ? raw.filter((option): option is string => typeof option === 'string' && option.trim().length > 0)
      : [];
    if (options.length > MAX_OPTIONS) {
      return 'a question takes at most ' + MAX_OPTIONS + ' options';
    }
    questions.push(options.length > 0 ? { question, options } : { question });
  }
  return questions;
}

export function renderAnswers(questions: AskQuestion[], answers: string[]): string {
  return questions
    .map((item, index) => {
      const answer = (answers[index] ?? '').trim().slice(0, MAX_ANSWER_CHARS);
      return 'Q: ' + item.question + '\nA: ' + (answer.length > 0 ? answer : '(no answer)');
    })
    .join('\n');
}

// The tool of the questions. It waits for the reader, so it belongs only
// to the main agent: a sub-agent has no way to ask and gets a refusal.
export function createAskTools(): ToolEntry[] {
  return [
    {
      name: 'ask_user',
      description: DESCRIPTION,
      inputSchema: {
        type: 'object',
        properties: {
          questions: {
            type: 'array',
            description: 'The questions, at most 5, the user answers them one after another',
            items: {
              type: 'object',
              properties: {
                question: { type: 'string', description: 'The question, one sentence' },
                options: {
                  type: 'array',
                  description: 'Answers to choose from, at most 5, the user may write his own',
                  items: { type: 'string' }
                }
              },
              required: ['question']
            }
          }
        },
        required: ['questions']
      },
      approval: 'never',
      sideEffect: false,
      execute: async (input, ctx) => {
        if (!ctx.ask) {
          const message = 'ask_user failed: a sub-agent cannot ask the user, it returns its questions to the parent.';
          return { content: message, isError: true };
        }
        const parsed = parseQuestions(input['questions']);
        if (typeof parsed === 'string') {
          return { content: 'ask_user failed: ' + parsed + '.', isError: true };
        }
        const answers = await ctx.ask(parsed);
        if (answers === undefined) {
          return { content: 'The user stopped the turn without answering.', isError: true };
        }
        return { content: renderAnswers(parsed, answers) };
      }
    }
  ];
}
