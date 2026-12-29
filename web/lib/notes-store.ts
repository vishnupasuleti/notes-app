import 'server-only';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { diagramNames, fromFile, toFile } from './note-format';
import type { Group, NoteContent, NoteMeta } from './types';

const dir = process.env.NOTES_DIR ?? path.join(process.cwd(), 'data');
// The comment stops the build from bundling the whole project because of this path.
const inDir = (file: string) => path.join(/* turbopackIgnore: true */ dir, file);
const metadataFile = inDir('metadata.json');

type Metadata = { groups: Group[]; notes: NoteMeta[] };

// Write to a temporary file first, so a crash never leaves a half-written note.
async function writeSafely(file: string, text: string) {
  await mkdir(dir, { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  await writeFile(temporary, text);
  await rename(temporary, file);
}

async function readMetadata(): Promise<Metadata> {
  try {
    const saved: Partial<Metadata> = JSON.parse(await readFile(metadataFile, 'utf8'));
    // Files written before groups existed have no groups or groupId.
    return {
      groups: saved.groups ?? [],
      notes: (saved.notes ?? []).map((note) => ({ ...note, groupId: note.groupId ?? null })),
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

function fileNameFor(title: string, taken: Set<string>) {
  const slug =
    title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').slice(0, 60).replace(/^-|-$/g, '') ||
    'note';
  let name = `${slug}.md`;
  for (let n = 2; taken.has(name); n++) name = `${slug}-${n}.md`;
  return name;
}

// Newest notes first, groups by name.
export async function listAll(): Promise<Metadata> {
  const { groups, notes } = await readMetadata();
  return {
    groups: groups.sort((a, b) => a.name.localeCompare(b.name)),
    notes: notes.sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
  };
}

export async function readNote(id: string): Promise<NoteContent | null> {
  const meta = (await readMetadata()).notes.find((note) => note.id === id);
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
      file: fileNameFor(title, new Set(metadata.notes.map((note) => note.file))),
      createdAt: now,
      updatedAt: now,
      diagrams: [],
      groupId: metadata.groups.some((group) => group.id === groupId) ? groupId : null,
    };
    // "wx" refuses to overwrite a file that metadata.json does not know about.
    await mkdir(dir, { recursive: true });
    await writeFile(inDir(meta.file), toFile({ title, body: '' }), {
      flag: 'wx',
    });
    metadata.notes.push(meta);
    await writeMetadata(metadata);
    return meta;
  });

export const updateNote = (id: string, content: NoteContent) =>
  inTurn(async (): Promise<NoteMeta | null> => {
    const metadata = await readMetadata();
    const meta = metadata.notes.find((note) => note.id === id);
    if (!meta) return null;
    await writeSafely(inDir(meta.file), toFile(content));
    meta.title = content.title;
    meta.updatedAt = new Date().toISOString();
    meta.diagrams = diagramNames(content.body);
    await writeMetadata(metadata);
    return meta;
  });

export const deleteNote = (id: string) =>
  inTurn(async (): Promise<boolean> => {
    const metadata = await readMetadata();
    const meta = metadata.notes.find((note) => note.id === id);
    if (!meta) return false;
    metadata.notes = metadata.notes.filter((note) => note.id !== id);
    await writeMetadata(metadata);
    await rm(inDir(meta.file), { force: true });
    return true;
  });

export const moveNote = (id: string, groupId: string | null) =>
  inTurn(async (): Promise<boolean> => {
    const metadata = await readMetadata();
    const meta = metadata.notes.find((note) => note.id === id);
    if (!meta || (groupId && !metadata.groups.some((group) => group.id === groupId))) return false;
    meta.groupId = groupId;
    await writeMetadata(metadata);
    return true;
  });

const nameTaken = (groups: Group[], name: string, exceptId?: string) =>
  groups.some((group) => group.id !== exceptId && group.name.toLowerCase() === name.toLowerCase());

export const createGroup = (name: string) =>
  inTurn(async (): Promise<Group | 'taken'> => {
    const metadata = await readMetadata();
    if (nameTaken(metadata.groups, name)) return 'taken';
    const group = { id: randomUUID(), name };
    metadata.groups.push(group);
    await writeMetadata(metadata);
    return group;
  });

export const renameGroup = (id: string, name: string) =>
  inTurn(async (): Promise<Group | 'taken' | null> => {
    const metadata = await readMetadata();
    const group = metadata.groups.find((item) => item.id === id);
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
    if (!metadata.groups.some((group) => group.id === id)) return false;
    metadata.groups = metadata.groups.filter((group) => group.id !== id);
    for (const note of metadata.notes) if (note.groupId === id) note.groupId = null;
    await writeMetadata(metadata);
    return true;
  });
