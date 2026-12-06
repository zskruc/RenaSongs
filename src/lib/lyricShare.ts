/** Format the selected lyrics in song order with optional track attribution. */
export function lyricsShareText(
  lines: readonly { value: string }[],
  picked: Iterable<number>,
  title?: string,
  artist?: string,
): string {
  const text = [...new Set(picked)]
    .filter((index) => Number.isInteger(index) && index >= 0 && index < lines.length)
    .sort((a, b) => a - b)
    .map((index) => lines[index].value.trim())
    .filter(Boolean)
    .join('\n');
  if (!text) return '';
  const attribution = [title?.trim(), artist?.trim()].filter(Boolean).join(' · ');
  return attribution ? `${text}\n\n— ${attribution}` : text;
}
