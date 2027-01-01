'use client';

import { RefreshCw } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { send } from '@/lib/api';
import type { GoogleStatus } from '@/lib/google-auth';
import { saveEverything } from '@/lib/note-saver';
import type { SyncResult } from '@/lib/types';

type Status = GoogleStatus & { lastSyncedAt: string | null };
type Open = { type: 'setup' } | { type: 'syncing' } | { type: 'done'; result: SyncResult } | null;

// The open note listens for this, so it can show what sync changed.
export const SYNCED_EVENT = 'notes-synced';

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

// Connects Google Drive and syncs the notes with it.
export function SyncStatus() {
  const router = useRouter();
  const [status, setStatus] = useState<Status | null>(null);
  const [open, setOpen] = useState<Open>(null);
  const [problem, setProblem] = useState<string>();
  const waiting = status?.state === 'waiting';

  async function check() {
    const { data } = await send<Status>('GET', '/api/sync');
    if (data) setStatus(data);
  }

  useEffect(() => {
    const first = setTimeout(check);
    const timer = waiting ? setInterval(check, 1500) : undefined;
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [waiting]);

  async function connect() {
    setProblem(undefined);
    const { data, error } = await send<{ url: string }>('POST', '/api/sync/connect', {});
    if (data) window.open(data.url, '_blank', 'noopener');
    setProblem(error);
    await check();
  }

  async function cancel() {
    await send('DELETE', '/api/sync/connect');
    await check();
  }

  async function disconnect() {
    if (!window.confirm('Disconnect Google Drive on this computer? Your notes stay here and in Drive.')) return;
    const { data } = await send<Status>('DELETE', '/api/sync');
    if (data) setStatus(data);
  }

  async function sync() {
    setProblem(undefined);
    setOpen({ type: 'syncing' }); // covers the editor, so nothing is typed during a sync
    if (!(await saveEverything())) {
      setOpen(null);
      setProblem('Some changes are not saved yet. Try again in a moment.');
      return;
    }
    const { data, error } = await send<SyncResult>('POST', '/api/sync', {});
    const result = data ?? { uploaded: 0, downloaded: 0, conflicts: [], changedIds: [], error: error ?? null };
    window.dispatchEvent(new CustomEvent<string[]>(SYNCED_EVENT, { detail: result.changedIds }));
    router.refresh();
    await check();
    setOpen({ type: 'done', result });
  }

  async function chooseFile(file: File | undefined) {
    if (!file) return;
    const json = await file.text().then(JSON.parse).catch(() => null);
    const { error } = await send('POST', '/api/sync/setup', json);
    setProblem(error);
    if (error) return;
    setOpen(null);
    await check();
  }

  const error = problem ?? status?.error;

  return (
    <div className="space-y-1 border-t p-3 text-xs text-muted-foreground">
      <div className="flex h-7 items-center gap-2 text-sm text-foreground">
        <RefreshCw className="size-3.5 shrink-0" />
        <span role="status" aria-label="Sync status">
          {waiting ? 'Waiting for Google…' : 'Google Drive'}
        </span>
        {status?.state === 'setup' && (
          <Button size="sm" className="ml-auto" onClick={() => setOpen({ type: 'setup' })}>
            Set up
          </Button>
        )}
        {status?.state === 'signed-out' && (
          <Button size="sm" className="ml-auto" onClick={connect}>
            Connect
          </Button>
        )}
        {waiting && (
          <Button size="sm" variant="outline" className="ml-auto" onClick={cancel}>
            Cancel
          </Button>
        )}
        {status?.state === 'connected' && (
          <Button size="sm" className="ml-auto" disabled={open !== null} onClick={sync}>
            Sync
          </Button>
        )}
      </div>
      {waiting && <p>Sign in with the browser window that just opened.</p>}
      {status?.state === 'connected' && (
        <>
          <p>{status.lastSyncedAt ? `Last synced ${new Date(status.lastSyncedAt).toLocaleString()}` : 'Not synced yet'}</p>
          <p className="flex gap-2">
            <span className="truncate">{status.email}</span>
            <button type="button" className="shrink-0 underline" onClick={disconnect}>
              Disconnect
            </button>
          </p>
        </>
      )}
      {status?.state === 'signed-out' && (
        <button type="button" className="underline" onClick={() => setOpen({ type: 'setup' })}>
          Change Google client
        </button>
      )}
      {error && open === null && (
        <p role="alert" className="break-words text-foreground">
          {error}
        </p>
      )}

      <Dialog open={open !== null} onOpenChange={(next) => !next && open?.type !== 'syncing' && setOpen(null)}>
        <DialogContent className="sm:max-w-md" showCloseButton={open?.type !== 'syncing'}>
          {open?.type === 'setup' && (
            <>
              <DialogTitle>Set up Google Drive</DialogTitle>
              <DialogDescription>
                Do this once in Google Cloud. The app can only see files it creates, not the rest of your Drive.
              </DialogDescription>
              <ol className="list-decimal space-y-1 pl-5">
                <li>
                  <a className="underline" href="https://console.cloud.google.com/projectcreate" target="_blank" rel="noreferrer">
                    Create a project
                  </a>
                </li>
                <li>
                  <a
                    className="underline"
                    href="https://console.cloud.google.com/apis/library/drive.googleapis.com"
                    target="_blank"
                    rel="noreferrer"
                  >
                    Turn on the Google Drive API
                  </a>
                </li>
                <li>
                  <a className="underline" href="https://console.cloud.google.com/auth/overview" target="_blank" rel="noreferrer">
                    Set up the sign-in screen
                  </a>{' '}
                  for External users, then publish the app under Audience
                </li>
                <li>
                  <a className="underline" href="https://console.cloud.google.com/auth/clients" target="_blank" rel="noreferrer">
                    Create a client
                  </a>{' '}
                  with the type Desktop app, and download its JSON file
                </li>
              </ol>
              <label className="space-y-1">
                <span className="block font-medium">Choose the JSON file</span>
                <input
                  type="file"
                  accept=".json,application/json"
                  onChange={(event) => chooseFile(event.target.files?.[0])}
                />
              </label>
              {problem && <p role="alert">{problem}</p>}
            </>
          )}
          {open?.type === 'syncing' && (
            <>
              <DialogTitle>Syncing…</DialogTitle>
              <DialogDescription>Comparing your notes with Google Drive.</DialogDescription>
            </>
          )}
          {open?.type === 'done' && (
            <>
              <DialogTitle>{open.result.error ? 'Sync did not finish' : 'Synced'}</DialogTitle>
              {open.result.error && <p role="alert">{open.result.error}</p>}
              <DialogDescription>
                {open.result.uploaded + open.result.downloaded === 0 && !open.result.error
                  ? 'Everything was already up to date.'
                  : `${count(open.result.uploaded, 'change')} sent, ${count(open.result.downloaded, 'change')} received.`}
              </DialogDescription>
              {open.result.conflicts.length > 0 && (
                <div className="space-y-1">
                  <p>
                    {count(open.result.conflicts.length, 'conflict')}. The original note now has the version from Google
                    Drive. Your version is in this copy; merge them by hand, then delete the copy:
                  </p>
                  {open.result.conflicts.map(({ id, title }) => (
                    <button
                      key={id}
                      type="button"
                      className="block text-left font-medium underline"
                      onClick={() => {
                        setOpen(null);
                        router.push(`/notes/${id}`);
                      }}
                    >
                      {title}
                    </button>
                  ))}
                </div>
              )}
              <Button onClick={() => setOpen(null)}>Done</Button>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
