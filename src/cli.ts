import { execFile, type ExecFileOptions } from 'node:child_process';
import * as nodeFs from 'node:fs/promises';
import { promisify } from 'node:util';
import { Command } from 'commander';
import { confirm, search, select } from '@inquirer/prompts';

import {
  handleStatusCommand,
  type StatusCommandDependencies
} from './commands/status.js';
import {
  handleNodeCommand,
  handleNodeList,
  handleNodeUse,
  type NodeCommandDependencies
} from './commands/node.js';
import {
  handleServiceAction,
  handleServiceCommand,
  handleServiceStatus,
  type ServiceCommandDependencies
} from './commands/service.js';
import {
  handleConfigAdd,
  handleConfigCommand,
  handleConfigDelete,
  handleConfigList,
  handleConfigRename,
  handleConfigUse,
  type ConfigAddDependencies,
  type ConfigAddOptions,
  type ConfigCommandDependencies,
  type ConfigCommandOptions,
  type ConfigDeleteDependencies,
  type ConfigDeleteOptions,
  type ConfigRenameDependencies
} from './commands/config.js';
import type { AppDependencies, FileSystemPort, OutputPort, ProcessPort, PromptPort } from './core/dependencies.js';
import { formatError } from './ui/format.js';

type CliDependencies = ServiceCommandDependencies
  & StatusCommandDependencies
  & NodeCommandDependencies
  & ConfigCommandDependencies
  & ConfigAddDependencies
  & ConfigDeleteDependencies
  & ConfigRenameDependencies;
type CliDependencyOverrides = ServiceCommandDependencies & Partial<Pick<
  CliDependencies,
  | 'fs'
  | 'fetch'
  | 'clock'
  | 'showStatus'
  | 'validateConfig'
  | 'restartService'
  | 'replaceSymlink'
  | 'useConfig'
  | 'listConfig'
>>;
interface ConfigDirOption {
  dir?: string;
}

interface ConfigAddCliOption extends ConfigDirOption {
  name: string;
  use?: boolean;
}

interface ConfigDeleteCliOption extends ConfigDirOption {
  yes?: boolean;
}

const execFileAsync = promisify(execFile);
const DEFAULT_FETCH_TIMEOUT_MS = 2500;

export function createProgramWithDependencies(deps: CliDependencies): Command {
  const resolvedDeps = withDefaultShowStatus(deps);
  const program = new Command();

  program
    .name('mihomoctl')
    .description('管理本机 mihomo 代理')
    .showHelpAfterError()
    .exitOverride();

  registerStatusCommand(program, resolvedDeps);
  registerNodeCommand(program, resolvedDeps);
  registerServiceCommand(program, resolvedDeps);
  registerConfigCommand(program, resolvedDeps);

  return program;
}

export function createProgram(deps?: CliDependencyOverrides): Command {
  if (deps === undefined) {
    return createProgramWithDependencies(createDefaultDependencies());
  }

  return createProgramWithDependencies({
    ...createDefaultDependencies(),
    ...deps
  });
}

export async function main(
  argv: readonly string[],
  env: NodeJS.ProcessEnv,
): Promise<number> {
  void env;

  const program = createProgram();

  try {
    await program.parseAsync([...argv], { from: 'node' });
    return 0;
  } catch (error: unknown) {
    if (hasExitCode(error)) {
      return error.exitCode;
    }

    const message = error instanceof Error ? error.message : '未知错误';
    process.stderr.write(`${formatError(message)}\n`);
    return 1;
  }
}

function registerServiceCommand(program: Command, deps: CliDependencies): void {
  const service = program
    .command('service')
    .description('管理 mihomo systemd 服务')
    .action(async () => {
      await handleServiceCommand(deps);
    });

  service
    .command('status')
    .description('查看 mihomo systemd 服务状态')
    .action(async () => {
      await handleServiceStatus(deps);
    });

  service
    .command('on')
    .description('启用并启动 mihomo systemd 服务')
    .action(async () => {
      await handleServiceAction(deps, 'on');
    });

  service
    .command('off')
    .description('停用并停止 mihomo systemd 服务')
    .action(async () => {
      await handleServiceAction(deps, 'off');
    });

  service
    .command('restart')
    .description('重启 mihomo systemd 服务')
    .action(async () => {
      await handleServiceAction(deps, 'restart');
    });
}

