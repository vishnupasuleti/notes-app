import { NoteEditor } from '@/components/note-editor';
import { listAll } from '@/lib/notes-store';

export default async function NotePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { groups, notes } = await listAll();
  const groupId = notes.find((note) => note.id === id)?.groupId ?? null;
  return <NoteEditor key={id} id={id} groups={groups} groupId={groupId} />;
}
