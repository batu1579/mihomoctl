import { describe, expect, test } from 'vitest';
import { handleConfigDelete, type ConfigDeleteDependencies } from '../../src/commands/config.js';
import type { FileStat, OutputPort } from '../../src/core/dependencies.js';

interface CapturedOutput extends OutputPort {
  readonly infoLines: readonly string[];
  readonly warnLines: readonly string[];
  readonly errorLines: readonly string[];
  readonly writes: readonly string[];
}

interface DeleteFsOptions {
  readonly existingFiles: ReadonlySet<string>;
  readonly activeTarget: string;
  readonly operations?: string[];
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

function stat(options: { readonly file?: boolean; readonly symlink?: boolean }): FileStat {
  return {
    isFile: () => options.file ?? false,
    isDirectory: () => false,
    isSymbolicLink: () => options.symlink ?? false
  };
}

function notFoundError(path: string): Error & { code: string } {
  const error = new Error(`ENOENT: no such file or directory, lstat '${path}'`) as Error & { code: string };
  error.code = 'ENOENT';
  return error;
}

function createDeleteFs(options: DeleteFsOptions): ConfigDeleteDependencies['fs'] {
  return {
    lstat: async (path: string) => {
      if (path === activeConfigPath) {
        return stat({ symlink: options.activeConfigIsSymlink ?? true });
      }

      if (options.existingFiles.has(path)) {
        return stat({ file: true });
      }

      throw notFoundError(path);
    },
    realpath: async (path: string) => {
      if (path === activeConfigPath) {
        return options.activeTarget;
      }

      return options.realPaths?.get(path) ?? path;
    },
    rm: async (path: string) => {
      options.operations?.push(`rm ${path}`);
    }
  };
}

describe('config delete command', () => {
  test('禁止删除当前启用 profile', async () => {
    const output = createOutput();
    const operations: string[] = [];
    const targetPath = `${profilesDir}/korea.yaml`;

    await expect(handleConfigDelete({
      fs: createDeleteFs({
        existingFiles: new Set([targetPath]),
        activeTarget: targetPath,
        operations
      }),
      output
    }, 'korea.yaml', { dir: profilesDir, yes: true })).rejects.toMatchObject({
      exitCode: 1,
      code: 'ACTIVE_PROFILE_DELETE_FORBIDDEN'
    });

    expect(operations).toEqual([]);
    expect(output.errorLines.join('\n')).toContain('不能删除当前启用的 profile：korea.yaml');
  });

  test('未带确认选项时拒绝删除', async () => {
    const output = createOutput();
    const operations: string[] = [];
    const targetPath = `${profilesDir}/korea.yaml`;

    await expect(handleConfigDelete({
      fs: createDeleteFs({
        existingFiles: new Set([targetPath]),
        activeTarget: `${profilesDir}/us.yml`,
        operations
      }),
      output
    }, 'korea.yaml', { dir: profilesDir })).rejects.toMatchObject({
      exitCode: 1,
      code: 'TTY_REQUIRED'
    });

    expect(operations).toEqual([]);
    expect(output.errorLines.join('\n')).toContain('--yes');
  });

  test('删除非当前 profile 时调用 rm 并输出结果', async () => {
    const output = createOutput();
    const operations: string[] = [];
    const targetPath = `${profilesDir}/korea.yaml`;

    await handleConfigDelete({
      fs: createDeleteFs({
        existingFiles: new Set([targetPath]),
        activeTarget: `${profilesDir}/us.yml`,
        operations
      }),
      output
    }, 'korea.yaml', { dir: profilesDir, yes: true });

    expect(operations).toEqual([
      'rm /etc/mihomo/profiles/korea.yaml'
    ]);
    expect(output.infoLines).toEqual(['已删除 profile：korea.yaml']);
    expect(output.errorLines).toEqual([]);
  });

  test('非法文件名不调用 rm', async () => {
    for (const fileName of ['../x.yaml', '/etc/mihomo/profiles/korea.yaml', 'korea.txt']) {
      const output = createOutput();
      const operations: string[] = [];

      await expect(handleConfigDelete({
        fs: createDeleteFs({
          existingFiles: new Set([`${profilesDir}/korea.yaml`]),
          activeTarget: `${profilesDir}/us.yml`,
          operations
        }),
        output
      }, fileName, { dir: profilesDir, yes: true })).rejects.toMatchObject({ exitCode: 1 });

      expect(operations).toEqual([]);
      expect(output.errorLines.join('\n')).toContain('无效 profile 文件名');
    }
  });
});
