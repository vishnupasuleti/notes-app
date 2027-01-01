import { moveNote, readNote, setDeleted, updateNote } from '@/lib/notes-store';
import type { NoteContent } from '@/lib/types';

type Context = { params: Promise<{ id: string }> };

const notFound = () => Response.json({ error: 'Note not found.' }, { status: 404 });

const isContent = (value: NoteContent | null): value is NoteContent =>
  typeof value?.title === 'string' && typeof value.body === 'string';

export async function GET(_request: Request, { params }: Context) {
  const note = await readNote((await params).id);
  return note ? Response.json(note) : notFound();
}

export async function PUT(request: Request, { params }: Context) {
  const content = await request.json().catch(() => null);
  if (!isContent(content)) return Response.json({ error: 'Invalid note.' }, { status: 400 });
  const meta = await updateNote((await params).id, content);
  return meta ? Response.json(meta) : notFound();
}

// { restore: true } brings a deleted note back. { groupId } moves a note to a group, or out
// of its group when groupId is null.
export async function PATCH(request: Request, { params }: Context) {
  const data = await request.json().catch(() => null);
  if (data?.restore === true) {
    return (await setDeleted((await params).id, false)) ? new Response(null, { status: 204 }) : notFound();
  }
  if (typeof data?.groupId !== 'string' && data?.groupId !== null) {
    return Response.json({ error: 'Invalid group.' }, { status: 400 });
  }
  return (await moveNote((await params).id, data.groupId)) ? new Response(null, { status: 204 }) : notFound();
}

export async function DELETE(_request: Request, { params }: Context) {
  return (await setDeleted((await params).id, true)) ? new Response(null, { status: 204 }) : notFound();
}
