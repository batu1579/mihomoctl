import { describe, expect, test } from 'vitest';
import { createProgram } from '../../src/cli.js';
import type { OutputPort, ProcessPort, PromptPort } from '../../src/core/dependencies.js';
import type { ServiceAction } from '../../src/types.js';

interface CapturedOutput extends OutputPort {
  readonly infoLines: readonly string[];
  readonly warnLines: readonly string[];
  readonly errorLines: readonly string[];
  readonly writes: readonly string[];
}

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

function createPrompt(selected: ServiceAction): PromptPort {
  return {
    select: async <T>() => selected as T,
    search: async <T>() => selected as T,
    confirm: async () => true
  };
}

async function parseServiceCommand(
  args: readonly string[],
  process: ProcessPort,
  output: CapturedOutput,
): Promise<void> {
  const program = createProgram({
    process,
    output,
    tty: { stdin: false, stdout: false },
    prompt: createPrompt('status')
  });

  await program.parseAsync(['node', 'mihomoctl', ...args], { from: 'node' });
}

async function parseServiceCommandWithTty(
  args: readonly string[],
  process: ProcessPort,
  output: CapturedOutput,
  selected: ServiceAction,
): Promise<void> {
  const program = createProgram({
    process,
    output,
    tty: { stdin: true, stdout: true },
    prompt: createPrompt(selected)
  });

  await program.parseAsync(['node', 'mihomoctl', ...args], { from: 'node' });
}

describe('service command', () => {
  test('service status 输出中文状态摘要', async () => {
    const calls: string[][] = [];
    const output = createOutput();
    const process: ProcessPort = {
      execFile: async (command, args) => {
        calls.push([command, ...args]);
        const systemctlAction = args[0];
        return {
          exitCode: 0,
          stdout: systemctlAction === 'is-active' ? 'active\n' : 'enabled\n',
          stderr: ''
        };
      }
    };

    await parseServiceCommand(['service', 'status'], process, output);

    expect(calls).toEqual([
      ['systemctl', 'is-enabled', 'mihomo.service'],
      ['systemctl', 'is-active', 'mihomo.service']
    ]);
    expect(output.infoLines.join('\n')).toContain('mihomo.service');
    expect(output.infoLines.join('\n')).toContain('已启用');
    expect(output.infoLines.join('\n')).toContain('运行中');
  });

  test('service on off restart 调用对应 systemctl 命令', async () => {
    const calls: string[][] = [];
    const output = createOutput();
    const process: ProcessPort = {
      execFile: async (command, args) => {
        calls.push([command, ...args]);
        return { exitCode: 0, stdout: '', stderr: '' };
      }
    };

    await parseServiceCommand(['service', 'on'], process, output);
    await parseServiceCommand(['service', 'off'], process, output);
    await parseServiceCommand(['service', 'restart'], process, output);

    expect(calls).toEqual([
      ['systemctl', 'enable', '--now', 'mihomo.service'],
      ['systemctl', 'disable', '--now', 'mihomo.service'],
      ['systemctl', 'restart', 'mihomo.service']
    ]);
  });

  test('service 无子命令且无 TTY 时提示纯 CLI 替代命令', async () => {
    const output = createOutput();
    const process: ProcessPort = {
      execFile: async () => ({ exitCode: 0, stdout: '', stderr: '' })
    };
    const program = createProgram({
      process,
      output,
      tty: { stdin: false, stdout: false },
      prompt: createPrompt('status')
    });

    await expect(program.parseAsync(['node', 'mihomoctl', 'service'], { from: 'node' }))
      .rejects.toMatchObject({ exitCode: 1 });

    const message = output.errorLines.join('\n');
    expect(message).toContain('TTY_REQUIRED');
    expect(message).toContain('非 TTY 环境需要使用明确子命令');
    expect(message).toContain('mihomoctl service status');
    expect(message).toContain('mihomoctl service on');
    expect(message).toContain('mihomoctl service off');
    expect(message).toContain('mihomoctl service restart');
  });

  test('service action 失败时输出错误并返回非 0', async () => {
    const output = createOutput();
    const process: ProcessPort = {
      execFile: async () => ({
        exitCode: 1,
        stdout: '',
        stderr: 'Access denied\n'
      })
    };
    const program = createProgram({
      process,
      output,
      tty: { stdin: false, stdout: false },
      prompt: createPrompt('status')
    });

    await expect(program.parseAsync(['node', 'mihomoctl', 'service', 'restart'], { from: 'node' }))
      .rejects.toMatchObject({ exitCode: 1 });

    const errorText = output.errorLines.join('\n');
    expect(errorText).toContain('COMMAND_FAILED');
    expect(errorText).toContain('systemctl restart mihomo.service');
    expect(errorText).toContain('Access denied');
    expect(output.infoLines.join('\n')).not.toContain('已重启');
  });

  test('service 有 TTY 时通过 prompt 选择动作并执行', async () => {
    const calls: string[][] = [];
    const output = createOutput();
    const process: ProcessPort = {
      execFile: async (command, args) => {
        calls.push([command, ...args]);
        return { exitCode: 0, stdout: '', stderr: '' };
      }
    };

    await parseServiceCommandWithTty(['service'], process, output, 'restart');

    expect(calls).toEqual([
      ['systemctl', 'restart', 'mihomo.service']
    ]);
    expect(output.infoLines.join('\n')).toContain('mihomo.service 已重启');
  });
});