function registerNodeCommand(program: Command, deps: CliDependencies): void {
  const node = program
    .command('node')
    .description('管理代理节点选择')
    .action(async () => {
      await handleNodeCommand(deps);
    });

  node
    .command('list')
    .description('列出可选代理节点')
    .argument('[keyword]', '按关键词过滤节点')
    .action(async (keyword: string | undefined) => {
      await handleNodeList(deps, keyword);
    });

  node
    .command('use')
    .description('切换到指定代理节点')
    .argument('<nodeName>', '节点名')
    .action(async (nodeName: string) => {
      await handleNodeUse(deps, nodeName);
    });
}

function registerConfigCommand(program: Command, deps: CliDependencies): void {
  const config = program
    .command('config')
    .description('管理 mihomo 配置文件')
    .action(async () => {
      await handleConfigCommand(deps);
    });

  config
    .command('list')
    .description('列出 mihomo profile 配置')
    .option('--dir <dir>', '覆盖 profiles 目录')
    .action(async (options: ConfigDirOption) => {
      await handleConfigList(deps, toConfigCommandOptions(options));
    });

  config
    .command('use')
    .description('切换到指定 mihomo profile 配置')
    .argument('<fileName>', 'profile 文件名')
    .option('--dir <dir>', '覆盖 profiles 目录')
    .action(async (fileName: string, options: ConfigDirOption) => {
      await handleConfigUse(deps, fileName, toConfigCommandOptions(options));
    });

  config
    .command('add')
    .description('下载并保存 mihomo profile 配置')
    .argument('<subscriptionUrl>', '订阅地址')
    .requiredOption('--name <fileName>', 'profile 文件名')
    .option('--dir <dir>', '覆盖 profiles 目录')
    .option('--use', '保存后立即启用')
    .action(async (subscriptionUrl: string, options: ConfigAddCliOption) => {
      await handleConfigAdd(deps, subscriptionUrl, toConfigAddOptions(options));
    });

  config
    .command('delete')
    .description('删除 mihomo profile 配置')
    .argument('<fileName>', 'profile 文件名')
    .requiredOption('--yes', '确认删除')
    .option('--dir <dir>', '覆盖 profiles 目录')
    .action(async (fileName: string, options: ConfigDeleteCliOption) => {
      await handleConfigDelete(deps, fileName, toConfigDeleteOptions(options));
    });

  config
    .command('rename')
    .description('重命名 mihomo profile 配置')
    .argument('<oldName>', '原 profile 文件名')
    .argument('<newName>', '新 profile 文件名')
    .option('--dir <dir>', '覆盖 profiles 目录')
    .action(async (oldName: string, newName: string, options: ConfigDirOption) => {
      await handleConfigRename(deps, oldName, newName, toConfigCommandOptions(options));
    });
}

function registerStatusCommand(program: Command, deps: CliDependencies): void {
  program
    .command('status')
    .description('查看 mihomo 运行状态')
    .action(async () => {
      await handleStatusCommand(deps);
    });
}

function toConfigCommandOptions(options: ConfigDirOption): ConfigCommandOptions {
  const result: ConfigCommandOptions = {};

  if (options.dir !== undefined) {
    result.dir = options.dir;
  }

  return result;
}

function toConfigAddOptions(options: ConfigAddCliOption): ConfigAddOptions {
  const result: ConfigAddOptions = {
    ...toConfigCommandOptions(options),
    name: options.name
  };

  if (options.use !== undefined) {
    result.use = options.use;
  }

  return result;
}

function toConfigDeleteOptions(options: ConfigDeleteCliOption): ConfigDeleteOptions {
  const result: ConfigDeleteOptions = toConfigCommandOptions(options);

  if (options.yes !== undefined) {
    result.yes = options.yes;
  }

  return result;
}

function withDefaultShowStatus(deps: CliDependencies): CliDependencies {
  if (deps.showStatus !== undefined) {
    return deps;
  }

  return {
    ...deps,
    showStatus: async () => {
      await handleStatusCommand(deps);
    }
  };
}

function createDefaultDependencies(): CliDependencies {
  return {
    fs: createNodeFileSystemPort(),
    process: createNodeProcessPort(),
    fetch: createNodeFetchPort(),
    clock: {
      now: () => new Date()
    },
    output: createNodeOutputPort(),
    tty: {
      stdin: process.stdin.isTTY === true,
      stdout: process.stdout.isTTY === true
    },
    prompt: createNodePromptPort()
  };
}

