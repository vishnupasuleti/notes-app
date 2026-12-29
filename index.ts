#!/usr/bin/env node
import { createInterface } from 'node:readline/promises';
import { parseArgs, styleText } from 'node:util';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { extractReasoningMiddleware, streamText, wrapLanguageModel } from 'ai';
import { buildInstructions, loadNotes } from './notes.ts';
import { saveResult } from './results.ts';

const baseURL = process.env.LLM_BASE_URL ?? 'http://127.0.0.1:8000/v1';
const modelId = process.env.LLM_MODEL ?? 'mlx-community/Qwen3-4B-4bit';

const vllm = createOpenAICompatible({ name: 'vllm', baseURL });

// Qwen3 writes its thinking as <think>...</think> before the answer.
// This separates it into "reasoning" stream parts.
const model = wrapLanguageModel({
  model: vllm(modelId),
  middleware: extractReasoningMiddleware({ tagName: 'think' }),
});

const dim = (text: string) => styleText('dim', text, { stream: process.stderr });

async function readQuestion(words: string[]) {
  const fromArgs = words.join(' ').trim();
  if (fromArgs) return fromArgs;

  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try {
    return (await rl.question('Question: ')).trim();
  } finally {
    rl.close();
  }
}

async function main() {
  const { values, positionals } = parseArgs({
    options: {
      think: { type: 'boolean', short: 't', default: false },
      notes: { type: 'string', short: 'n' }, // folder of .md files
      save: { type: 'string', short: 's' }, // results file to append to
    },
    allowPositionals: true,
  });
  // With --notes, the files' text is sent to the model along with the question.
  const instructions = values.notes
    ? buildInstructions(await loadNotes(values.notes))
    : undefined;
  const question = await readQuestion(positionals);
  if (!question) throw new Error('Please enter a question.');

  const askedAt = new Date().toISOString();
  const start = performance.now();
  let firstTokenMs: number | null = null;
  let answer = '';
  let reasoning = '';

  const result = streamText({
    model,
    instructions,
    prompt: question,
    providerOptions: {
      vllm: { chat_template_kwargs: { enable_thinking: values.think } },
    },
    // Errors are handled as stream parts below, so skip the default logging.
    onError: () => {},
  });

  // Thinking goes to stderr, so `ask ... > file` saves only the answer.
  for await (const part of result.stream) {
    if (part.type === 'reasoning-delta' || part.type === 'text-delta') {
      firstTokenMs ??= Math.round(performance.now() - start);
    }
    if (part.type === 'reasoning-start') process.stderr.write(dim('Thinking:\n'));
    else if (part.type === 'reasoning-delta') {
      reasoning += part.text;
      process.stderr.write(dim(part.text));
    } else if (part.type === 'reasoning-end') process.stderr.write(dim('\n\nAnswer:\n'));
    else if (part.type === 'text-delta') {
      answer += part.text;
      process.stdout.write(part.text);
    } else if (part.type === 'error') throw part.error;
  }
  const latencyMs = Math.round(performance.now() - start);
  process.stdout.write('\n');

  if (values.save) {
    await saveResult(values.save, {
      askedAt,
      question,
      answer,
      reasoning: reasoning || null,
      model: modelId,
      latencyMs,
      firstTokenMs,
      instructions: instructions ?? null,
    });
    process.stderr.write(dim(`Saved to ${values.save} (${latencyMs} ms)\n`));
  }
}

main().catch((error) => {
  console.error(`Error (${baseURL}): ${error?.message ?? error}`);
  process.exitCode = 1;
});
