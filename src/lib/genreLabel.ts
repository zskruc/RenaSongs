const wordCharacter = /[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{M}\p{N}]/u;

/** Detect a native line break inside a word, even when layout trims spaces. */
export function breaksGenreWord(name: string, lines: readonly { text: string }[]): boolean {
  let offset = 0;
  for (const { text } of lines.slice(0, -1)) {
    const line = text.trim();
    if (!line) continue;
    const start = name.indexOf(line, offset);
    if (start < 0 || name.slice(offset, start).trim()) return false;
    offset = start + line.length;
    if (wordCharacter.test(name[offset - 1] ?? '') && wordCharacter.test(name[offset] ?? '')) return true;
  }
  return false;
}
