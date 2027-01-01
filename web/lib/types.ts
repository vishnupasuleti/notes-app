export type NoteContent = {
  title: string;
  body: string; // Markdown. Diagrams are ```excalidraw code blocks inside it.
};

export type Diagram = {
  name: string;
  background: string;
  elements: unknown[]; // Excalidraw's own data
  files: Record<string, unknown>; // images pasted into the drawing
};

// One entry in metadata.json: maps a note id to its .md file.
export type NoteMeta = {
  id: string;
  title: string;
  file: string;
  createdAt: string;
  updatedAt: string;
  diagrams: string[]; // names, in the order they appear
  groupId: string | null;
  deletedAt: string | null; // deleting only sets this; the .md file always stays
  sync?: SyncedState; // how the note looked in Google Drive after the last sync
};

export type Group = { id: string; name: string; deletedAt: string | null };

// The parts of a note that sync compares.
export type NoteState = { md5: string; groupId: string | null; deletedAt: string | null };
export type SyncedState = NoteState & { fileId: string };

export type SyncResult = {
  uploaded: number;
  downloaded: number;
  conflicts: { id: string; title: string }[]; // the copies to merge by hand
  changedIds: string[]; // notes that are different on this computer now
  error: string | null;
};
