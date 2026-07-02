import { describe, expect, test } from 'vitest';
import { createProgram } from '../src/cli.js';
import type {
  ClockPort,
  FetchPort,
  FetchResponse,
  FileStat,
  OutputPort,
  ProcessPort,
  PromptPort
} from '../src/core/dependencies.js';
import { ok, type Result } from '../src/core/result.js';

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

function fileExistsError(path: string): Error & { code: string } {
  const error = new Error(`EEXIST: file already exists, link '${path}'`) as Error & { code: string };
  error.code = 'EEXIST';
  return error;
}

function createConfigFs(operations: string[]) {
  const files = new Set([
    `${profilesDir}/delete.yaml`,
    `${profilesDir}/korea.yaml`,
    `${profilesDir}/us.yml`
  ]);
  const contents = new Map<string, string>();

  return {
    readFile: async (path: string) => contents.get(path) ?? 'mode: rule\n',
    writeFile: async (path: string, data: string) => {
      operations.push(`write ${path}`);
      files.add(path);
      contents.set(path, data);
    },
    copyFile: async () => undefined,
    link: async (existingPath: string, newPath: string) => {
      operations.push(`link ${existingPath} ${newPath}`);

      if (files.has(newPath)) {
        throw fileExistsError(newPath);
      }

      files.add(newPath);
      contents.set(newPath, contents.get(existingPath) ?? 'mode: rule\n');
    },
    rename: async (source: string, destination: string) => {
      operations.push(`rename ${source} ${destination}`);
    },
    rm: async (path: string) => {
      operations.push(`rm ${path}`);
      files.delete(path);
      contents.delete(path);
    },
    mkdir: async () => undefined,
    readdir: async () => [...files]
      .filter((path) => path.startsWith(`${profilesDir}/`))
      .map((path) => path.slice(`${profilesDir}/`.length)),
    lstat: async (path: string) => {
      if (path === activeConfigPath) {
        return stat({ symlink: true });
      }

      if (files.has(path)) {
        return stat({ file: true });
      }

      throw notFoundError(path);
    },
    stat: async (path: string) => stat({ file: files.has(path) }),
    readlink: async () => `${profilesDir}/us.yml`,
    symlink: async (target: string, path: string) => {
      operations.push(`symlink ${target} ${path}`);
    },
    realpath: async (path: string) => path === activeConfigPath ? `${profilesDir}/us.yml` : path,
    mkdtemp: async () => '/tmp/mihomoctl-validate'
  };
}

function createFetch(operations: string[]): FetchPort {
  return {
    fetch: async (url: string | URL) => {
      operations.push(`fetch ${String(url)}`);
      return createResponse(operations);
    }
  };
}

function createResponse(operations: string[]): FetchResponse {
  return {
    ok: true,
    status: 200,
    headers: {
      get: () => null
    },
    text: async () => {
      operations.push('text');
      return 'proxies: []\n';
    },
    json: async (): Promise<unknown> => null
  };
}

function createProcess(): ProcessPort {
  return {
    execFile: async () => ({ exitCode: 0, stdout: '', stderr: '' })
  };
}

function fixedClock(): ClockPort {
  return {
    now: () => new Date('2026-07-02T00:00:00.000Z')
  };
}

function createPrompt(): PromptPort {
  return {
    select: async <T>() => 'status' as T,
    search: async <T>() => 'status' as T,
    confirm: async () => true
  };
}

describe('CLI 帮助输出', () => {
  test('注册顶层命令', () => {
    const program = createProgram();
    const help = program.helpInformation();

    expect(help).toContain('status');
    expect(help).toContain('node');
    expect(help).toContain('service');
    expect(help).toContain('config');
  });

  test('命令名是 mihomoctl', () => {
    expect(createProgram().name()).toBe('mihomoctl');
  });

  test('config 帮助注册 add delete rename', () => {
    const configCommand = createProgram()
      .commands
      .find((command) => command.name() === 'config');
    const help = configCommand?.helpInformation() ?? '';
    const addHelp = configCommand
      ?.commands
      .find((command) => command.name() === 'add')
      ?.helpInformation() ?? '';
    const deleteHelp = configCommand
      ?.commands
      .find((command) => command.name() === 'delete')
      ?.helpInformation() ?? '';

    expect(help).toContain('list');
    expect(help).toContain('use');
    expect(help).toContain('add');
    expect(help).toContain('delete');
    expect(help).toContain('rename');
    expect(addHelp).toContain('--name');
    expect(addHelp).toContain('--use');
    expect(deleteHelp).toContain('--yes');
  });

  test('config 无子命令且无 TTY 时提示全部纯 CLI 子命令', async () => {
    const output = createOutput();
    const program = createProgram({
      output,
      tty: { stdin: false, stdout: false },
      prompt: createPrompt()
    });

    await expect(program.parseAsync(['node', 'mihomoctl', 'config'], { from: 'node' }))
      .rejects.toMatchObject({ exitCode: 1 });

    const text = output.errorLines.join('\n');
    expect(text).toContain('mihomoctl config list');
    expect(text).toContain('mihomoctl config use');
    expect(text).toContain('mihomoctl config add');
    expect(text).toContain('mihomoctl config delete');
    expect(text).toContain('mihomoctl config rename');
  });

  test('config add delete rename 可通过 CLI 解析', async () => {
    const output = createOutput();
    const operations: string[] = [];
    const program = createProgram({
      fs: createConfigFs(operations),
      process: createProcess(),
      fetch: createFetch(operations),
      clock: fixedClock(),
      output,
      tty: { stdin: false, stdout: false },
      prompt: createPrompt(),
      validateConfig: async (_yamlText: string, targetProfilePath: string): Promise<Result<void>> => {
        operations.push(`validate ${targetProfilePath}`);
        return ok(undefined);
      },
      restartService: async () => {
        operations.push('restart');
      },
      showStatus: async () => {
        operations.push('status');
      }
    });

    await program.parseAsync([
      'node',
      'mihomoctl',
      'config',
      'add',
      'https://sub.example/japan',
      '--name',
      'japan.yaml',
      '--dir',
      profilesDir
    ], { from: 'node' });
    await program.parseAsync([
      'node',
      'mihomoctl',
      'config',
      'delete',
      'delete.yaml',
      '--yes',
      '--dir',
      profilesDir
    ], { from: 'node' });
    await program.parseAsync([
      'node',
      'mihomoctl',
      'config',
      'rename',
      'korea.yaml',
      'seoul.yaml',
      '--dir',
      profilesDir
    ], { from: 'node' });

    expect(operations).toEqual([
      'fetch https://sub.example/japan',
      'text',
      'validate /etc/mihomo/profiles/japan.yaml',
      'write /etc/mihomo/profiles/japan.yaml',
      'rm /etc/mihomo/profiles/delete.yaml',
      'link /etc/mihomo/profiles/korea.yaml /etc/mihomo/profiles/seoul.yaml',
      'rm /etc/mihomo/profiles/korea.yaml'
    ]);
    const text = output.infoLines.join('\n');
    expect(text).toContain('已保存 profile：japan.yaml');
    expect(text).toContain('已删除 profile：delete.yaml');
    expect(text).toContain('已重命名 profile：korea.yaml -> seoul.yaml');
    expect(text).toContain('mihomo 配置列表');
    expect(output.errorLines).toEqual([]);
  });
});
