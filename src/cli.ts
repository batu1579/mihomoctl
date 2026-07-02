import { Command, CommanderError } from 'commander';

import { formatError } from './ui/format.js';

type PendingCommandName = 'status' | 'node' | 'service' | 'config';

class PendingCommandError extends Error {
  readonly exitCode = 1;

  constructor() {
    super('命令尚未实现');
  }
}

function isPendingCommandError(error: unknown): error is PendingCommandError {
  return error instanceof PendingCommandError;
}

function registerPendingCommand(
  program: Command,
  name: PendingCommandName,
  description: string,
): void {
  program
    .command(name)
    .description(description)
    .action(() => {
      process.stderr.write(`${formatError('命令尚未实现')}\n`);
      throw new PendingCommandError();
    });
}

export function createProgram(): Command {
  const program = new Command();

  program
    .name('mihomoctl')
    .description('管理本机 mihomo 代理')
    .showHelpAfterError()
    .exitOverride();

  registerPendingCommand(program, 'status', '查看 mihomo 运行状态');
  registerPendingCommand(program, 'node', '管理代理节点选择');
  registerPendingCommand(program, 'service', '管理 mihomo systemd 服务');
  registerPendingCommand(program, 'config', '管理 mihomo 配置文件');

  return program;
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
    if (isPendingCommandError(error)) {
      return error.exitCode;
    }

    if (error instanceof CommanderError) {
      return error.exitCode;
    }

    const message = error instanceof Error ? error.message : '未知错误';
    process.stderr.write(`${formatError(message)}\n`);
    return 1;
  }
}
