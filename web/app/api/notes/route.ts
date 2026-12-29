import { createNote } from '@/lib/notes-store';

export async function POST(request: Request) {
  // Other websites cannot send this content type here, so they cannot create notes.
  if (!request.headers.get('content-type')?.startsWith('application/json')) {
    return Response.json({ error: 'Send JSON.' }, { status: 415 });
  }
  const data = await request.json().catch(() => null);
  const title = typeof data?.title === 'string' ? data.title.trim() : '';
  if (!title) return Response.json({ error: 'A title is required.' }, { status: 400 });
  return Response.json(await createNote(title, typeof data.groupId === 'string' ? data.groupId : null), { status: 201 });
}
