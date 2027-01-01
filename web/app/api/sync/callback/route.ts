import { finishSignIn } from '@/lib/google-auth';
import { accountEmail } from '@/lib/google-drive';

export const dynamic = 'force-dynamic';

// Google sends the browser here after sign-in.
export async function GET(request: Request) {
  const worked = await finishSignIn(new URL(request.url).searchParams, accountEmail);
  const text = worked
    ? 'Google Drive is connected. You can close this tab and go back to Notes App.'
    : 'Google Drive was not connected. Go back to Notes App and try again.';
  return new Response(
    `<!doctype html><meta charset="utf-8"><title>Notes App</title><p style="font:18px system-ui;margin:4rem">${text}</p>`,
    { status: worked ? 200 : 400, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
  );
}
