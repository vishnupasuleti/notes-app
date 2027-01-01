import type { Group, NoteState } from './types';

// Decides what sync does with one note. It compares three versions: the note after the last
// sync (base), on this computer (local) and in Google Drive (remote). Nothing is changed here.

export type Merged = {
  text: 'same' | 'upload' | 'download' | 'conflict';
  groupId: string | null;
  deletedAt: string | null;
};

// The side that changed wins. If both did, Google Drive wins.
function pick<T>(base: T | undefined, local: T, remote: T): T {
  return base !== undefined && remote === base ? local : remote;
}

export function mergeNote(base: NoteState | null, local: NoteState, remote: NoteState): Merged {
  const localEdited = local.md5 !== base?.md5;
  const remoteEdited = remote.md5 !== base?.md5;
  const text =
    local.md5 === remote.md5 ? 'same' : !remoteEdited ? 'upload' : !localEdited ? 'download' : 'conflict';

  let deletedAt: string | null;
  if (local.deletedAt && remote.deletedAt) {
    deletedAt = remote.deletedAt;
  } else {
    deletedAt = pick(base?.deletedAt, local.deletedAt, remote.deletedAt);
    // Deleted on one computer but edited on the other: keep the note.
    const otherSideEdited = local.deletedAt ? remoteEdited : localEdited;
    if (deletedAt && otherSideEdited) deletedAt = null;
  }
  return { text, groupId: pick(base?.groupId, local.groupId, remote.groupId), deletedAt };
}

const sameName = (a: Group, b: Group) => a.name.toLowerCase() === b.name.toLowerCase();

// replaced maps a group made on this computer to the group in Google Drive with the same name.
export function mergeGroups(base: Group[], local: Group[], remote: Group[]) {
  const replaced = new Map<string, string>();
  const groups = remote.map((theirs): Group => {
    const before = base.find((group) => group.id === theirs.id);
    const ours = local.find((group) => group.id === theirs.id);
    if (!ours) return theirs;
    return {
      id: theirs.id,
      name: pick(before?.name, ours.name, theirs.name),
      deletedAt: pick(before?.deletedAt, ours.deletedAt, theirs.deletedAt),
    };
  });
  for (const ours of local) {
    if (remote.some((group) => group.id === ours.id)) continue;
    const twin = ours.deletedAt ? undefined : groups.find((group) => !group.deletedAt && sameName(group, ours));
    if (twin) replaced.set(ours.id, twin.id);
    else groups.push(ours);
  }
  return { groups, replaced };
}
