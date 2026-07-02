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
});
