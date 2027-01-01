'use client';

import { ChevronRight, FolderPlus, Pencil, Plus, Trash2, Undo2 } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useState } from 'react';
import { AiStatus } from '@/components/ai-status';
import { SyncStatus } from '@/components/sync-status';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { moveNote, send } from '@/lib/api';
import type { Group, NoteMeta } from '@/lib/types';
import { cn } from '@/lib/utils';

const DRAG_TYPE = 'application/x-note-id';

// A one-line form. Enter submits, Escape cancels. onSubmit returns an error to show, if any.
function NameForm(props: {
  label: string;
  initial?: string;
  onSubmit: (value: string) => Promise<string | undefined>;
  onCancel?: () => void;
}) {
  const [value, setValue] = useState(props.initial ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!value.trim() || busy) return;
    setBusy(true);
    const problem = await props.onSubmit(value.trim());
    setBusy(false);
    setError(problem);
    if (!problem) setValue('');
  }

  return (
    <form onSubmit={submit} className="w-full">
      <div className="flex gap-2">
        <Input
          autoFocus={props.onCancel !== undefined}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => event.key === 'Escape' && props.onCancel?.()}
          onBlur={() => !value.trim() && props.onCancel?.()}
          placeholder={props.label}
          aria-label={props.label}
        />
        <Button type="submit" size="icon" aria-label={`Save: ${props.label}`} disabled={busy || !value.trim()}>
          <Plus />
        </Button>
      </div>
      {error && (
        <p role="alert" className="pt-1 text-sm">
          {error}
        </p>
      )}
    </form>
  );
}

function NoteLink({ note }: { note: NoteMeta }) {
  const active = usePathname() === `/notes/${note.id}`;
  return (
    <Link
      href={`/notes/${note.id}`}
      aria-current={active ? 'page' : undefined}
      draggable
      onDragStart={(event) => {
        event.dataTransfer.setData(DRAG_TYPE, note.id);
        event.dataTransfer.effectAllowed = 'move';
      }}
      className={cn(
        'block truncate rounded-md px-3 py-1.5 text-sm',
        active ? 'bg-primary text-primary-foreground' : 'hover:bg-sidebar-accent',
      )}
    >
      {note.title || 'Untitled'}
    </Link>
  );
}

// An area that notes can be dragged onto.
function DropArea(props: { label: string; onDrop: (noteId: string) => void; className?: string; children: React.ReactNode }) {
  const [over, setOver] = useState(false);
  return (
    <section
      aria-label={props.label}
      className={cn('rounded-md', over && 'ring-2 ring-foreground', props.className)}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes(DRAG_TYPE)) return;
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        const noteId = event.dataTransfer.getData(DRAG_TYPE);
        if (noteId) props.onDrop(noteId);
      }}
    >
      {props.children}
    </section>
  );
}

type Props = { groups: Group[]; notes: NoteMeta[]; deleted: NoteMeta[] };

