import 'server-only';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { diagramNames, fromFile, toFile } from './note-format';
import { mergeGroups } from './sync-merge';
import type { Group, NoteContent, NoteMeta, NoteState, SyncedState } from './types';

const dir = process.env.NOTES_DIR ?? path.join(process.cwd(), 'data');
// The comment stops the build from bundling the whole project because of this path.
const inDir = (file: string) => path.join(/* turbopackIgnore: true */ dir, file);
const metadataFile = inDir('metadata.json');

type Metadata = {
  groups: Group[];
  notes: NoteMeta[];
  syncedGroups?: Group[]; // the groups in Google Drive after the last sync
  lastSyncedAt?: string;
};

// Write to a temporary file first, so a crash never leaves a half-written note.
async function writeSafely(file: string, text: string | Buffer) {
  await mkdir(dir, { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  await writeFile(temporary, text);
  await rename(temporary, file);
}

async function readMetadata(): Promise<Metadata> {
  try {
    const saved: Partial<Metadata> = JSON.parse(await readFile(metadataFile, 'utf8'));
    // Older files have no groups, groupId or deletedAt.
    return {
      ...saved,
      groups: (saved.groups ?? []).map((group) => ({ ...group, deletedAt: group.deletedAt ?? null })),
      notes: (saved.notes ?? []).map((note) => ({
        ...note,
        groupId: note.groupId ?? null,
        deletedAt: note.deletedAt ?? null,
      })),
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { groups: [], notes: [] };
    throw error;
  }
}

const writeMetadata = (metadata: Metadata) =>
  writeSafely(metadataFile, JSON.stringify(metadata, null, 2) + '\n');

// Changes run one at a time, so two saves cannot overwrite each other's metadata.
// Kept on globalThis because each API route may load its own copy of this module.
const shared = globalThis as typeof globalThis & { notesQueue?: Promise<unknown> };
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const result = (shared.notesQueue ?? Promise.resolve()).then(work, work);
  shared.notesQueue = result.catch(() => {});
  return result;
}

// Creates a new .md file and returns its name. "wx" never overwrites an existing file,
// even one that metadata.json does not know about.
async function writeNewFile(title: string, content: string | Buffer) {
  const slug =
    title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').slice(0, 60).replace(/^-|-$/g, '') ||
    'note';
  await mkdir(dir, { recursive: true });
  for (let n = 1; ; n++) {
    const name = n === 1 ? `${slug}.md` : `${slug}-${n}.md`;
    try {
      await writeFile(inDir(name), content, { flag: 'wx' });
      return name;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
}

const isLive = (item: { deletedAt: string | null }) => item.deletedAt === null;

// Newest notes first, groups by name.
export async function listAll(): Promise<{ groups: Group[]; notes: NoteMeta[]; deleted: NoteMeta[] }> {
  const metadata = await readMetadata();
  const groups = metadata.groups.filter(isLive).sort((a, b) => a.name.localeCompare(b.name));
  const notes = metadata.notes
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    // Another computer may have deleted the group while this note was moved into it.
    .map((note) => (groups.some((group) => group.id === note.groupId) ? note : { ...note, groupId: null }));
  return { groups, notes: notes.filter(isLive), deleted: notes.filter((note) => !isLive(note)) };
}

export async function readNote(id: string): Promise<NoteContent | null> {
  const meta = (await readMetadata()).notes.find((note) => note.id === id && isLive(note));
  if (!meta) return null;
  return fromFile(await readFile(inDir(meta.file), 'utf8'));
}

export const createNote = (title: string, groupId: string | null) =>
  inTurn(async (): Promise<NoteMeta> => {
    const metadata = await readMetadata();
    const now = new Date().toISOString();
    const meta: NoteMeta = {
      id: randomUUID(),
      title,
      file: await writeNewFile(title, toFile({ title, body: '' })),
      createdAt: now,
      updatedAt: now,
      diagrams: [],
      groupId: metadata.groups.some((group) => group.id === groupId && isLive(group)) ? groupId : null,
      deletedAt: null,
    };
    metadata.notes.push(meta);
    await writeMetadata(metadata);
    return meta;
  });

export const updateNote = (id: string, content: NoteContent) =>
  inTurn(async (): Promise<NoteMeta | null> => {
    const metadata = await readMetadata();
    const meta = metadata.notes.find((note) => note.id === id && isLive(note));
    if (!meta) return null;
    await writeSafely(inDir(meta.file), toFile(content));
    meta.title = content.title;
    meta.updatedAt = new Date().toISOString();
    meta.diagrams = diagramNames(content.body);
    await writeMetadata(metadata);
    return meta;
  });

// Only marks the note as deleted, or takes the mark away. The .md file stays.
export const setDeleted = (id: string, deleted: boolean) =>
  inTurn(async (): Promise<boolean> => {
    const metadata = await readMetadata();
    const meta = metadata.notes.find((note) => note.id === id && isLive(note) === deleted);
    if (!meta) return false;
    meta.deletedAt = deleted ? new Date().toISOString() : null;
    await writeMetadata(metadata);
    return true;
  });

export const moveNote = (id: string, groupId: string | null) =>
  inTurn(async (): Promise<boolean> => {
    const metadata = await readMetadata();
    const meta = metadata.notes.find((note) => note.id === id && isLive(note));
    if (!meta || (groupId && !metadata.groups.some((group) => group.id === groupId && isLive(group)))) return false;
    meta.groupId = groupId;
    await writeMetadata(metadata);
    return true;
  });

const nameTaken = (groups: Group[], name: string, exceptId?: string) =>
  groups.some((group) => isLive(group) && group.id !== exceptId && group.name.toLowerCase() === name.toLowerCase());

export const createGroup = (name: string) =>
  inTurn(async (): Promise<Group | 'taken'> => {
    const metadata = await readMetadata();
    if (nameTaken(metadata.groups, name)) return 'taken';
    const group: Group = { id: randomUUID(), name, deletedAt: null };
    metadata.groups.push(group);
    await writeMetadata(metadata);
    return group;
  });

export const renameGroup = (id: string, name: string) =>
  inTurn(async (): Promise<Group | 'taken' | null> => {
    const metadata = await readMetadata();
    const group = metadata.groups.find((item) => item.id === id && isLive(item));
    if (!group) return null;
    if (nameTaken(metadata.groups, name, id)) return 'taken';
    group.name = name;
    await writeMetadata(metadata);
    return group;
  });

// Deletes only the group. Its notes stay and become ungrouped.
export const deleteGroup = (id: string) =>
  inTurn(async (): Promise<boolean> => {
    const metadata = await readMetadata();
    const group = metadata.groups.find((item) => item.id === id && isLive(item));
    if (!group) return false;
    group.deletedAt = new Date().toISOString();
    for (const note of metadata.notes) if (note.groupId === id) note.groupId = null;
    await writeMetadata(metadata);
    return true;
  });

// ---- Used by sync (lib/sync.ts) ----

const md5 = (content: string | Buffer) => createHash('md5').update(content).digest('hex');

async function readBytes(file: string): Promise<Buffer | null> {
  try {
    return await readFile(inDir(file));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

// content is null when someone removed the .md file by hand.
export type LocalNote = { meta: NoteMeta; content: Buffer | null; state: NoteState | null };

async function toLocal(meta: NoteMeta): Promise<LocalNote> {
  const content = await readBytes(meta.file);
  const state = content && { md5: md5(content), groupId: meta.groupId, deletedAt: meta.deletedAt };
  return { meta, content, state };
}

export const noteIds = async () => (await readMetadata()).notes.map((note) => note.id);

export const localNote = (id: string) =>
  inTurn(async (): Promise<LocalNote | null> => {
    const meta = (await readMetadata()).notes.find((note) => note.id === id);
    return meta ? toLocal(meta) : null;
  });

const sameState = (a: NoteState | null, b: NoteState | null) =>
  a?.md5 === b?.md5 && a?.groupId === b?.groupId && a?.deletedAt === b?.deletedAt;

const titleAndDiagrams = (content: Buffer) => {
  const { title, body } = fromFile(content.toString('utf8'));
  return { title, diagrams: diagramNames(body) };
};

// Brings changes from Google Drive into a note. Returns false if the note was edited after
// it was compared, so that edit is never lost. With copyTitle, this computer's version is
// first kept as a separate note, whose id is returned.
export const applyRemote = (
  compared: LocalNote,
  change: {
    content: Buffer | null; // null keeps the text on this computer
    updatedAt: string;
    groupId: string | null;
    deletedAt: string | null;
    copyTitle: string | null;
    synced: SyncedState;
  },
) =>
  inTurn(async (): Promise<{ copyId: string | null } | false> => {
    const metadata = await readMetadata();
    const meta = metadata.notes.find((note) => note.id === compared.meta.id);
    if (!meta) return false;
    const current = await toLocal(meta);
    if (!sameState(current.state, compared.state)) return false;

    let copyId: string | null = null;
    if (change.copyTitle !== null && current.content) {
      copyId = randomUUID();
      const { body } = fromFile(current.content.toString('utf8'));
      metadata.notes.push({
        id: copyId,
        title: change.copyTitle,
        file: await writeNewFile(change.copyTitle, toFile({ title: change.copyTitle, body })),
        createdAt: new Date().toISOString(),
        updatedAt: meta.updatedAt,
        diagrams: meta.diagrams,
        groupId: meta.groupId,
        deletedAt: change.deletedAt,
      });
      // Saved before the original is replaced, so a crash here cannot lose the copy.
      await writeMetadata(metadata);
    }
    if (change.content) {
      await writeSafely(inDir(meta.file), change.content);
      Object.assign(meta, titleAndDiagrams(change.content), { updatedAt: change.updatedAt });
    }
    meta.groupId = change.groupId;
    meta.deletedAt = change.deletedAt;
    meta.sync = change.synced;
    await writeMetadata(metadata);
    return { copyId };
  });

// Adds a note that exists only in Google Drive.
export const addRemote = (
  note: Pick<NoteMeta, 'id' | 'createdAt' | 'updatedAt' | 'groupId' | 'deletedAt'>,
  content: Buffer,
  synced: SyncedState,
) =>
  inTurn(async () => {
    const metadata = await readMetadata();
    if (metadata.notes.some((item) => item.id === note.id)) return;
    const info = titleAndDiagrams(content);
    metadata.notes.push({ ...note, ...info, file: await writeNewFile(info.title, content), sync: synced });
    await writeMetadata(metadata);
  });

export const recordSynced = (id: string, synced: SyncedState) =>
  inTurn(async () => {
    const metadata = await readMetadata();
    const meta = metadata.notes.find((note) => note.id === id);
    if (meta) meta.sync = synced;
    await writeMetadata(metadata);
  });

// Merges the groups from Google Drive (null if there are none there) and returns the result.
export const mergeRemoteGroups = (remote: Group[] | null) =>
  inTurn(async (): Promise<Group[]> => {
    const metadata = await readMetadata();
    const merged = mergeGroups(remote ? (metadata.syncedGroups ?? []) : [], metadata.groups, remote ?? []);
    metadata.groups = merged.groups;
    metadata.syncedGroups = remote ?? [];
    for (const note of metadata.notes) {
      if (note.groupId) note.groupId = merged.replaced.get(note.groupId) ?? note.groupId;
    }
    await writeMetadata(metadata);
    return merged.groups;
  });

export const recordSyncedGroups = (groups: Group[]) =>
  inTurn(async () => writeMetadata({ ...(await readMetadata()), syncedGroups: groups }));

export const lastSyncedAt = async () => (await readMetadata()).lastSyncedAt ?? null;

export const recordSyncFinished = () =>
  inTurn(async () => writeMetadata({ ...(await readMetadata()), lastSyncedAt: new Date().toISOString() }));
