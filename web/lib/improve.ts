import { send } from './api';
import { findProblem, keepEnding, type AiAction } from './ai-prompts';

// One piece of a note that the AI works on.
export type Piece = {
  id: string;
  text: string; // Markdown
  apply: (text: string) => void; // puts the new text into the note
};

export type Change = { piece: Piece; after: string; problem: string | null };

const AT_ONCE = 4; // run_qwen.sh lets the model handle 4 requests at a time

export async function improvePieces(
  action: AiAction,
  pieces: Piece[],
  onProgress: (done: number) => void,
  signal: AbortSignal,
): Promise<{ changes: Change[]; error?: string }> {
  const results: (Change | null)[] = pieces.map(() => null);
  let next = 0;
  let done = 0;
  let failure: string | undefined;

  async function worker() {
    while (next < pieces.length && !failure && !signal.aborted) {
      const index = next++;
      const piece = pieces[index];
      const { data, error } = await send<{ text: string }>(
        'POST',
        '/api/ai/improve',
        { action, text: piece.text },
        signal,
      );
      if (!data) {
        failure ??= error;
        return;
      }
      const after = action === 'format' ? data.text : keepEnding(piece.text, data.text);
      if (after !== piece.text) {
        results[index] = { piece, after, problem: findProblem(piece.text, after) };
      }
      onProgress(++done);
    }
  }

  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  return { changes: results.filter((change) => change !== null), error: failure };
}
