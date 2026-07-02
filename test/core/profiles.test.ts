import { describe, expect, test } from 'vitest';
import type { FileStat, FileSystemPort } from '../../src/core/dependencies.js';
import { isProfileFileName } from '../../src/core/paths.js';
import { listProfiles, resolveProfileName } from '../../src/core/profiles.js';

type ProfileFs = Pick<FileSystemPort, 'readdir' | 'realpath' | 'lstat'>;

const activeConfigPath = '/etc/mihomo/config.yaml';
const profilesDir = '/etc/mihomo/profiles';

function stat(options: { file?: boolean; symlink?: boolean }): FileStat {
  return {
    isFile: () => options.file ?? false,
    isDirectory: () => false,
    isSymbolicLink: () => options.symlink ?? false
  };
}

function createFs(options: {
  entries: readonly string[];
  activeTarget: string;
  regularFiles: ReadonlySet<string>;
  activeConfigIsSymlink?: boolean;
}): ProfileFs {
  return {
    readdir: async () => options.entries,
    realpath: async (path: string) => path === activeConfigPath ? options.activeTarget : path,
    lstat: async (path: string) => {
      if (path === activeConfigPath) {
        return stat({ symlink: options.activeConfigIsSymlink ?? true });
      }

      return stat({ file: options.regularFiles.has(path) });
    }
  };
}

describe('profile 文件', () => {
  test('只接受 profiles 目录内的 yaml 和 yml 文件名', () => {
    expect(isProfileFileName('korea.yaml')).toBe(true);
    expect(isProfileFileName('us.yml')).toBe(true);
    expect(isProfileFileName('')).toBe(false);
    expect(isProfileFileName('../secret.yaml')).toBe(false);
    expect(isProfileFileName('/etc/mihomo/profiles/us.yml')).toBe(false);
    expect(isProfileFileName('nested/us.yml')).toBe(false);
    expect(isProfileFileName('nested\\us.yml')).toBe(false);
    expect(isProfileFileName('mihomo.json')).toBe(false);
  });

  test('列出全部 yaml 和 yml profile 并标记当前 symlink 目标', async () => {
    const fs = createFs({
      entries: ['korea.yaml', 'us.yml', 'readme.txt'],
      activeTarget: '/etc/mihomo/profiles/us.yml',
      regularFiles: new Set(['/etc/mihomo/profiles/korea.yaml', '/etc/mihomo/profiles/us.yml'])
    });

    const result = await listProfiles({
      fs,
      profilesDir,
      activeConfigPath
    });

    expect(result).toEqual({
      profiles: [
        { name: 'korea.yaml', path: '/etc/mihomo/profiles/korea.yaml', active: false },
        { name: 'us.yml', path: '/etc/mihomo/profiles/us.yml', active: true }
      ],
      activeProfilePath: '/etc/mihomo/profiles/us.yml',
      activeProfileInProfilesDir: true
    });
  });

  test('乱序读取时按 profile 文件名稳定排序', async () => {
    const fs = createFs({
      entries: ['us.yml', 'readme.txt', 'korea.yaml'],
      activeTarget: '/etc/mihomo/profiles/korea.yaml',
      regularFiles: new Set(['/etc/mihomo/profiles/korea.yaml', '/etc/mihomo/profiles/us.yml'])
    });

    const result = await listProfiles({
      fs,
      profilesDir,
      activeConfigPath
    });

    expect(result.profiles).toEqual([
      { name: 'korea.yaml', path: '/etc/mihomo/profiles/korea.yaml', active: true },
      { name: 'us.yml', path: '/etc/mihomo/profiles/us.yml', active: false }
    ]);
  });

  test('yaml 和 yml 非普通文件会被跳过', async () => {
    const fs = createFs({
      entries: ['korea.yaml', 'us.yml'],
      activeTarget: '/etc/mihomo/profiles/us.yml',
      regularFiles: new Set(['/etc/mihomo/profiles/us.yml'])
    });

    const result = await listProfiles({
      fs,
      profilesDir,
      activeConfigPath
    });

    expect(result.profiles).toEqual([
      { name: 'us.yml', path: '/etc/mihomo/profiles/us.yml', active: true }
    ]);
  });

  test('active config 非 symlink 时抛出清晰错误', async () => {
    const fs = createFs({
      entries: ['korea.yaml'],
      activeTarget: '/etc/mihomo/profiles/korea.yaml',
      regularFiles: new Set(['/etc/mihomo/profiles/korea.yaml']),
      activeConfigIsSymlink: false
    });

    await expect(listProfiles({
      fs,
      profilesDir,
      activeConfigPath
    })).rejects.toThrow('/etc/mihomo/config.yaml 必须是 symlink');
  });

  test('active config 指向 profiles 外部时返回外部状态', async () => {
    const fs = createFs({
      entries: ['korea.yaml', 'us.yml'],
      activeTarget: '/tmp/external.yaml',
      regularFiles: new Set(['/etc/mihomo/profiles/korea.yaml', '/etc/mihomo/profiles/us.yml'])
    });

    const result = await listProfiles({
      fs,
      profilesDir,
      activeConfigPath
    });

    expect(result).toEqual({
      profiles: [
        { name: 'korea.yaml', path: '/etc/mihomo/profiles/korea.yaml', active: false },
        { name: 'us.yml', path: '/etc/mihomo/profiles/us.yml', active: false }
      ],
      activeProfilePath: '/tmp/external.yaml',
      activeProfileInProfilesDir: false
    });
  });

  test('把 profile 文件名解析到指定 profiles 目录内', () => {
    expect(resolveProfileName(profilesDir, 'korea.yaml')).toBe('/etc/mihomo/profiles/korea.yaml');
  });
});
