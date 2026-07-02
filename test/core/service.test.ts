import { describe, expect, test } from 'vitest';
import { getServiceStatus, runServiceAction } from '../../src/core/service.js';

describe('service core', () => {
  test('通过 systemctl 读取 enabled 和 active 状态', async () => {
    const calls: string[][] = [];
    const process = {
      execFile: async (command: string, args: readonly string[]) => {
        calls.push([command, ...args]);
        return { exitCode: 0, stdout: 'enabled\n', stderr: '' };
      }
    };

    const result = await getServiceStatus(process);

    expect(result.ok).toBe(true);
    expect(calls).toEqual([
      ['systemctl', 'is-enabled', 'mihomo.service'],
      ['systemctl', 'is-active', 'mihomo.service']
    ]);
  });

  test('把 on off restart 映射为明确的 systemctl 命令', async () => {
    const calls: string[][] = [];
    const process = {
      execFile: async (command: string, args: readonly string[]) => {
        calls.push([command, ...args]);
        return { exitCode: 0, stdout: '', stderr: '' };
      }
    };

    await runServiceAction(process, 'on');
    await runServiceAction(process, 'off');
    await runServiceAction(process, 'restart');

    expect(calls).toEqual([
      ['systemctl', 'enable', '--now', 'mihomo.service'],
      ['systemctl', 'disable', '--now', 'mihomo.service'],
      ['systemctl', 'restart', 'mihomo.service']
    ]);
  });

  test('disabled 和 inactive 这类明确状态即使 systemctl 非 0 仍返回状态', async () => {
    const process = {
      execFile: async (_command: string, args: readonly string[]) => {
        const action = args[0];

        return {
          exitCode: 1,
          stdout: action === 'is-enabled' ? 'disabled\n' : 'inactive\n',
          stderr: ''
        };
      }
    };

    const result = await getServiceStatus(process);

    expect(result).toEqual({
      ok: true,
      value: {
        service: 'mihomo.service',
        enabled: false,
        active: false,
        enabledState: 'disabled',
        activeState: 'inactive'
      }
    });
  });

  test('systemctl spawn 失败时返回 COMMAND_FAILED 并包含具体命令', async () => {
    const process = {
      execFile: async () => {
        throw new Error('spawn systemctl ENOENT');
      }
    };

    const result = await getServiceStatus(process);

    expect(result).toEqual({
      ok: false,
      error: {
        code: 'COMMAND_FAILED',
        message: 'systemctl is-enabled mihomo.service 执行失败：spawn systemctl ENOENT'
      }
    });
  });

  test('systemctl status 查询只有 stderr 错误且没有明确状态时返回 COMMAND_FAILED', async () => {
    const process = {
      execFile: async () => ({
        exitCode: 1,
        stdout: '',
        stderr: 'Failed to get unit file state for mihomo.service: No such file or directory\n'
      })
    };

    const result = await getServiceStatus(process);

    expect(result).toEqual({
      ok: false,
      error: {
        code: 'COMMAND_FAILED',
        message: 'systemctl is-enabled mihomo.service 执行失败：Failed to get unit file state for mihomo.service: No such file or directory'
      }
    });
  });

  test('service action 非 0 时返回 COMMAND_FAILED 并包含命令和 stderr', async () => {
    const process = {
      execFile: async () => ({
        exitCode: 1,
        stdout: '',
        stderr: 'Access denied\n'
      })
    };

    const result = await runServiceAction(process, 'restart');

    expect(result).toEqual({
      ok: false,
      error: {
        code: 'COMMAND_FAILED',
        message: 'systemctl restart mihomo.service 执行失败：Access denied'
      }
    });
  });
});
