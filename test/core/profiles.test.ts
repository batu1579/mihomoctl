import { describe, expect, test } from 'vitest';
import { isProfileFileName } from '../../src/core/paths.js';
import { listProfiles, resolveProfileName } from '../../src/core/profiles.js';

describe('profile 文件', () => {
  test('只接受 profiles 目录内的 yaml 和 yml 文件名', () => {
    expect(isProfileFileName('korea.yaml')).toBe(true);
    expect(isProfileFileName('us.yml')).toBe(true);
    expect(isProfileFileName('../secret.yaml')).toBe(false);
    expect(isProfileFileName('mihomo.json')).toBe(false);
  });

  test('列出全部 yaml 和 yml profile 并标记当前 symlink 目标', async () => {
    const fs = {
      readDir: async () => ['korea.yaml', 'us.yml', 'readme.txt'],
      realPath: async (path: string) => path === '/etc/mihomo/config.yaml'
        ? '/etc/mihomo/profiles/us.yml'
        : path,
      lstat: async (path: string) => ({
        isSymbolicLink: path === '/etc/mihomo/config.yaml',
        isFile: path !== '/etc/mihomo/profiles/readme.txt'
      })
    };

    const profiles = await listProfiles({
      fs,
      profilesDir: '/etc/mihomo/profiles',
      activeConfigPath: '/etc/mihomo/config.yaml'
    });

    expect(profiles).toEqual([
      { name: 'korea.yaml', path: '/etc/mihomo/profiles/korea.yaml', active: false },
      { name: 'us.yml', path: '/etc/mihomo/profiles/us.yml', active: true }
    ]);
  });

  test('把 profile 文件名解析到指定 profiles 目录内', () => {
    expect(resolveProfileName('/etc/mihomo/profiles', 'korea.yaml')).toBe('/etc/mihomo/profiles/korea.yaml');
  });
});
