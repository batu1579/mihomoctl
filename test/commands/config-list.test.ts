import { describe, expect, test } from 'vitest';
import { handleConfigList } from '../../src/commands/config.js';
import type { FileStat, OutputPort } from '../../src/core/dependencies.js';

interface CapturedOutput extends OutputPort {
  readonly infoLines: readonly string[];
  readonly warnLines: readonly string[];
  readonly errorLines: readonly string[];
  readonly writes: readonly string[];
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

function stat(options: { file?: boolean; symlink?: boolean }): FileStat {
  return {
    isFile: () => options.file ?? false,
    isDirectory: () => false,
    isSymbolicLink: () => options.symlink ?? false
  };
}

function createListFs(options: {
  entries: readonly string[];
  activeTarget: string;
  regularFiles: ReadonlySet<string>;
  activeConfigIsSymlink?: boolean;
  activeConfigSymlinkChecks?: readonly boolean[];
}) {
  let activeConfigCheckIndex = 0;

  return {
    readdir: async () => options.entries,
    realpath: async (path: string) => path === activeConfigPath ? options.activeTarget : path,
    lstat: async (path: string) => {
      if (path === activeConfigPath) {
        const symlink = options.activeConfigSymlinkChecks?.[activeConfigCheckIndex]
          ?? options.activeConfigIsSymlink
          ?? true;
        activeConfigCheckIndex += 1;
        return stat({ symlink });
      }

      return stat({ file: options.regularFiles.has(path) });
    }
  };
}

describe('config list command', () => {
  test('输出全部 profile 并标记当前启用项', async () => {
    const output = createOutput();

    await handleConfigList({
      fs: createListFs({
        entries: ['us.yml', 'readme.txt', 'korea.yaml'],
        activeTarget: `${profilesDir}/korea.yaml`,
        regularFiles: new Set([`${profilesDir}/korea.yaml`, `${profilesDir}/us.yml`])
      }),
      output
    });

    const text = output.infoLines.join('\n');
    expect(text).toContain('mihomo 配置列表');
    expect(text).toContain('* korea.yaml（当前）');
    expect(text).toContain('  us.yml');
    expect(text).not.toContain('readme.txt');
    expect(output.errorLines).toEqual([]);
  });

  test('当前 symlink 指向外部目录时输出外部目录提示', async () => {
    const output = createOutput();

    await handleConfigList({
      fs: createListFs({
        entries: ['korea.yaml', 'us.yml'],
        activeTarget: '/tmp/external.yaml',
        regularFiles: new Set([`${profilesDir}/korea.yaml`, `${profilesDir}/us.yml`])
      }),
      output
    });

    const text = output.infoLines.join('\n');
    expect(text).toContain('mihomo 配置列表');
    expect(text).toContain('  korea.yaml');
    expect(text).toContain('  us.yml');
    expect(text).toContain('当前启用配置在外部目录：/tmp/external.yaml');
    expect(text).not.toContain('（当前）');
  });

  test('active config 不是 symlink 时输出 CONFIG_NOT_SYMLINK 并抛命令错误', async () => {
    const output = createOutput();

    await expect(handleConfigList({
      fs: createListFs({
        entries: ['korea.yaml'],
        activeTarget: `${profilesDir}/korea.yaml`,
        regularFiles: new Set([`${profilesDir}/korea.yaml`]),
        activeConfigIsSymlink: false
      }),
      output
    })).rejects.toMatchObject({ exitCode: 1, code: 'CONFIG_NOT_SYMLINK' });

    const text = output.errorLines.join('\n');
    expect(text).toContain('CONFIG_NOT_SYMLINK');
    expect(text).toContain('/etc/mihomo/config.yaml 必须是 symlink');
    expect(output.infoLines).toEqual([]);
  });

  test('内部检查发现 active config 不是 symlink 时仍输出 CONFIG_NOT_SYMLINK', async () => {
    const output = createOutput();

    await expect(handleConfigList({
      fs: createListFs({
        entries: ['korea.yaml'],
        activeTarget: `${profilesDir}/korea.yaml`,
        regularFiles: new Set([`${profilesDir}/korea.yaml`]),
        activeConfigSymlinkChecks: [true, false]
      }),
      output
    })).rejects.toMatchObject({ exitCode: 1, code: 'CONFIG_NOT_SYMLINK' });

    const text = output.errorLines.join('\n');
    expect(text).toContain('CONFIG_NOT_SYMLINK');
    expect(text).toContain('/etc/mihomo/config.yaml 必须是 symlink');
    expect(output.infoLines).toEqual([]);
  });
});
