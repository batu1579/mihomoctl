import { describe, expect, test } from 'vitest';
import { planConfigMigration } from '../../src/core/migration.js';

describe('planConfigMigration', () => {
  test('非 TTY 环境拒绝迁移动作', async () => {
    const result = await planConfigMigration({
      activeConfigPath: '/etc/mihomo/config.yaml',
      profilesDir: '/etc/mihomo/profiles',
      tty: { stdin: false, stdout: false }
    });

    expect(result).toEqual({
      ok: false,
      error: {
        code: 'TTY_REQUIRED',
        message: '检测到 /etc/mihomo/config.yaml 是普通文件；非 TTY 环境不会执行迁移，请运行 mihomoctl config。'
      }
    });
  });

  test('TTY 环境返回完整迁移计划且不访问真实文件系统', async () => {
    const result = await planConfigMigration({
      activeConfigPath: '/etc/mihomo/config.yaml',
      profilesDir: '/etc/mihomo/profiles',
      tty: { stdin: true, stdout: true },
      clock: { now: () => new Date('2026-07-02T00:00:00.000Z') }
    });

    expect(result).toEqual({
      ok: true,
      value: {
        activeConfigPath: '/etc/mihomo/config.yaml',
        backupPath: '/etc/mihomo/config.yaml.mihomoctl-20260702000000000.bak',
        importedProfilePath: '/etc/mihomo/profiles/imported-20260702000000000.yaml',
        steps: [
          { kind: 'backup-active-config', source: '/etc/mihomo/config.yaml', destination: '/etc/mihomo/config.yaml.mihomoctl-20260702000000000.bak' },
          { kind: 'import-active-config', source: '/etc/mihomo/config.yaml', destination: '/etc/mihomo/profiles/imported-20260702000000000.yaml' },
          { kind: 'validate-imported-profile', path: '/etc/mihomo/profiles/imported-20260702000000000.yaml' },
          { kind: 'replace-active-symlink', targetProfilePath: '/etc/mihomo/profiles/imported-20260702000000000.yaml', activeConfigPath: '/etc/mihomo/config.yaml' },
          { kind: 'restart-mihomo-service', service: 'mihomo' },
          { kind: 'show-status' }
        ]
      }
    });
  });
});
