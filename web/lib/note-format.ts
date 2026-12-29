import type { Diagram, NoteContent } from './types';

// A note file looks like this:
//
//   # Title
//
//   Markdown text...
//
//   ```excalidraw
//   {"name":"Architecture","background":"#ffffff","elements":[...],"files":{}}
//   ```
//
//   More text...

export function toFile({ title, body }: NoteContent): string {
  return `# ${title.replace(/\s+/g, ' ').trim()}\n\n${body}\n`;
}

export function fromFile(file: string): NoteContent {
  const text = file.replaceAll('\r\n', '\n');
  const heading = text.match(/^# ?(.*)(?:\n\n?|$)/);
  return {
    title: heading?.[1] ?? '',
    body: text.slice(heading?.[0].length ?? 0).replace(/\n$/, ''),
  };
}

export function parseDiagram(json: string): Diagram | null {
  try {
    const value = JSON.parse(json);
    const valid =
      typeof value?.name === 'string' &&
      typeof value.background === 'string' &&
      Array.isArray(value.elements) &&
      typeof value.files === 'object' &&
      value.files !== null;
    return valid ? value : null;
  } catch {
    return null;
  }
}

// JSON.stringify output is always one line, so it cannot close the block early.
export const diagramToMarkdown = (json: string) => `\`\`\`excalidraw\n${json}\n\`\`\``;

export type BodyPart = { type: 'text' | 'diagram'; value: string };

// Splits a note into its text and diagram parts, in order.
export function splitBody(body: string): BodyPart[] {
  const parts: BodyPart[] = [];
  let end = 0;
  for (const match of body.matchAll(/^```excalidraw\n(.*)\n```$/gm)) {
    if (!parseDiagram(match[1])) continue; // not ours: leave it as ordinary text
    parts.push({ type: 'text', value: body.slice(end, match.index) });
    parts.push({ type: 'diagram', value: match[1] });
    end = match.index + match[0].length;
  }
  parts.push({ type: 'text', value: body.slice(end) });
  return parts.filter((part) => part.value.trim());
}

export const diagramNames = (body: string) =>
  splitBody(body)
    .filter((part) => part.type === 'diagram')
    .map((part) => parseDiagram(part.value)!.name);
