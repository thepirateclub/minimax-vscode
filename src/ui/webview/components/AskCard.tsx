import { useEffect, useRef, useState } from 'react';
import type { UiAsk } from '../../protocol';
import { STRINGS } from '../strings';

// The questions of the agent, one after another. The reader picks an
// option or writes an answer of his own, an empty answer skips the
// question. All the answers leave together with the last question.
export function AskCard({
  ask,
  onAnswer
}: {
  ask: UiAsk;
  onAnswer: (answers: string[]) => void;
}) {
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<string[]>([]);
  const [text, setText] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const question = ask.questions[index];
  const total = ask.questions.length;

  useEffect(() => {
    input.current?.focus();
  }, [index]);

  if (!question) {
    return null;
  }

  const submit = (answer: string): void => {
    const next = [...answers, answer];
    if (next.length >= total) {
      onAnswer(next);
      return;
    }
    setAnswers(next);
    setText('');
    setIndex(index + 1);
  };

  return (
    <div className="ask">
      <div className="ask-title">
        <span className="ask-count">
          {index + 1} / {total}
        </span>
        {question.question}
      </div>
      {answers.length > 0 ? (
        <div className="ask-answers">
          {answers.map((answer, at) => (
            <div key={at} className="ask-answer">
              <span className="ask-answer-question">{ask.questions[at]?.question}</span>
              <span className="ask-answer-text">
                {answer.length > 0 ? answer : STRINGS.askSkipped}
              </span>
            </div>
          ))}
        </div>
      ) : null}
      {question.options && question.options.length > 0 ? (
        <div className="ask-options">
          {question.options.map((option) => (
            <button key={option} className="secondary" onClick={() => submit(option)}>
              {option}
            </button>
          ))}
        </div>
      ) : null}
      <form
        className="ask-form"
        onSubmit={(event) => {
          event.preventDefault();
          submit(text);
        }}
      >
        <input
          ref={input}
          type="text"
          className="ask-input"
          value={text}
          placeholder={STRINGS.askPlaceholder}
          onChange={(event) => setText(event.target.value)}
        />
        <button type="submit">
          {index + 1 < total ? STRINGS.askNext : STRINGS.askSend}
        </button>
        <button type="button" className="secondary" onClick={() => submit('')}>
          {STRINGS.askSkip}
        </button>
      </form>
    </div>
  );
}
