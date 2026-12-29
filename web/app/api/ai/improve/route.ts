import { improve, runningModel } from '@/lib/ai';
import { isAiAction, MAX_TEXT_LENGTH } from '@/lib/ai-prompts';

export async function POST(request: Request) {
  // Other websites cannot send this content type here, so they cannot use the model.
  if (!request.headers.get('content-type')?.startsWith('application/json')) {
    return Response.json({ error: 'Send JSON.' }, { status: 415 });
  }
  const data = await request.json().catch(() => null);
  if (!isAiAction(data?.action) || typeof data.text !== 'string' || !data.text.trim()) {
    return Response.json({ error: 'Nothing to improve.' }, { status: 400 });
  }
  if (data.text.length > MAX_TEXT_LENGTH) {
    return Response.json({ error: 'This text is too long. Select a shorter section.' }, { status: 413 });
  }
  const model = await runningModel();
  if (!model) return Response.json({ error: 'AI is off. Turn it on at the bottom of the sidebar.' }, { status: 503 });
  try {
    return Response.json({ text: await improve(model, data.action, data.text, request.signal) });
  } catch (error) {
    console.error('AI request failed:', error);
    return Response.json({ error: 'The AI could not finish. Try a shorter section.' }, { status: 502 });
  }
}
