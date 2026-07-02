import { describe, expect, test } from 'vitest';
import {
  executeConfigMigration,
  planConfigMigration,
  type ConfigMigrationPlan,
  type ExecuteConfigMigrationDependencies
} from '../../src/core/migration.js';
import type { ProcessPort } from '../../src/core/dependencies.js';
import { err, ok, type Result } from '../../src/core/result.js';

const activeConfigPath = '/etc/mihomo/config.yaml';
const profilesDir = '/etc/mihomo/profiles';

function createPlan(): ConfigMigrationPlan {
  return {
    activeConfigPath,
    backupPath: '/etc/mihomo/config.yaml.mihomoctl-20260702000000000.bak',
    importedProfilePath: '/etc/mihomo/profiles/imported-20260702000000000.yaml',
    steps: [
      {
        kind: 'backup-active-config',
        source: activeConfigPath,
        destination: '/etc/mihomo/config.yaml.mihomoctl-20260702000000000.bak'
      },
      {
        kind: 'import-active-config',
        source: activeConfigPath,
        destination: '/etc/mihomo/profiles/imported-20260702000000000.yaml'
      },
      {
        kind: 'validate-imported-profile',
        path: '/etc/mihomo/profiles/imported-20260702000000000.yaml'
      },
      {
        kind: 'replace-active-symlink',
        targetProfilePath: '/etc/mihomo/profiles/imported-20260702000000000.yaml',
        activeConfigPath
      },
      {
        kind: 'restart-mihomo-service',
        service: 'mihomo'
      },
      {
        kind: 'show-status'
      }
    ]
  };
}

function createMigrationFs(operations: string[]): ExecuteConfigMigrationDependencies['fs'] {
  const written = new Map<string, string>();

  return {
    readFile: async (path: string) => {
      operations.push(`read ${path}`);
      return written.get(path) ?? 'proxies: []\n';
    },
    writeFile: async (path: string, data: string) => {
      operations.push(`write ${path}`);
      written.set(path, data);
    },
    copyFile: async (source: string, destination: string) => {
      operations.push(`backup ${source} ${destination}`);
    },
    symlink: async (target: string, path: string) => {
      operations.push(`symlink ${target} ${path}`);
    },
    rename: async (source: string, destination: string) => {
      operations.push(`rename ${source} ${destination}`);
    },
    rm: async () => undefined,
    mkdir: async () => undefined,
    mkdtemp: async () => '/tmp/mihomoctl-validate'
  };
}

function createProcess(): ProcessPort {
  return {
    execFile: async () => ({ exitCode: 0, stdout: '', stderr: '' })
  };
}

function createDeps(options: {
  readonly operations: string[];
  readonly validateResult?: Result<void>;
  readonly replaceError?: Error;
}): ExecuteConfigMigrationDependencies {
  return {
    fs: createMigrationFs(options.operations),
    process: createProcess(),
    clock: {
      now: () => new Date('2026-07-02T00:00:00.000Z')
    },
    validateConfig: async (yamlText: string, targetProfilePath: string): Promise<Result<void>> => {
      options.operations.push(`validate ${targetProfilePath} ${yamlText.includes('external-controller: 127.0.0.1:9090')}`);
      return options.validateResult ?? ok(undefined);
    },
    replaceSymlink: async ({ activeConfigPath: source, targetProfilePath }) => {
      options.operations.push(`replace ${source} ${targetProfilePath}`);

      if (options.replaceError !== undefined) {
        throw options.replaceError;
      }
    },
    restartService: async () => {
      options.operations.push('restart');
    },
    showStatus: async () => {
      options.operations.push('status');
    }
  };
}

describe('migration flow', () => {
  test('planConfigMigration 保留现有 timestamp 计划行为', async () => {
    const result = await planConfigMigration({
      activeConfigPath,
      profilesDir,
      tty: { stdin: true, stdout: true },
      clock: { now: () => new Date('2026-07-02T00:00:00.000Z') }
    });

    expect(result).toEqual({
      ok: true,
      value: createPlan()
    });
  });

  test('executeConfigMigration 按备份读取写入校验替换重启状态顺序执行', async () => {
    const operations: string[] = [];

    const result = await executeConfigMigration(createPlan(), createDeps({ operations }));

    expect(result).toEqual({ ok: true, value: undefined });
    expect(operations).toEqual([
      'backup /etc/mihomo/config.yaml /etc/mihomo/config.yaml.mihomoctl-20260702000000000.bak',
      'read /etc/mihomo/config.yaml',
      'write /etc/mihomo/profiles/imported-20260702000000000.yaml',
      'validate /etc/mihomo/profiles/imported-20260702000000000.yaml true',
      'replace /etc/mihomo/config.yaml /etc/mihomo/profiles/imported-20260702000000000.yaml',
      'restart',
      'status'
    ]);
  });

  test('校验失败时不替换 symlink 且不重启', async () => {
    const operations: string[] = [];

    const result = await executeConfigMigration(createPlan(), createDeps({
      operations,
      validateResult: err('VALIDATION_FAILED', 'mihomo 配置校验失败: broken yaml')
    }));

    expect(result).toEqual({
      ok: false,
      error: {
        code: 'VALIDATION_FAILED',
        message: 'mihomo 配置校验失败: broken yaml'
      }
    });
    expect(operations).toEqual([
      'backup /etc/mihomo/config.yaml /etc/mihomo/config.yaml.mihomoctl-20260702000000000.bak',
      'read /etc/mihomo/config.yaml',
      'write /etc/mihomo/profiles/imported-20260702000000000.yaml',
      'validate /etc/mihomo/profiles/imported-20260702000000000.yaml true'
    ]);
  });

  test('替换 symlink 失败时不重启且不显示 status', async () => {
    const operations: string[] = [];

    const result = await executeConfigMigration(createPlan(), createDeps({
      operations,
      replaceError: new Error('rename failed')
    }));

    expect(result).toEqual({
      ok: false,
      error: {
        code: 'COMMAND_FAILED',
        message: '更新 active config symlink 失败：rename failed'
      }
    });
    expect(operations).toEqual([
      'backup /etc/mihomo/config.yaml /etc/mihomo/config.yaml.mihomoctl-20260702000000000.bak',
      'read /etc/mihomo/config.yaml',
      'write /etc/mihomo/profiles/imported-20260702000000000.yaml',
      'validate /etc/mihomo/profiles/imported-20260702000000000.yaml true',
      'replace /etc/mihomo/config.yaml /etc/mihomo/profiles/imported-20260702000000000.yaml'
    ]);
  });
});
