import 'server-only';
import os from 'node:os';
import { SyncError } from './google-auth';
import { download, getFile, listFiles, saveFile, type DriveFile, type FileInfo } from './google-drive';
import {
  addRemote,
  applyRemote,
  localNote,
  mergeRemoteGroups,
  noteIds,
  recordSynced,
  recordSyncedGroups,
  recordSyncFinished,
  type LocalNote,
} from './notes-store';
import { mergeNote, type Merged } from './sync-merge';
import type { Group, NoteMeta, NoteState, SyncedState, SyncResult } from './types';

// Syncs the notes with a "Notes App" folder in Google Drive, where each note is one .md file.
// The note's id, group and deleted mark are in the file's hidden appProperties. Groups are in
// groups.json. Progress is recorded after every note, so a stopped sync can simply run again.

const AT_ONCE = 4;

// Something was edited between comparing and saving. Comparing again sorts it out.
class ChangedMeanwhile extends Error {}

const stateOf = (file: DriveFile): NoteState => ({
  md5: file.md5Checksum ?? '',
  groupId: file.appProperties?.groupId ?? null,
  deletedAt: file.appProperties?.deletedAt ?? null,
});
const syncedOf = (file: DriveFile): SyncedState => ({ ...stateOf(file), fileId: file.id });

function sameFile(a: DriveFile | null, b: DriveFile) {
  if (!a) return false;
  const [x, y] = [stateOf(a), stateOf(b)];
  return x.md5 === y.md5 && x.groupId === y.groupId && x.deletedAt === y.deletedAt;
}

const noteInfo = (note: NoteMeta): FileInfo => ({
  name: `${note.title.trim() || 'Untitled'}.md`,
  mimeType: 'text/markdown',
  appProperties: {
    kind: 'note',
    noteId: note.id,
    createdAt: note.createdAt,
    updatedAt: note.updatedAt,
    groupId: note.groupId,
    deletedAt: note.deletedAt,
  },
});

const withoutEmpty = (info: FileInfo): FileInfo => ({
  ...info,
  appProperties: Object.fromEntries(Object.entries(info.appProperties).filter(([, value]) => value !== null)),
});

async function downloadExactly(file: DriveFile): Promise<Buffer> {
  const content = await download(file.id);
  if (!sameFile(await getFile(file.id), file)) throw new ChangedMeanwhile();
  return content;
}

// Drive cannot lock a file, so check right before saving that nobody else changed it.
async function update(file: DriveFile, info: FileInfo, content: Buffer | null) {
  if (!sameFile(await getFile(file.id), file)) throw new ChangedMeanwhile();
  return saveFile(file.id, info, content);
}

function conflictTitle(title: string) {
  const computer = os.hostname().replace(/\.(local|lan|home)$/, '');
  const day = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  return `${title || 'Untitled'} (conflict, ${computer}, ${day})`;
}

async function uploadNew(note: LocalNote, folderId: string, result: SyncResult) {
  if (!note.content) return; // its .md file was removed by hand and Drive has no copy
  const file = await saveFile(null, withoutEmpty({ ...noteInfo(note.meta), parents: [folderId] }), note.content);
  await recordSynced(note.meta.id, syncedOf(file));
  result.uploaded++;
}

async function syncNote(note: LocalNote, file: DriveFile, folderId: string, result: SyncResult) {
  const remote = stateOf(file);
  const saved = note.meta.sync;
  const base = saved?.fileId === file.id ? saved : null; // another account's history does not count
  const merged: Merged = note.state
    ? mergeNote(base, note.state, remote)
    : { text: 'download', groupId: remote.groupId, deletedAt: remote.deletedAt };
  const { text, groupId, deletedAt } = merged;

  // 1. Bring Drive's changes here.
  const takesText = text === 'download' || text === 'conflict';
  const changesHere = takesText || groupId !== note.meta.groupId || deletedAt !== note.meta.deletedAt;
  if (changesHere || base?.md5 !== remote.md5 || !sameDetails(base, remote)) {
    const applied = await applyRemote(note, {
      content: takesText ? await downloadExactly(file) : null,
      updatedAt: file.appProperties?.updatedAt ?? new Date().toISOString(),
      groupId,
      deletedAt,
      copyTitle: text === 'conflict' ? conflictTitle(note.meta.title) : null,
      synced: syncedOf(file),
    });
    if (!applied) throw new ChangedMeanwhile();
    if (changesHere) {
      result.changedIds.push(note.meta.id);
      result.downloaded++;
    }
    if (applied.copyId) {
      const copy = (await localNote(applied.copyId))!;
      result.conflicts.push({ id: copy.meta.id, title: copy.meta.title });
      await uploadNew(copy, folderId, result);
    }
  }

  // 2. Send this computer's changes to Drive.
  const details = { groupId, deletedAt };
  if (text !== 'upload' && sameDetails(details, remote)) return;
  const sent = await update(file, noteInfo({ ...note.meta, ...details }), text === 'upload' ? note.content : null);
  await recordSynced(note.meta.id, syncedOf(sent));
  result.uploaded++;
}

