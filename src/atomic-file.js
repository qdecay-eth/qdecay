// Atomic JSON/text persistence (QD-10/QD-12): write to a temp file in the
// same directory, fsync it, rename over the target, then fsync the
// directory best-effort. A crash therefore leaves either the old complete
// file or the new complete file, never a torn write. This is not a
// database: it does not make concurrent writers safe, so exactly one
// indexer / relayer process may own a given state file.

import {
  closeSync,
  fsyncSync,
  mkdirSync,
  openSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { randomBytes } from 'node:crypto';

export function writeFileAtomic(file, contents) {
  const dir = dirname(file);
  mkdirSync(dir, { recursive: true });
  const tmp = join(
    dir,
    `.${file.split(/[\\/]/).pop()}.tmp-${process.pid}-${randomBytes(6).toString('hex')}`
  );
  let fd;
  try {
    fd = openSync(tmp, 'w', 0o600);
    writeFileSync(fd, contents);
    fsyncSync(fd);
    closeSync(fd);
    fd = undefined;
    renameSync(tmp, file);
  } catch (err) {
    if (fd !== undefined) {
      try { closeSync(fd); } catch { /* already closed */ }
    }
    try { unlinkSync(tmp); } catch { /* temp may not exist */ }
    throw err;
  }
  // Best-effort directory fsync so the rename itself is durable. Some
  // filesystems/platforms reject fsync on a directory handle; the rename
  // has already happened, so failure here must not fail the save.
  let dirFd;
  try {
    dirFd = openSync(dir, 'r');
    fsyncSync(dirFd);
  } catch {
    /* best effort only */
  } finally {
    if (dirFd !== undefined) {
      try { closeSync(dirFd); } catch { /* ignore */ }
    }
  }
}

export function writeJsonAtomic(file, value) {
  writeFileAtomic(file, JSON.stringify(value));
}
