import type { NoteContent } from './types';

export type SaveStatus = 'saved' | 'saving' | 'error';

// Saves one note shortly after typing stops. Saves never overlap, so an older
// version cannot land after a newer one.
class NoteSaver {
  onStatus: (status: SaveStatus) => void = () => {};
  private unsaved: NoteContent | null = null;
  private timer?: ReturnType<typeof setTimeout>;
  private running: Promise<void> | null = null;

  constructor(private readonly url: string) {}

  get busy() {
    return this.unsaved !== null || this.running !== null;
  }

  async load(): Promise<NoteContent | null> {
    await this.flush();
    if (this.unsaved) return this.unsaved; // the last save failed; keep the user's text
    const response = await fetch(this.url, { cache: 'no-store' });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error('Could not load the note.');
    return response.json();
  }

  change(content: NoteContent) {
    this.unsaved = content;
    this.onStatus('saving');
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 600);
  }

  flush(): Promise<void> {
    clearTimeout(this.timer);
    this.running ??= this.save().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  async remove() {
    clearTimeout(this.timer);
    this.unsaved = null;
    await this.running;
    const response = await fetch(this.url, { method: 'DELETE' });
    if (!response.ok && response.status !== 404) throw new Error('Could not delete the note.');
  }

  private async save() {
    while (this.unsaved) {
      const content = this.unsaved;
      this.unsaved = null;
      const response = await fetch(this.url, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(content),
      }).catch(() => null);

      if (!response?.ok) {
        this.unsaved ??= content;
        this.onStatus('error');
        if (response?.status !== 404) this.timer = setTimeout(() => this.flush(), 3000);
        return;
      }
      if (!this.unsaved) this.onStatus('saved');
    }
  }
}

const savers = new Map<string, NoteSaver>();

export function getSaver(id: string) {
  let saver = savers.get(id);
  if (!saver) savers.set(id, (saver = new NoteSaver(`/api/notes/${id}`)));
  return saver;
}

// Saves every open change now. Returns false if something could not be saved.
export async function saveEverything(): Promise<boolean> {
  const all = [...savers.values()];
  await Promise.all(all.map((saver) => saver.flush()));
  return all.every((saver) => !saver.busy);
}
