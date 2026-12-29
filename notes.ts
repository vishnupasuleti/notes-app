import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

export type Note = { name: string; text: string };

// Reads every .md file in a folder, in filename order.
export async function loadNotes(dir: string): Promise<Note[]> {
  const names = (await readdir(dir)).filter((name) => name.endsWith('.md')).sort();
  if (names.length === 0) throw new Error(`No .md files found in "${dir}".`);

  return Promise.all(
    names.map(async (name) => ({
      name,
      text: (await readFile(join(dir, name), 'utf8')).trim(),
    })),
  );
}

// Turns the notes into instructions for the model.
export function buildInstructions(notes: Note[]): string {
  const context = notes
    .map(({ name, text }) => `<note file="${name}">\n${text}\n</note>`)
    .join('\n\n');

  return `Answer the question using only the notes below.
- Notes are in order, oldest first. If notes conflict, the later note wins.
- An idea is not a decision. Do not present it as one.
- If the notes do not contain the answer, say "The notes don't say."
- End with the file names you used, like: Sources: 01-plan.md

${context}`;
}
