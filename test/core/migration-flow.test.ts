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

function createFailingMigrationFs(options: {
  readonly operations: string[];
  readonly failAt: 'backup' | 'read' | 'write';
}): ExecuteConfigMigrationDependencies['fs'] {
  const fs = createMigrationFs(options.operations);

  return {
    ...fs,
    copyFile: async (source: string, destination: string) => {
      options.operations.push(`backup ${source} ${destination}`);

      if (options.failAt === 'backup') {
        throw new Error('copy failed');
      }
    },
    readFile: async (path: string) => {
      options.operations.push(`read ${path}`);

      if (options.failAt === 'read') {
        throw new Error('read failed');
      }

      return 'proxies: []\n';
    },
    writeFile: async (path: string) => {
      options.operations.push(`write ${path}`);

      if (options.failAt === 'write') {
        throw new Error('write failed');
      }
    }
  };
}

function createProcess(): ProcessPort {
  return {
    execFile: async () => ({ exitCode: 0, stdout: '', stderr: '' })
  };
}

function createDeps(options: {
  readonly operations: string[];
  readonly fs?: ExecuteConfigMigrationDependencies['fs'];
  readonly validateResult?: Result<void>;
  readonly replaceError?: Error;
  readonly normalizeError?: Error;
  readonly restartResult?: Result<unknown>;
  readonly statusResult?: Result<unknown>;
}): ExecuteConfigMigrationDependencies {
  return {
    fs: options.fs ?? createMigrationFs(options.operations),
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
      return options.restartResult;
    },
    showStatus: async () => {
      options.operations.push('status');
      return options.statusResult;
    },
    normalizeConfig: (yamlText: string) => {
      if (options.normalizeError !== undefined) {
        throw options.normalizeError;
      }

      return `${yamlText.trim()}\nexternal-controller: 127.0.0.1:9090\n`;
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

  test('备份失败时短路且不读取 active config', async () => {
    const operations: string[] = [];

    const result = await executeConfigMigration(createPlan(), createDeps({
      operations,
      fs: createFailingMigrationFs({ operations, failAt: 'backup' })
    }));

    expect(result).toEqual({
      ok: false,
      error: {
        code: 'COMMAND_FAILED',
        message: '备份 active config 失败：copy failed'
      }
    });
    expect(operations).toEqual([
      'backup /etc/mihomo/config.yaml /etc/mihomo/config.yaml.mihomoctl-20260702000000000.bak'
    ]);
  });

  test('读取 active config 失败时短路且不写入 imported profile', async () => {
    const operations: string[] = [];

    const result = await executeConfigMigration(createPlan(), createDeps({
      operations,
      fs: createFailingMigrationFs({ operations, failAt: 'read' })
    }));

    expect(result).toEqual({
      ok: false,
      error: {
        code: 'COMMAND_FAILED',
        message: '读取 active config 失败：read failed'
      }
    });
    expect(operations).toEqual([
      'backup /etc/mihomo/config.yaml /etc/mihomo/config.yaml.mihomoctl-20260702000000000.bak',
      'read /etc/mihomo/config.yaml'
    ]);
  });

  test('补齐 YAML 失败时短路且不写入 imported profile', async () => {
    const operations: string[] = [];

    const result = await executeConfigMigration(createPlan(), createDeps({
      operations,
      normalizeError: new Error('yaml parse failed')
    }));

    expect(result).toEqual({
      ok: false,
      error: {
        code: 'VALIDATION_FAILED',
        message: 'mihomo 配置解析失败：yaml parse failed'
      }
    });
    expect(operations).toEqual([
      'backup /etc/mihomo/config.yaml /etc/mihomo/config.yaml.mihomoctl-20260702000000000.bak',
      'read /etc/mihomo/config.yaml'
    ]);
  });

  test('写入 imported profile 失败时短路且不校验', async () => {
    const operations: string[] = [];

    const result = await executeConfigMigration(createPlan(), createDeps({
      operations,
      fs: createFailingMigrationFs({ operations, failAt: 'write' })
    }));

    expect(result).toEqual({
      ok: false,
      error: {
        code: 'COMMAND_FAILED',
        message: '写入 imported profile 失败：write failed'
      }
    });
    expect(operations).toEqual([
      'backup /etc/mihomo/config.yaml /etc/mihomo/config.yaml.mihomoctl-20260702000000000.bak',
      'read /etc/mihomo/config.yaml',
      'write /etc/mihomo/profiles/imported-20260702000000000.yaml'
    ]);
  });

  test('重启失败时不显示 status', async () => {
    const operations: string[] = [];

    const result = await executeConfigMigration(createPlan(), createDeps({
      operations,
      restartResult: err('COMMAND_FAILED', 'systemctl restart mihomo.service 执行失败：exitCode 1')
    }));

    expect(result).toEqual({
      ok: false,
      error: {
        code: 'COMMAND_FAILED',
        message: 'systemctl restart mihomo.service 执行失败：exitCode 1'
      }
    });
    expect(operations).toEqual([
      'backup /etc/mihomo/config.yaml /etc/mihomo/config.yaml.mihomoctl-20260702000000000.bak',
      'read /etc/mihomo/config.yaml',
      'write /etc/mihomo/profiles/imported-20260702000000000.yaml',
      'validate /etc/mihomo/profiles/imported-20260702000000000.yaml true',
      'replace /etc/mihomo/config.yaml /etc/mihomo/profiles/imported-20260702000000000.yaml',
      'restart'
    ]);
  });

  test('显示 status 失败时返回错误', async () => {
    const operations: string[] = [];

    const result = await executeConfigMigration(createPlan(), createDeps({
      operations,
      statusResult: err('COMMAND_FAILED', 'status failed')
    }));

    expect(result).toEqual({
      ok: false,
      error: {
        code: 'COMMAND_FAILED',
        message: 'status failed'
      }
    });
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
});
