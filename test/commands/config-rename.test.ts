import { describe, expect, test } from 'vitest';
import {
  handleConfigRename,
  type ConfigCommandOptions,
  type ConfigRenameDependencies
} from '../../src/commands/config.js';
import type { ClockPort, FileStat, OutputPort } from '../../src/core/dependencies.js';
import type { ReplaceActiveConfigSymlinkOptions } from '../../src/core/symlink.js';

interface CapturedOutput extends OutputPort {
  readonly infoLines: readonly string[];
  readonly warnLines: readonly string[];
  readonly errorLines: readonly string[];
  readonly writes: readonly string[];
}

interface RenameFsOptions {
  readonly existingFiles: ReadonlySet<string>;
  readonly activeTarget: string;
  readonly operations?: string[];
  readonly directories?: ReadonlySet<string>;
  readonly otherExistingPaths?: ReadonlySet<string>;
  readonly activeConfigIsSymlink?: boolean;
  readonly realPaths?: ReadonlyMap<string, string>;
}

const activeConfigPath = '/etc/mihomo/config.yaml';
const profilesDir = '/etc/mihomo/profiles';

function createOutput(): CapturedOutput {
  const infoLines: string[] = [];
  const warnLines: string[] = [];
  const errorLines: string[] = [];
  const writes: string[] = [];

  return {
    infoLines,
    warnLines,
    errorLines,
    writes,
    info: (message: string) => {
      infoLines.push(message);
    },
    warn: (message: string) => {
      warnLines.push(message);
    },
    error: (message: string) => {
      errorLines.push(message);
    },
    write: (message: string) => {
      writes.push(message);
    }
  };
}

function stat(options: {
  readonly file?: boolean;
  readonly directory?: boolean;
  readonly symlink?: boolean;
}): FileStat {
  return {
    isFile: () => options.file ?? false,
    isDirectory: () => options.directory ?? false,
    isSymbolicLink: () => options.symlink ?? false
  };
}

function notFoundError(path: string): Error & { code: string } {
  const error = new Error(`ENOENT: no such file or directory, lstat '${path}'`) as Error & { code: string };
  error.code = 'ENOENT';
  return error;
}

function createRenameFs(options: RenameFsOptions): ConfigRenameDependencies['fs'] {
  return {
    readdir: async () => [],
    lstat: async (path: string) => {
      if (path === activeConfigPath) {
        return stat({ symlink: options.activeConfigIsSymlink ?? true });
      }

      if (options.existingFiles.has(path)) {
        return stat({ file: true });
      }

      if (options.directories?.has(path) === true) {
        return stat({ directory: true });
      }

      if (options.otherExistingPaths?.has(path) === true) {
        return stat({});
      }

      throw notFoundError(path);
    },
    realpath: async (path: string) => {
      if (path === activeConfigPath) {
        return options.activeTarget;
      }

      return options.realPaths?.get(path) ?? path;
    },
    rename: async (source: string, destination: string) => {
      options.operations?.push(`rename ${source} ${destination}`);
    },
    symlink: async (target: string, path: string) => {
      options.operations?.push(`symlink ${target} ${path}`);
    },
    rm: async (path: string) => {
      options.operations?.push(`rm ${path}`);
    }
  };
}

function fixedClock(): ClockPort {
  return {
    now: () => new Date('2026-07-02T00:00:00.000Z')
  };
}

function injectedReplaceSymlink(operations: string[]) {
  return async (options: ReplaceActiveConfigSymlinkOptions): Promise<void> => {
    operations.push(`replace ${options.activeConfigPath} ${options.targetProfilePath}`);
  };
}

function injectedListConfig(operations: string[]) {
  return async (options: ConfigCommandOptions): Promise<void> => {
    operations.push(`list ${options.dir ?? ''} ${options.activeConfigPath ?? ''}`);
  };
}

