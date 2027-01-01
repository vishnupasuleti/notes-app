import { saveClient } from '@/lib/google-auth';

// Saves the client file downloaded from Google Cloud.
export async function POST(request: Request) {
  // Other websites cannot send this content type here, so they cannot change the client.
  if (!request.headers.get('content-type')?.startsWith('application/json')) {
    return Response.json({ error: 'Send JSON.' }, { status: 415 });
  }
  const error = await saveClient(await request.json().catch(() => null));
  return error ? Response.json({ error }, { status: 400 }) : new Response(null, { status: 204 });
}
