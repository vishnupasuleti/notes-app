import { appendFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';

export type RunResult = {
  askedAt: string;
  question: string;
  answer: string; // exactly as the model returned it
  reasoning: string | null; // only with --think
  model: string;
  latencyMs: number; // request sent -> last token
  firstTokenMs: number | null; // request sent -> first token
  instructions: string | null; // the prompt text, including the notes
};

// Adds one line of JSON per run, so earlier results are never overwritten.
export async function saveResult(file: string, result: RunResult) {
  await mkdir(dirname(file), { recursive: true });
  await appendFile(file, JSON.stringify(result) + '\n');
}
