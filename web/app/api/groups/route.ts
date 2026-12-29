import { createGroup } from '@/lib/notes-store';

export async function POST(request: Request) {
  // Other websites cannot send this content type here, so they cannot create groups.
  if (!request.headers.get('content-type')?.startsWith('application/json')) {
    return Response.json({ error: 'Send JSON.' }, { status: 415 });
  }
  const data = await request.json().catch(() => null);
  const name = typeof data?.name === 'string' ? data.name.trim() : '';
  if (!name) return Response.json({ error: 'A name is required.' }, { status: 400 });
  const group = await createGroup(name);
  if (group === 'taken') return Response.json({ error: 'That group already exists.' }, { status: 409 });
  return Response.json(group, { status: 201 });
}
