import { posix as pathPosix } from 'node:path';

export const DEFAULT_ACTIVE_CONFIG_PATH = '/etc/mihomo/config.yaml';
export const DEFAULT_PROFILES_DIR = '/etc/mihomo/profiles';

const PROFILE_FILE_EXTENSIONS = new Set(['.yaml', '.yml']);

export function isProfileFileName(name: string): boolean {
  if (name.length === 0 || name.includes('/') || name.includes('\\')) {
    return false;
  }

  return pathPosix.basename(name) === name && PROFILE_FILE_EXTENSIONS.has(pathPosix.extname(name));
}
