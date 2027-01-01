import { cancelSignIn, startSignIn, SyncError } from '@/lib/google-auth';

// Starts a Google sign-in and returns the page to open.
export async function POST(request: Request) {
  // Other websites cannot send this content type here, so they cannot start a sign-in.
  if (!request.headers.get('content-type')?.startsWith('application/json')) {
    return Response.json({ error: 'Send JSON.' }, { status: 415 });
  }
  try {
    return Response.json({ url: await startSignIn(new URL(request.url).port) });
  } catch (error) {
    if (error instanceof SyncError) return Response.json({ error: error.message }, { status: 400 });
    throw error;
  }
}

export async function DELETE() {
  cancelSignIn();
  return new Response(null, { status: 204 });
}
