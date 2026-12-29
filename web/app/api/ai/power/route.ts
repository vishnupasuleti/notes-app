import { aiStatus, turnOff, turnOn } from '@/lib/ai-server';

export async function POST(request: Request) {
  // Other websites cannot send this content type here, so they cannot start the model.
  if (!request.headers.get('content-type')?.startsWith('application/json')) {
    return Response.json({ error: 'Send JSON.' }, { status: 415 });
  }
  const data = await request.json().catch(() => null);
  if (typeof data?.on !== 'boolean') return Response.json({ error: 'Send on or off.' }, { status: 400 });
  if (data.on) await turnOn();
  else turnOff();
  return Response.json(await aiStatus());
}
