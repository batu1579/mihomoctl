import { posix as pathPosix } from 'node:path';
import type { ClockPort, FileSystemPort } from './dependencies.js';

export interface ReplaceActiveConfigSymlinkOptions {
  activeConfigPath: string;
  targetProfilePath: string;
  fs: Pick<FileSystemPort, 'symlink' | 'rename' | 'rm'>;
  clock: Pick<ClockPort, 'now'>;
}

export async function replaceActiveConfigSymlink(options: ReplaceActiveConfigSymlinkOptions): Promise<void> {
  const temporarySymlinkPath = buildTemporarySymlinkPath(options.activeConfigPath, options.clock.now());

  await options.fs.symlink(options.targetProfilePath, temporarySymlinkPath);

  try {
    await options.fs.rename(temporarySymlinkPath, options.activeConfigPath);
  } catch (error: unknown) {
    await cleanupTemporarySymlink(options.fs, temporarySymlinkPath);
    throw error;
  }
}

async function cleanupTemporarySymlink(
  fs: Pick<FileSystemPort, 'rm'>,
  temporarySymlinkPath: string
): Promise<void> {
  try {
    await fs.rm(temporarySymlinkPath, { force: true });
  } catch {
    // 清理失败不覆盖原始 rename 错误。
  }
}

function buildTemporarySymlinkPath(activeConfigPath: string, now: Date): string {
  const directory = pathPosix.dirname(activeConfigPath);
  const basename = pathPosix.basename(activeConfigPath);

  return pathPosix.join(directory, `.${basename}.mihomoctl-${formatTimestamp(now)}.tmp`);
}

function formatTimestamp(date: Date): string {
  return [
    date.getUTCFullYear().toString(),
    pad2(date.getUTCMonth() + 1),
    pad2(date.getUTCDate()),
    pad2(date.getUTCHours()),
    pad2(date.getUTCMinutes()),
    pad2(date.getUTCSeconds()),
    pad3(date.getUTCMilliseconds())
  ].join('');
}

function pad2(value: number): string {
  return value.toString().padStart(2, '0');
}

function pad3(value: number): string {
  return value.toString().padStart(3, '0');
}
