export type DiffPart = { text: string; changed: boolean };

// Marks which words of `after` are new compared with `before`.
export function markNewWords(before: string, after: string): DiffPart[] {
  const a = before.split(/(\s+)/);
  const b = after.split(/(\s+)/);
  // Comparing very long texts word by word is slow, so show those unmarked.
  if (a.length * b.length > 4_000_000) return [{ text: after, changed: false }];

  // common[i][j]: the most words a[i..] and b[j..] have in common, in order.
  const common = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      common[i][j] = a[i] === b[j] ? common[i + 1][j + 1] + 1 : Math.max(common[i + 1][j], common[i][j + 1]);
    }
  }

  const parts: DiffPart[] = [];
  let i = 0;
  for (let j = 0; j < b.length; j++) {
    while (i < a.length && a[i] !== b[j] && common[i + 1][j] >= common[i][j + 1]) i++;
    const same = i < a.length && a[i] === b[j];
    if (same) i++;
    parts.push({ text: b[j], changed: !same && b[j].trim() !== '' });
  }
  return parts;
}
