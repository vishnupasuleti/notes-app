import { googleStatus, signOut } from '@/lib/google-auth';
import { lastSyncedAt } from '@/lib/notes-store';
import { syncNow } from '@/lib/sync';

export const dynamic = 'force-dynamic';

const status = async () => Response.json({ ...(await googleStatus()), lastSyncedAt: await lastSyncedAt() });

export const GET = status;

export async function POST(request: Request) {
  // Other websites cannot send this content type here, so they cannot start a sync.
  if (!request.headers.get('content-type')?.startsWith('application/json')) {
    return Response.json({ error: 'Send JSON.' }, { status: 415 });
  }
  return Response.json(await syncNow());
}

// Disconnects this computer. Nothing is removed from Google Drive.
export async function DELETE() {
  await signOut();
  return status();
}
