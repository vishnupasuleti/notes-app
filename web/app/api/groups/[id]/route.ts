import { deleteGroup, renameGroup } from '@/lib/notes-store';

type Context = { params: Promise<{ id: string }> };

const notFound = () => Response.json({ error: 'Group not found.' }, { status: 404 });

export async function PATCH(request: Request, { params }: Context) {
  const data = await request.json().catch(() => null);
  const name = typeof data?.name === 'string' ? data.name.trim() : '';
  if (!name) return Response.json({ error: 'A name is required.' }, { status: 400 });
  const group = await renameGroup((await params).id, name);
  if (group === 'taken') return Response.json({ error: 'That group already exists.' }, { status: 409 });
  return group ? Response.json(group) : notFound();
}

export async function DELETE(_request: Request, { params }: Context) {
  return (await deleteGroup((await params).id)) ? new Response(null, { status: 204 }) : notFound();
}
