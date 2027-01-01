'use client';

import { PenTool, Sparkles, Trash2 } from 'lucide-react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { getSaver, type SaveStatus } from '@/lib/note-saver';
import { moveNote } from '@/lib/api';
import type { Group, NoteContent } from '@/lib/types';
import type { BlockEditorHandle } from './block-editor';
import { SYNCED_EVENT } from './sync-status';

// The editor only works in the browser.
const BlockEditor = dynamic(() => import('./block-editor'), { ssr: false });

const statusText: Record<SaveStatus, string> = {
  saved: 'Saved',
  saving: 'Saving…',
  error: 'Not saved',
};

type Props = { id: string; groups: Group[]; groupId: string | null };

export function NoteEditor({ id, groups, groupId }: Props) {
  const router = useRouter();
  const [note, setNote] = useState<NoteContent | null>(null);
  const [message, setMessage] = useState('Loading…');
  const [status, setStatus] = useState<SaveStatus>('saved');
  const [mode, setMode] = useState<'edit' | 'preview'>('edit');
  const [version, setVersion] = useState(0); // a new version gives a fresh editor
  const editor = useRef<BlockEditorHandle>(null);
  // The newest content, so a title edit and a text edit never undo each other.
  const latest = useRef<NoteContent | null>(null);

  useEffect(() => {
    const saver = getSaver(id);
    let current = true;
    saver.onStatus = (next) => {
      setStatus(next);
      if (next === 'saved') router.refresh(); // updates the title in the sidebar
    };
    const load = () =>
      saver.load().then(
        (loaded) => {
          if (!current) return;
          latest.current = loaded;
          setNote(loaded);
          setVersion((old) => old + 1);
          setMessage('This note does not exist.');
        },
        () => {
          if (!current) return;
          setNote(null); // never leave an old version open: saving it would undo a sync
          setMessage('Could not load this note.');
        },
      );
    void load();
    const onSynced = (event: Event) => {
      if ((event as CustomEvent<string[]>).detail.includes(id)) void load();
    };
    window.addEventListener(SYNCED_EVENT, onSynced);
    const warn = (event: BeforeUnloadEvent) => {
      if (!saver.busy) return;
      void saver.flush();
      event.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => {
      current = false;
      window.removeEventListener(SYNCED_EVENT, onSynced);
      window.removeEventListener('beforeunload', warn);
      void saver.flush();
    };
  }, [id, router]);

  if (!note) return <p className="p-8 text-sm text-muted-foreground">{message}</p>;

  function update(changes: Partial<NoteContent>) {
    const next = { ...latest.current!, ...changes };
    latest.current = next;
    setNote(next);
    getSaver(id).change(next);
  }

  async function removeNote() {
    if (!window.confirm(`Delete "${note!.title || 'Untitled'}" ? You can bring it back from Deleted notes.`)) return;
    try {
      await getSaver(id).remove();
      router.push('/');
      router.refresh();
    } catch {
      window.alert('Could not delete the note.');
    }
  }

  const editable = mode === 'edit';

  return (
    <div className="mx-auto max-w-4xl pb-32">
      <header className="sticky top-0 z-10 flex items-center gap-2 bg-background px-14 py-3">
        <Tabs value={mode} onValueChange={(value) => setMode(value)}>
          <TabsList>
            <TabsTrigger value="edit">Edit</TabsTrigger>
            <TabsTrigger value="preview">Preview</TabsTrigger>
          </TabsList>
        </Tabs>
        <select
          value={groupId ?? ''}
          onChange={async (event) => {
            const error = await moveNote(id, event.target.value || null);
            if (error) window.alert(error);
            router.refresh();
          }}
          aria-label="Group"
          className="h-8 max-w-40 rounded-lg border bg-background px-2 text-sm"
        >
          <option value="">No group</option>
          {groups.map((group) => (
            <option key={group.id} value={group.id}>
              {group.name}
            </option>
          ))}
        </select>
        <span role="status" className="ml-auto px-2 text-sm text-muted-foreground">
          {statusText[status]}
        </span>
        {editable && (
          <>
            <Button variant="outline" onClick={() => editor.current?.improveNote()}>
              <Sparkles /> Improve
            </Button>
            <Button variant="outline" onClick={() => editor.current?.addDiagram()}>
              <PenTool /> Add diagram
            </Button>
          </>
        )}
        <Button variant="ghost" size="icon" aria-label="Delete note" onClick={removeNote}>
          <Trash2 />
        </Button>
      </header>
      <input
        value={note.title}
        readOnly={!editable}
        onChange={(event) => update({ title: event.target.value })}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
          event.preventDefault();
          editor.current?.focus();
        }}
        placeholder="Untitled"
        aria-label="Title"
        className="w-full bg-transparent px-14 pt-8 pb-4 text-4xl font-bold outline-none placeholder:text-muted-foreground/50"
      />
      <BlockEditor key={version} ref={editor} initialBody={note.body} editable={editable} onChange={(body) => update({ body })} />
    </div>
  );
}
