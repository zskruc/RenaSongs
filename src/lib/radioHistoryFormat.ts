export interface RadioHistoryEntry {
  id: number;
  station: string;
  title: string;
  artist: string;
  heardAt: number;
}

function csvCell(value: string): string {
  // ICY metadata comes from third parties. Keep spreadsheet cells as text.
  const text = /^[\s\uFEFF]*[=+\-@]|^[\t\r\n]/u.test(value) ? "'" + value : value;
  return '"' + text.replace(/"/g, '""') + '"';
}

export function radioHistoryCsv(entries: RadioHistoryEntry[]): string {
  return '\uFEFF' + [
    'time,station,artist,title',
    ...entries.map((row) => [new Date(row.heardAt).toISOString(), row.station, row.artist, row.title].map(csvCell).join(',')),
  ].join('\r\n') + '\r\n';
}
