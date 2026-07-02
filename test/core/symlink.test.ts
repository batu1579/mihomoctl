import { describe, expect, test } from 'vitest';
import { replaceActiveConfigSymlink } from '../../src/core/symlink.js';

describe('replaceActiveConfigSymlink', () => {
  test('先创建临时 symlink 再 rename 覆盖 config.yaml', async () => {
    const operations: string[] = [];
    await replaceActiveConfigSymlink({
      activeConfigPath: '/etc/mihomo/config.yaml',
      targetProfilePath: '/etc/mihomo/profiles/korea.yaml',
      fs: {
        symlink: async (target, path) => operations.push(`symlink ${target} ${path}`),
        rename: async (from, to) => operations.push(`rename ${from} ${to}`)
      },
      clock: { now: () => new Date('2026-07-02T00:00:00.000Z') }
    });

    expect(operations).toEqual([
      'symlink /etc/mihomo/profiles/korea.yaml /etc/mihomo/.config.yaml.mihomoctl-20260702000000000.tmp',
      'rename /etc/mihomo/.config.yaml.mihomoctl-20260702000000000.tmp /etc/mihomo/config.yaml'
    ]);
  });

  test('临时 symlink 总是在 active config 同目录', async () => {
    const paths: string[] = [];
    await replaceActiveConfigSymlink({
      activeConfigPath: '/custom/mihomo/current/config.yaml',
      targetProfilePath: '/custom/mihomo/profiles/us.yml',
      fs: {
        symlink: async (_target, path) => {
          paths.push(path);
        },
        rename: async () => undefined
      },
      clock: { now: () => new Date('2026-07-02T01:02:03.004Z') }
    });

    expect(paths).toEqual(['/custom/mihomo/current/.config.yaml.mihomoctl-20260702010203004.tmp']);
  });
});