function createNodeFileSystemPort(): FileSystemPort {
  return {
    readFile: async (path) => nodeFs.readFile(path, 'utf8'),
    writeFile: async (path, data) => {
      await nodeFs.writeFile(path, data);
    },
    copyFile: async (source, destination) => {
      await nodeFs.copyFile(source, destination);
    },
    link: async (existingPath, newPath) => {
      await nodeFs.link(existingPath, newPath);
    },
    rename: async (source, destination) => {
      await nodeFs.rename(source, destination);
    },
    rm: async (path, options) => {
      await nodeFs.rm(path, options);
    },
    mkdir: async (path, options) => {
      await nodeFs.mkdir(path, options);
    },
    readdir: async (path) => nodeFs.readdir(path),
    lstat: async (path) => nodeFs.lstat(path),
    stat: async (path) => nodeFs.stat(path),
    readlink: async (path) => nodeFs.readlink(path),
    symlink: async (target, path) => {
      await nodeFs.symlink(target, path);
    },
    realpath: async (path) => nodeFs.realpath(path),
    mkdtemp: async (prefix) => nodeFs.mkdtemp(prefix)
  };
}

function createNodeProcessPort(): ProcessPort {
  return {
    execFile: async (command, args, options) => {
      const nodeOptions = createExecFileOptions(options);

      try {
        const result = await execFileAsync(command, [...args], nodeOptions);
        return {
          exitCode: 0,
          stdout: textFromExecOutput(result.stdout),
          stderr: textFromExecOutput(result.stderr)
        };
      } catch (error: unknown) {
        const failure = toExecFileFailure(error);
        return {
          exitCode: exitCodeFromFailure(failure),
          stdout: textFromExecOutput(failure.stdout),
          stderr: textFromExecOutput(failure.stderr) || failure.message
        };
      }
    }
  };
}

function createNodeFetchPort(): AppDependencies['fetch'] {
  return {
    fetch: async (url, options) => {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => {
        controller.abort();
      }, DEFAULT_FETCH_TIMEOUT_MS);
      const requestOptions: Parameters<typeof fetch>[1] = {
        signal: controller.signal
      };

      if (options?.method !== undefined) {
        requestOptions.method = options.method;
      }

      if (options?.headers !== undefined) {
        requestOptions.headers = { ...options.headers };
      }

      if (options?.body !== undefined) {
        requestOptions.body = options.body;
      }

      try {
        const response = await fetch(url, requestOptions);

        return {
          ok: response.ok,
          status: response.status,
          headers: {
            get: (name) => response.headers.get(name)
          },
          text: async () => response.text(),
          json: async () => {
            const payload: unknown = await response.json();
            return payload;
          }
        };
      } finally {
        clearTimeout(timeoutId);
      }
    }
  };
}

function createNodeOutputPort(): OutputPort {
  return {
    info: (message) => {
      process.stdout.write(`${message}\n`);
    },
    warn: (message) => {
      process.stderr.write(`${message}\n`);
    },
    error: (message) => {
      process.stderr.write(`${formatError(message)}\n`);
    },
    write: (message) => {
      process.stdout.write(message);
    }
  };
}

function createNodePromptPort(): PromptPort {
  return {
    select: async (message, choices) => select({ message, choices }),
    search: async (message, source, options) => search({
      message,
      pageSize: options?.pageSize ?? 12,
      source: async (term: string | undefined) => source(term ?? '')
    }),
    confirm: async (message, defaultValue) => confirm({
      message,
      default: defaultValue ?? false
    })
  };
}

function createExecFileOptions(options: Parameters<ProcessPort['execFile']>[2]): ExecFileOptions {
  const nodeOptions: ExecFileOptions = {
    encoding: 'utf8'
  };

  if (options?.cwd !== undefined) {
    nodeOptions.cwd = options.cwd;
  }

  if (options?.env !== undefined) {
    nodeOptions.env = { ...options.env };
  }

  return nodeOptions;
}

interface ExecFileFailure extends Error {
  readonly code?: string | number;
  readonly stdout?: string | Buffer;
  readonly stderr?: string | Buffer;
}

function toExecFileFailure(error: unknown): ExecFileFailure {
  if (error instanceof Error) {
    return error as ExecFileFailure;
  }

  return new Error(String(error));
}

function exitCodeFromFailure(error: ExecFileFailure): number {
  return typeof error.code === 'number' ? error.code : 1;
}

function textFromExecOutput(output: string | Buffer | undefined): string {
  if (output === undefined) {
    return '';
  }

  return Buffer.isBuffer(output) ? output.toString('utf8') : output;
}

interface ExitCodeError {
  readonly exitCode: number;
}

function hasExitCode(error: unknown): error is ExitCodeError {
  if (typeof error !== 'object' || error === null || !('exitCode' in error)) {
    return false;
  }

  const candidate = error as { readonly exitCode?: unknown };
  return typeof candidate.exitCode === 'number';
}
