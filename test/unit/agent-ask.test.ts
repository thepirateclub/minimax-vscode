import { describe, expect, it } from 'vitest';
import { Agent } from '../../src/agent/agent';
import { AgentSession } from '../../src/agent/session';
import type { MiniMaxClient } from '../../src/api/client';
import { createAskTools } from '../../src/tools/ask';
import { ToolRegistry } from '../../src/tools/registry';
import type { AskQuestion } from '../../src/tools/types';
import { ApprovalGate } from '../../src/ui/approvals';
import type { UiAsk } from '../../src/ui/protocol';
import { FakeClient, textResponse, toolResponse } from '../helpers/agentFixture';

const QUESTIONS: AskQuestion[] = [
  { question: 'Which database?', options: ['PostgreSQL', 'SQLite'] },
  { question: 'Which port?' }
];

function makeSession(onAsk?: (ask: UiAsk) => void): AgentSession {
  const client: MiniMaxClient = {
    async *stream() {
      // The session is asked nothing of the model in these tests.
    }
  };
  return new AgentSession({
    client,
    registry: new ToolRegistry(),
    model: 'MiniMax-M3.1-Flash',
    maxTokens: 1000,
    maxIterations: 3,
    historyLimit: 50,
    contextThreshold: 50,
    mode: 'code',
    systemPrompt: 'p',
    workspaceRoot: '/tmp/root',
    autoApprove: [],
    logger: { info: () => undefined, error: () => undefined },
    onEvent: () => undefined,
    onApproval: () => undefined,
    ...(onAsk ? { onAsk } : {})
  });
}

describe('the questions of the session', () => {
  it('shows the questions and waits for the answers', async () => {
    const asks: UiAsk[] = [];
    const session = makeSession((ask) => asks.push(ask));
    const pending = session.ask(QUESTIONS);
    expect(asks).toHaveLength(1);
    expect(asks[0]?.questions).toEqual(QUESTIONS);
    expect(asks[0]?.id).toMatch(/^ask-/);
    expect(session.answer(asks[0]!.id, ['PostgreSQL', ''])).toBe(true);
    await expect(pending).resolves.toEqual(['PostgreSQL', '']);
  });

  it('gives every call an id of its own', () => {
    const asks: UiAsk[] = [];
    const session = makeSession((ask) => asks.push(ask));
    void session.ask(QUESTIONS);
    void session.ask(QUESTIONS);
    expect(asks[0]?.id).not.toBe(asks[1]?.id);
  });

  it('leaves an answer nobody waits for', () => {
    const session = makeSession(() => undefined);
    expect(session.answer('ask-none', ['PostgreSQL'])).toBe(false);
  });

  it('answers nothing when the turn is stopped', async () => {
    const session = makeSession(() => undefined);
    const pending = session.ask(QUESTIONS);
    session.stop();
    await expect(pending).resolves.toBeUndefined();
  });

  it('asks nothing without a panel', async () => {
    const session = makeSession();
    await expect(session.ask(QUESTIONS)).resolves.toBeUndefined();
  });
});

describe('ask_user in the agent', () => {
  function makeAgent(ask: (questions: AskQuestion[]) => Promise<string[] | undefined>, asks: AskQuestion[][]) {
    const registry = new ToolRegistry();
    for (const tool of createAskTools()) {
      registry.register(tool);
    }
    return new Agent({
      client: new FakeClient([toolResponse('ask_user', { questions: QUESTIONS }), textResponse('done')]),
      registry,
      approval: new ApprovalGate({
        autoApprove: [],
        request: async () => ({ approved: true, allowForSession: false })
      }),
      model: 'MiniMax-M3.1-Flash',
      maxTokens: 32000,
      maxIterations: 5,
      effort: 'max',
      mode: 'code',
      systemPrompt: 'system',
      workspaceRoot: process.cwd(),
      logger: { info: () => undefined, error: () => undefined },
      onEvent: () => undefined,
      ask: async (questions) => {
        asks.push(questions);
        return await ask(questions);
      }
    });
  }

  async function answerOf(agent: Agent): Promise<{ text: string; isError: boolean }> {
    const result = await agent.run('go', []);
    const blocks = result.messages
      .flatMap((message) => message.content)
      .filter((block) => block.type === 'tool_result');
    const block = blocks[blocks.length - 1]!;
    const content = block.type === 'tool_result' ? block.content : '';
    return {
      text: typeof content === 'string' ? content : JSON.stringify(content),
      isError: block.type === 'tool_result' && block.is_error === true
    };
  }

  it('asks the reader and answers with his words', async () => {
    const asks: AskQuestion[][] = [];
    const agent = makeAgent(async () => ['PostgreSQL', ''], asks);
    const result = await answerOf(agent);
    expect(asks).toEqual([QUESTIONS]);
    expect(result).toEqual({
      text: 'Q: Which database?\nA: PostgreSQL\nQ: Which port?\nA: (no answer)',
      isError: false
    });
  });

  it('reports a turn that was stopped before the answers', async () => {
    const agent = makeAgent(async () => undefined, []);
    const result = await answerOf(agent);
    expect(result).toEqual({ text: 'The user stopped the turn without answering.', isError: true });
  });
});