export function Sidebar({ groups, notes, deleted }: Props) {
  const router = useRouter();
  const [closed, setClosed] = useState<string[]>([]);
  // The one inline form that is open: a new group, a new note in a group, or a rename.
  const [form, setForm] = useState<{ type: 'group' | 'note' | 'rename'; groupId?: string } | null>(null);
  const closeForm = () => setForm(null);

  async function addNote(title: string, groupId: string | null) {
    const { data, error } = await send<NoteMeta>('POST', '/api/notes', { title, groupId });
    if (!data) return error;
    closeForm();
    router.push(`/notes/${data.id}`);
    router.refresh();
  }

  async function saveGroup(method: string, url: string, name: string) {
    const { error } = await send<Group>(method, url, { name });
    if (error) return error;
    closeForm();
    router.refresh();
  }

  async function removeGroup(group: Group) {
    if (!window.confirm(`Delete the group "${group.name}"? Its notes are kept.`)) return;
    const { error } = await send('DELETE', `/api/groups/${group.id}`);
    if (error) window.alert(error);
    router.refresh();
  }

  async function restore(note: NoteMeta) {
    const { error } = await send('PATCH', `/api/notes/${note.id}`, { restore: true });
    if (error) window.alert(error);
    else router.push(`/notes/${note.id}`);
    router.refresh();
  }

  async function move(noteId: string, groupId: string | null) {
    if (notes.find((note) => note.id === noteId)?.groupId === groupId) return;
    const error = await moveNote(noteId, groupId);
    if (error) window.alert(error);
    router.refresh();
  }

  return (
    <aside className="flex w-64 shrink-0 flex-col border-r bg-sidebar">
      <div className="border-b p-3">
        <NameForm label="New note title" onSubmit={(title) => addNote(title, null)} />
      </div>
      <nav aria-label="Notes" className="flex flex-1 flex-col gap-1 overflow-y-auto p-2">
        <div className="flex items-center justify-between pl-3 text-xs font-medium text-muted-foreground">
          Groups
          <Button variant="ghost" size="icon-sm" aria-label="New group" onClick={() => setForm({ type: 'group' })}>
            <FolderPlus />
          </Button>
        </div>
        {form?.type === 'group' && (
          <NameForm
            label="Group name"
            onSubmit={(name) => saveGroup('POST', '/api/groups', name)}
            onCancel={closeForm}
          />
        )}

        {groups.map((group) => {
          const open = !closed.includes(group.id);
          const inside = notes.filter((note) => note.groupId === group.id);
          const formHere = form?.groupId === group.id ? form.type : null;
          return (
            <DropArea key={group.id} label={group.name} onDrop={(noteId) => move(noteId, group.id)}>
              {formHere === 'rename' ? (
                <NameForm
                  label="New group name"
                  initial={group.name}
                  onSubmit={(name) => saveGroup('PATCH', `/api/groups/${group.id}`, name)}
                  onCancel={closeForm}
                />
              ) : (
                <div className="group/row flex items-center rounded-md hover:bg-sidebar-accent">
                  <button
                    type="button"
                    aria-expanded={open}
                    onClick={() => setClosed(open ? [...closed, group.id] : closed.filter((id) => id !== group.id))}
                    className="flex min-w-0 flex-1 items-center gap-1 py-1.5 pl-1 text-left text-sm font-medium"
                  >
                    <ChevronRight className={cn('size-4 shrink-0 transition-transform', open && 'rotate-90')} />
                    <span className="truncate">{group.name}</span>
                    <span className="text-xs font-normal text-muted-foreground">{inside.length}</span>
                  </button>
                  <div className="flex opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100">
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label={`Rename ${group.name}`}
                      onClick={() => setForm({ type: 'rename', groupId: group.id })}
                    >
                      <Pencil />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label={`Delete ${group.name}`}
                      onClick={() => removeGroup(group)}
                    >
                      <Trash2 />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label={`Add note to ${group.name}`}
                      onClick={() => {
                        setClosed(closed.filter((id) => id !== group.id));
                        setForm({ type: 'note', groupId: group.id });
                      }}
                    >
                      <Plus />
                    </Button>
                  </div>
                </div>
              )}
              {open && (
                <div className="ml-3 space-y-0.5 border-l pl-1">
                  {formHere === 'note' && (
                    <NameForm
                      label="Note title"
                      onSubmit={(title) => addNote(title, group.id)}
                      onCancel={closeForm}
                    />
                  )}
                  {inside.map((note) => (
                    <NoteLink key={note.id} note={note} />
                  ))}
                </div>
              )}
            </DropArea>
          );
        })}

        <DropArea label="Ungrouped notes" onDrop={(noteId) => move(noteId, null)} className="min-h-24 flex-1">
          <p className="px-3 py-1.5 text-xs font-medium text-muted-foreground">Ungrouped notes</p>
          {notes
            .filter((note) => note.groupId === null)
            .map((note) => (
              <NoteLink key={note.id} note={note} />
            ))}
        </DropArea>
        {deleted.length > 0 && (
          <details className="text-sm">
            <summary className="cursor-pointer px-3 py-1.5 text-xs font-medium text-muted-foreground">
              Deleted notes ({deleted.length})
            </summary>
            {deleted.map((note) => (
              <div key={note.id} className="flex items-center gap-1 pl-3 text-muted-foreground">
                <span className="min-w-0 flex-1 truncate">{note.title || 'Untitled'}</span>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`Restore ${note.title || 'Untitled'}`}
                  onClick={() => restore(note)}
                >
                  <Undo2 />
                </Button>
              </div>
            ))}
          </details>
        )}
      </nav>
      <SyncStatus />
      <AiStatus />
    </aside>
  );
}
