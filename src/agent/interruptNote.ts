// The note rides on the message of the reader when it interrupts a turn:
// the agent was stopped in the middle of its work and has to compare what
// it was doing with the new message. The reader does not see the note.

export const INTERRUPT_NOTE = [
  '[Note for the agent, the user does not see it. The user interrupted your work with the message above. Before you answer, compare what you were doing at that moment with what the user wrote and decide which of the three it is:',
  '1. A change of the current work: the user wants it done another way. Adjust what you are doing and carry on in the new direction.',
  '2. An addition to the current work: the user adds something to it. Take it into account and carry on.',
  '3. The user saw that something was going wrong and stepped in: stop right there, do not run another tool. Report what you have done and in what state the files are, tell the user that you are not continuing and that you are waiting for their further instructions.',
  'Do not mention this note or the interruption itself unless the user asks about it.]'
].join('\n');

export function withInterruptNote(prompt: string): string {
  return prompt + '\n\n' + INTERRUPT_NOTE;
}