type Details = Pick<NoteState, 'groupId' | 'deletedAt'>;
const sameDetails = (a: Details | null, b: Details) => a?.groupId === b.groupId && a?.deletedAt === b.deletedAt;

async function syncGroups(file: DriveFile | undefined, folderId: string) {
  let remote: Group[] | null = null;
  if (file) {
    try {
      remote = JSON.parse((await downloadExactly(file)).toString('utf8'));
    } catch (error) {
      if (error instanceof SyntaxError) throw new SyncError('groups.json in Google Drive is damaged.');
      throw error;
    }
  }
  const groups = await mergeRemoteGroups(remote);
  if (JSON.stringify(groups) === JSON.stringify(remote ?? [])) return;
  const info: FileInfo = { name: 'groups.json', mimeType: 'application/json', appProperties: { kind: 'groups' } };
  const content = Buffer.from(JSON.stringify(groups, null, 2));
  if (file) await update(file, info, content);
  else await saveFile(null, { ...info, parents: [folderId] }, content);
  await recordSyncedGroups(groups);
}

// Runs the work for a few items at a time. Waits for what is running before reporting an error.
async function forEach<T>(items: T[], work: (item: T) => Promise<void>) {
  const waiting = [...items];
  let failed = false;
  const workers = Array.from({ length: AT_ONCE }, async () => {
    while (waiting.length && !failed) {
      try {
        await work(waiting.shift()!);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  });
  const errors = (await Promise.allSettled(workers)).flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  // A real error matters more than one that comparing again would fix.
  if (errors.length) throw errors.find((error) => !(error instanceof ChangedMeanwhile)) ?? errors[0];
}

async function syncOnce(result: SyncResult) {
  // Oldest first, so every computer picks the same file if there are ever two.
  const files = (await listFiles()).sort((a, b) => a.createdTime.localeCompare(b.createdTime) || (a.id < b.id ? -1 : 1));
  const ofKind = (kind: string) => files.filter((file) => file.appProperties?.kind === kind);
  const folder =
    ofKind('folder')[0] ??
    (await saveFile(
      null,
      { name: 'Notes App', mimeType: 'application/vnd.google-apps.folder', appProperties: { kind: 'folder' } },
      null,
    ));
  await syncGroups(ofKind('groups')[0], folder.id);

  const remote = new Map<string, DriveFile>();
  for (const file of ofKind('note')) {
    const id = file.appProperties!.noteId;
    if (id && !remote.has(id)) remote.set(id, file);
  }
  const ids = await noteIds();

  await forEach(ids, async (id) => {
    const note = await localNote(id);
    if (!note) return;
    // A new file can take a moment to appear in the list, so ask for it directly.
    const file = remote.get(id) ?? (note.meta.sync ? await getFile(note.meta.sync.fileId) : null);
    if (file) await syncNote(note, file, folder.id, result);
    else await uploadNew(note, folder.id, result);
  });

  await forEach([...remote].filter(([id]) => !ids.includes(id)), async ([id, file]) => {
    const now = new Date().toISOString();
    const { createdAt = now, updatedAt = now } = file.appProperties ?? {};
    const { groupId, deletedAt } = stateOf(file);
    await addRemote({ id, createdAt, updatedAt, groupId, deletedAt }, await downloadExactly(file), syncedOf(file));
    result.downloaded++;
  });
}

// Kept on globalThis because each API route may load its own copy of this module.
const shared = globalThis as typeof globalThis & { syncing?: boolean };

export async function syncNow(): Promise<SyncResult> {
  const result: SyncResult = { uploaded: 0, downloaded: 0, conflicts: [], changedIds: [], error: null };
  if (shared.syncing) return { ...result, error: 'A sync is already running.' };
  shared.syncing = true;
  try {
    for (let attempt = 1; ; attempt++) {
      try {
        await syncOnce(result);
        break;
      } catch (error) {
        if (!(error instanceof ChangedMeanwhile) || attempt === 3) throw error;
      }
    }
    await recordSyncFinished();
  } catch (error) {
    if (error instanceof SyncError) result.error = error.message;
    else if (error instanceof ChangedMeanwhile) result.error = 'Notes are changing on another computer. Sync again.';
    else {
      console.error('Sync failed:', error);
      result.error = 'Sync stopped because of an unexpected error. Try again.';
    }
  } finally {
    shared.syncing = false;
  }
  return result;
}
