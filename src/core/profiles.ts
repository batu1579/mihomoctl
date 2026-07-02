import { posix as pathPosix } from 'node:path';
import { DEFAULT_ACTIVE_CONFIG_PATH, DEFAULT_PROFILES_DIR, isProfileFileName } from './paths.js';

export interface ProfileSummary {
  name: string;
  path: string;
  active: boolean;
}

export interface ProfileFileStat {
  isFile: boolean;
  isSymbolicLink: boolean;
}

export interface ProfileFileSystem {
  readDir(path: string): Promise<readonly string[]>;
  realPath(path: string): Promise<string>;
  lstat(path: string): Promise<ProfileFileStat>;
}

export interface ListProfilesOptions {
  fs: ProfileFileSystem;
  profilesDir?: string;
  activeConfigPath?: string;
}

export function resolveProfileName(profilesDir: string, name: string): string {
  if (!isProfileFileName(name)) {
    throw new Error(`无效 profile 文件名: ${name}`);
  }

  return pathPosix.join(profilesDir, name);
}

export async function listProfiles(options: ListProfilesOptions): Promise<readonly ProfileSummary[]> {
  const profilesDir = options.profilesDir ?? DEFAULT_PROFILES_DIR;
  const activeConfigPath = options.activeConfigPath ?? DEFAULT_ACTIVE_CONFIG_PATH;
  const activeConfigStat = await options.fs.lstat(activeConfigPath);

  if (!activeConfigStat.isSymbolicLink) {
    throw new Error(`${activeConfigPath} 必须是 symlink`);
  }

  const activeProfilePath = await options.fs.realPath(activeConfigPath);
  const names = await options.fs.readDir(profilesDir);
  const profiles: ProfileSummary[] = [];

  for (const name of names) {
    if (!isProfileFileName(name)) {
      continue;
    }

    const profilePath = resolveProfileName(profilesDir, name);
    const profileStat = await options.fs.lstat(profilePath);

    if (!profileStat.isFile) {
      continue;
    }

    profiles.push({
      name,
      path: profilePath,
      active: await options.fs.realPath(profilePath) === activeProfilePath
    });
  }

  return profiles;
}
