import { describe, expect, it, vi } from 'vitest';
import { createAskTools, parseQuestions, renderAnswers } from '../../src/tools/ask';
import type { AskQuestion, ToolContext } from '../../src/tools/types';

function context(ask?: ToolContext['ask']): ToolContext {
  return {
    workspaceRoot: '/tmp/root',
    signal: new AbortController().signal,
    logger: { info: () => undefined, error: () => undefined },
    ...(ask ? { ask } : {})
  };
}

const tool = createAskTools()[0]!;

describe('the questions of ask_user', () => {
  it('keeps the text and the options of every question', () => {
    const parsed = parseQuestions([
      { question: ' Which database? ', options: ['PostgreSQL', '', 3, 'SQLite'] },
      { question: 'Which port?' }
    ]);
    expect(parsed).toEqual([
      { question: 'Which database?', options: ['PostgreSQL', 'SQLite'] },
      { question: 'Which port?' }
    ]);
  });

  it('refuses a list that is empty or too long, a question without a text and too many options', () => {
    expect(parseQuestions([])).toBe('questions must be a list with at least one question');
    expect(parseQuestions('Which database?')).toBe('questions must be a list with at least one question');
    const many = Array.from({ length: 6 }, (_, index) => ({ question: 'Q' + index }));
    expect(parseQuestions(many)).toBe('one call takes at most 5 questions');
    expect(parseQuestions([{ options: ['yes'] }])).toBe('every question needs a text');
    expect(parseQuestions([{ question: 'Which port?', options: ['80', '443', '3000', '8080', '8443', '9000'] }])).toBe(
      'a question takes at most 5 options'
    );
  });

  it('answers with the question and the answer of every question', () => {
    const questions: AskQuestion[] = [{ question: 'Which database?' }, { question: 'Which port?' }];
    expect(renderAnswers(questions, ['PostgreSQL', '  '])).toBe(
      'Q: Which database?\nA: PostgreSQL\nQ: Which port?\nA: (no answer)'
    );
    // An answer nobody sent is an unanswered question too.
    expect(renderAnswers(questions, ['PostgreSQL'])).toContain('Q: Which port?\nA: (no answer)');
  });
});

describe('ask_user', () => {
  it('is a tool that reads and asks', () => {
    expect(tool.name).toBe('ask_user');
    expect(tool.approval).toBe('never');
    expect(tool.sideEffect).toBe(false);
  });

  it('shows the questions and answers with the words of the reader', async () => {
    const ask = vi.fn(async () => ['PostgreSQL', '']);
    const result = await tool.execute(
      { questions: [{ question: 'Which database?', options: ['PostgreSQL'] }, { question: 'Which port?' }] },
      context(ask)
    );
    expect(ask).toHaveBeenCalledWith([
      { question: 'Which database?', options: ['PostgreSQL'] },
      { question: 'Which port?' }
    ]);
    expect(result).toEqual({
      content: 'Q: Which database?\nA: PostgreSQL\nQ: Which port?\nA: (no answer)'
    });
  });

  it('refuses questions it cannot show', async () => {
    const ask = vi.fn(async () => []);
    const result = await tool.execute({ questions: [] }, context(ask));
    expect(result.isError).toBe(true);
    expect(result.content).toBe('ask_user failed: questions must be a list with at least one question.');
    expect(ask).not.toHaveBeenCalled();
  });

  it('says so when the turn was stopped before the answers', async () => {
    const result = await tool.execute({ questions: [{ question: 'Which port?' }] }, context(async () => undefined));
    expect(result).toEqual({ content: 'The user stopped the turn without answering.', isError: true });
  });

  it('is not for a sub-agent', async () => {
    const result = await tool.execute({ questions: [{ question: 'Which port?' }] }, context());
    expect(result.isError).toBe(true);
    expect(result.content).toContain('a sub-agent cannot ask the user');
  });
});
