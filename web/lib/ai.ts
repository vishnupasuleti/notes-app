import 'server-only';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { generateText } from 'ai';
import { buildPrompt, cleanAnswer, type AiAction } from './ai-prompts';

export const baseURL = process.env.LLM_BASE_URL ?? 'http://127.0.0.1:8000/v1';
const provider = createOpenAICompatible({ name: 'local', baseURL });

// The model the local server is running, or null when it is off.
export async function runningModel(): Promise<string | null> {
  try {
    const response = await fetch(`${baseURL}/models`, { cache: 'no-store', signal: AbortSignal.timeout(1500) });
    if (!response.ok) return null;
    const id = (await response.json())?.data?.[0]?.id;
    return typeof id === 'string' ? id : null;
  } catch {
    return null;
  }
}

export async function improve(model: string, action: AiAction, text: string, signal: AbortSignal) {
  const result = await generateText({
    model: provider(model),
    ...buildPrompt(action, text),
    temperature: 0,
    maxRetries: 1,
    abortSignal: signal,
    providerOptions: { local: { chat_template_kwargs: { enable_thinking: false } } },
  });
  if (result.finishReason === 'length') throw new Error('The text is too long for the model.');
  return cleanAnswer(result.text);
}
