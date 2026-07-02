import { posix as pathPosix } from 'node:path';
import type { FileSystemPort } from './dependencies.js';
import { DEFAULT_ACTIVE_CONFIG_PATH, DEFAULT_PROFILES_DIR, isProfileFileName } from './paths.js';

export interface ProfileSummary {
  name: string;
  path: string;
  active: boolean;
}

export interface ProfileListResult {
  profiles: ProfileSummary[];
  activeProfilePath: string;
  activeProfileInProfilesDir: boolean;
}

export interface ListProfilesOptions {
  fs: Pick<FileSystemPort, 'readdir' | 'realpath' | 'lstat'>;
  profilesDir?: string;
  activeConfigPath?: string;
}

export function resolveProfileName(profilesDir: string, name: string): string {
  if (!isProfileFileName(name)) {
    throw new Error(`无效 profile 文件名: ${name}`);
  }

  return pathPosix.join(profilesDir, name);
}

export async function listProfiles(options: ListProfilesOptions): Promise<ProfileListResult> {
  const profilesDir = options.profilesDir ?? DEFAULT_PROFILES_DIR;
  const activeConfigPath = options.activeConfigPath ?? DEFAULT_ACTIVE_CONFIG_PATH;
  const activeConfigStat = await options.fs.lstat(activeConfigPath);

  if (!activeConfigStat.isSymbolicLink()) {
    throw new Error(`${activeConfigPath} 必须是 symlink`);
  }

  const activeProfilePath = await options.fs.realpath(activeConfigPath);
  const names = await options.fs.readdir(profilesDir);
  const profiles: ProfileSummary[] = [];

  for (const name of names) {
    if (!isProfileFileName(name)) {
      continue;
    }

    const profilePath = resolveProfileName(profilesDir, name);
    const profileStat = await options.fs.lstat(profilePath);

    if (!profileStat.isFile()) {
      continue;
    }

    profiles.push({
      name,
      path: profilePath,
      active: await options.fs.realpath(profilePath) === activeProfilePath
    });
  }

  profiles.sort((left, right) => compareProfileName(left.name, right.name));

  return {
    profiles,
    activeProfilePath,
    activeProfileInProfilesDir: isInsideDirectory(profilesDir, activeProfilePath)
  };
}

function compareProfileName(left: string, right: string): number {
  if (left < right) {
    return -1;
  }

  if (left > right) {
    return 1;
  }

  return 0;
}

function isInsideDirectory(directory: string, target: string): boolean {
  const relativePath = pathPosix.relative(pathPosix.resolve(directory), pathPosix.resolve(target));

  return relativePath === '' || (!relativePath.startsWith('../') && relativePath !== '..' && !pathPosix.isAbsolute(relativePath));
}