describe('config rename command', () => {
  test('当前 profile 重命名后更新 active symlink 并显示列表', async () => {
    const output = createOutput();
    const operations: string[] = [];
    const oldPath = `${profilesDir}/korea.yaml`;
    const newPath = `${profilesDir}/seoul.yaml`;

    await handleConfigRename({
      fs: createRenameFs({
        existingFiles: new Set([oldPath]),
        activeTarget: oldPath,
        operations
      }),
      clock: fixedClock(),
      output,
      replaceSymlink: injectedReplaceSymlink(operations),
      listConfig: injectedListConfig(operations)
    }, 'korea.yaml', 'seoul.yaml', { dir: profilesDir, activeConfigPath });

    expect(operations).toEqual([
      'rename /etc/mihomo/profiles/korea.yaml /etc/mihomo/profiles/seoul.yaml',
      'replace /etc/mihomo/config.yaml /etc/mihomo/profiles/seoul.yaml',
      'list /etc/mihomo/profiles /etc/mihomo/config.yaml'
    ]);
    expect(output.infoLines).toEqual(['已重命名 profile：korea.yaml -> seoul.yaml']);
    expect(output.errorLines).toEqual([]);
    expect(newPath).toBe('/etc/mihomo/profiles/seoul.yaml');
  });

  test('非当前 profile 重命名后只显示列表', async () => {
    const output = createOutput();
    const operations: string[] = [];
    const oldPath = `${profilesDir}/korea.yaml`;

    await handleConfigRename({
      fs: createRenameFs({
        existingFiles: new Set([oldPath]),
        activeTarget: `${profilesDir}/us.yml`,
        operations
      }),
      clock: fixedClock(),
      output,
      replaceSymlink: injectedReplaceSymlink(operations),
      listConfig: injectedListConfig(operations)
    }, 'korea.yaml', 'seoul.yaml', { dir: profilesDir, activeConfigPath });

    expect(operations).toEqual([
      'rename /etc/mihomo/profiles/korea.yaml /etc/mihomo/profiles/seoul.yaml',
      'list /etc/mihomo/profiles /etc/mihomo/config.yaml'
    ]);
    expect(output.errorLines).toEqual([]);
  });

  test('新目标已存在时不调用 rename', async () => {
    const output = createOutput();
    const operations: string[] = [];
    const oldPath = `${profilesDir}/korea.yaml`;
    const newPath = `${profilesDir}/seoul.yaml`;

    await expect(handleConfigRename({
      fs: createRenameFs({
        existingFiles: new Set([oldPath, newPath]),
        activeTarget: oldPath,
        operations
      }),
      clock: fixedClock(),
      output,
      replaceSymlink: injectedReplaceSymlink(operations),
      listConfig: injectedListConfig(operations)
    }, 'korea.yaml', 'seoul.yaml', { dir: profilesDir, activeConfigPath })).rejects.toMatchObject({
      exitCode: 1,
      code: 'COMMAND_FAILED'
    });

    expect(operations).toEqual([]);
    expect(output.errorLines.join('\n')).toContain('profile 已存在：seoul.yaml');
  });

  test('新目标存在但不是常规文件目录或 symlink 时不调用 rename', async () => {
    const output = createOutput();
    const operations: string[] = [];
    const oldPath = `${profilesDir}/korea.yaml`;
    const newPath = `${profilesDir}/seoul.yaml`;

    await expect(handleConfigRename({
      fs: createRenameFs({
        existingFiles: new Set([oldPath]),
        otherExistingPaths: new Set([newPath]),
        activeTarget: oldPath,
        operations
      }),
      clock: fixedClock(),
      output,
      replaceSymlink: injectedReplaceSymlink(operations),
      listConfig: injectedListConfig(operations)
    }, 'korea.yaml', 'seoul.yaml', { dir: profilesDir, activeConfigPath })).rejects.toMatchObject({
      exitCode: 1,
      code: 'COMMAND_FAILED'
    });

    expect(operations).toEqual([]);
    expect(output.errorLines.join('\n')).toContain('profile 已存在：seoul.yaml');
  });

  test('非法文件名不调用 rename', async () => {
    const cases: readonly [string, string][] = [
      ['../korea.yaml', 'seoul.yaml'],
      ['korea.yaml', '/etc/mihomo/profiles/seoul.yaml'],
      ['korea.yaml', 'seoul.txt']
    ];

    for (const [oldName, newName] of cases) {
      const output = createOutput();
      const operations: string[] = [];

      await expect(handleConfigRename({
        fs: createRenameFs({
          existingFiles: new Set([`${profilesDir}/korea.yaml`]),
          activeTarget: `${profilesDir}/korea.yaml`,
          operations
        }),
        clock: fixedClock(),
        output,
        replaceSymlink: injectedReplaceSymlink(operations),
        listConfig: injectedListConfig(operations)
      }, oldName, newName, { dir: profilesDir, activeConfigPath })).rejects.toMatchObject({ exitCode: 1 });

      expect(operations).toEqual([]);
      expect(output.errorLines.join('\n')).toContain('无效 profile 文件名');
    }
  });

  test('旧目标缺失或不是普通文件时不调用 rename', async () => {
    const cases: readonly RenameFsOptions[] = [
      {
        existingFiles: new Set(),
        activeTarget: `${profilesDir}/korea.yaml`
      },
      {
        existingFiles: new Set(),
        directories: new Set([`${profilesDir}/korea.yaml`]),
        activeTarget: `${profilesDir}/korea.yaml`
      }
    ];

    for (const options of cases) {
      const output = createOutput();
      const operations: string[] = [];

      await expect(handleConfigRename({
        fs: createRenameFs({ ...options, operations }),
        clock: fixedClock(),
        output,
        replaceSymlink: injectedReplaceSymlink(operations),
        listConfig: injectedListConfig(operations)
      }, 'korea.yaml', 'seoul.yaml', { dir: profilesDir, activeConfigPath })).rejects.toMatchObject({
        exitCode: 1,
        code: 'NOT_FOUND'
      });

      expect(operations).toEqual([]);
      expect(output.errorLines.join('\n')).toContain('profile 不存在或不是普通文件：korea.yaml');
    }
  });
});
