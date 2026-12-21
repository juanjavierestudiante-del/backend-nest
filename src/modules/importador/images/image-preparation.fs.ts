import { constants } from 'node:fs';
import {
  lstat,
  mkdir,
  open,
  readdir,
  realpath,
  rename,
  rm,
  stat,
  unlink,
} from 'node:fs/promises';
import path from 'node:path';

export interface PreparationFileStat {
  isFile(): boolean;
  isDirectory(): boolean;
  isSymbolicLink(): boolean;
  size: number;
  mtimeMs: number;
}

/**
 * Small filesystem port so storage failures (disk full, permission errors,
 * partial renames, symlinks) can be exercised deterministically without
 * touching the real disk.
 *
 * Durability guarantees (real implementation):
 * - `writeFile` opens with `O_CREAT | O_EXCL | O_NOFOLLOW` when supported,
 *   writes, and calls `fsync` on the file descriptor before closing.
 * - `readFile` opens with `O_NOFOLLOW` when supported so a leaf symlink is not
 *   followed.
 * - `lstat` never follows symlinks; `realpath` is available for containment
 *   checks.
 * - `rename` is atomic within the same filesystem under POSIX semantics.
 * - `syncDirectory` performs best-effort `fsync` on the parent directory after
 *   a rename so the directory entry is durable on filesystems/OSes that
 *   support directory fsync (Linux/macOS). Windows and some network
 *   filesystems do not support it; unsupported errors are ignored and the
 *   guarantee degrades to rename atomicity only. Hardware/filesystem caches
 *   that lie about flushes are outside the software guarantee.
 */
export interface PreparationFileSystem {
  readonly kind: 'real' | 'test';
  mkdir(dirPath: string, options?: { recursive?: boolean; mode?: number }): Promise<void>;
  readFile(filePath: string): Promise<Buffer>;
  writeFile(filePath: string, data: Buffer | string, options?: { mode?: number }): Promise<void>;
  rename(oldPath: string, newPath: string): Promise<void>;
  unlink(filePath: string): Promise<void>;
  rm(targetPath: string, options?: { recursive?: boolean; force?: boolean }): Promise<void>;
  readdir(dirPath: string): Promise<string[]>;
  stat(targetPath: string): Promise<PreparationFileStat>;
  lstat(targetPath: string): Promise<PreparationFileStat>;
  realpath(targetPath: string): Promise<string>;
  syncDirectory(dirPath: string): Promise<void>;
}

const UNSUPPORTED_DIRECTORY_FSYNC_CODES = new Set([
  'EISDIR',
  'EINVAL',
  'EPERM',
  'ENOTSUP',
  'EOPNOTSUPP',
  'EBADF',
  'ENOSYS',
]);

export function isUnsupportedDirectoryFsyncError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof (error as { code?: unknown }).code === 'string' &&
    UNSUPPORTED_DIRECTORY_FSYNC_CODES.has((error as { code: string }).code)
  );
}

function toFileStat(info: Awaited<ReturnType<typeof stat>>): PreparationFileStat {
  return {
    isFile: () => info.isFile(),
    isDirectory: () => info.isDirectory(),
    isSymbolicLink: () => info.isSymbolicLink(),
    size: Number(info.size),
    mtimeMs: Number(info.mtimeMs),
  };
}

const O_NOFOLLOW = constants.O_NOFOLLOW ?? 0;

export const nodePreparationFileSystem: PreparationFileSystem = {
  kind: 'real',
  async mkdir(dirPath, options) {
    await mkdir(dirPath, options);
  },
  async readFile(filePath) {
    const handle = await open(filePath, constants.O_RDONLY | O_NOFOLLOW);
    try {
      return await handle.readFile();
    } finally {
      await handle.close();
    }
  },
  async writeFile(filePath, data, options) {
    const flags =
      constants.O_WRONLY |
      constants.O_CREAT |
      constants.O_EXCL |
      O_NOFOLLOW;
    const handle = await open(filePath, flags, options?.mode ?? 0o600);
    try {
      await handle.writeFile(data);
      await handle.sync();
    } finally {
      await handle.close();
    }
  },
  async rename(oldPath, newPath) {
    await rename(oldPath, newPath);
  },
  async unlink(filePath) {
    await unlink(filePath);
  },
  async rm(targetPath, options) {
    await rm(targetPath, options);
  },
  async readdir(dirPath) {
    return readdir(dirPath);
  },
  async stat(targetPath) {
    return toFileStat(await stat(targetPath));
  },
  async lstat(targetPath) {
    return toFileStat(await lstat(targetPath));
  },
  async realpath(targetPath) {
    return realpath(targetPath);
  },
  async syncDirectory(dirPath) {
    try {
      const handle = await open(dirPath, constants.O_RDONLY | O_NOFOLLOW);
      try {
        await handle.sync();
      } finally {
        await handle.close();
      }
    } catch (error) {
      if (isUnsupportedDirectoryFsyncError(error)) return;
      throw error;
    }
  },
};

export function normalizeStorageError(error: unknown): NodeJS.ErrnoException {
  if (error instanceof Error) return error as NodeJS.ErrnoException;
  return new Error(
    typeof error === 'string' ? error : 'Error de almacenamiento desconocido.',
  ) as NodeJS.ErrnoException;
}

export function isPathInsideRoot(root: string, candidate: string): boolean {
  const resolvedRoot = path.resolve(root);
  const resolvedCandidate = path.resolve(candidate);
  return (
    resolvedCandidate === resolvedRoot ||
    resolvedCandidate.startsWith(`${resolvedRoot}${path.sep}`)
  );
}

export function joinSafePath(root: string, ...parts: string[]): string {
  const resolvedRoot = path.resolve(root);
  const resolved = path.resolve(resolvedRoot, ...parts);
  if (!isPathInsideRoot(resolvedRoot, resolved)) {
    throw new Error('Ruta de almacenamiento fuera del directorio permitido.');
  }
  return resolved;
}
