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
};

export type Group = { id: string; name: string };
