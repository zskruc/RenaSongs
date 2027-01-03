/** Count the bytes File.write(string) emits without allocating a second copy of a large backup. */
export function utf8Bytes(text: string): number {
  let bytes = text.length;
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    if (unit < 0x80) continue;
    if (unit < 0x800) { bytes++; continue; }
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) i++;
    }
    bytes += 2;
  }
  return bytes;
}

export const MAX_BACKUP_BYTES = 40_000_000;

export function assertBackupFits(text: string): void {
  if (text.length > MAX_BACKUP_BYTES || utf8Bytes(text) > MAX_BACKUP_BYTES) {
    throw new Error('Backup file is too large');
  }
}

/** JSON.stringify strips undefined keys. A normalized basic backup never contains metadata. */
export function metadataByteBudget(basic: object): number {
  const left = MAX_BACKUP_BYTES - utf8Bytes(JSON.stringify(basic)) - ',"metadata":'.length;
  if (left <= 0) throw new Error('Backup file is too large');
  return left;
}
