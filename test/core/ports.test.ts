import { readFile } from 'node:fs/promises';
import { describe, expect, test } from 'vitest';
import type { ProcessPort } from '../../src/core/dependencies.js';
import { parseListeningPorts, readListeningPorts } from '../../src/core/ports.js';

describe('端口监听状态', () => {
  test('从 ss fixture 识别目标端口监听状态', async () => {
    const output = await readFile(new URL('../fixtures/ss/listening.txt', import.meta.url), 'utf8');

    expect(parseListeningPorts(output)).toEqual({
      7890: true,
      7891: false,
      9090: true
    });
  });

  test('兼容 IPv4 IPv6 本地地址和通配地址格式', () => {
    const output = [
      'State  Recv-Q Send-Q Local Address:Port Peer Address:Port Process',
      'LISTEN 0      4096       0.0.0.0:7890    0.0.0.0:*',
      'LISTEN 0      4096       [::1]:7891      [::]:*',
      'LISTEN 0      4096       *:9090          *:*',
      'LISTEN 0      4096       [::]:8080       [::]:*'
    ].join('\n');

    expect(parseListeningPorts(output)).toEqual({
      7890: true,
      7891: true,
      9090: true
    });
  });

  test('读取端口状态时通过注入 process 调用 ss', async () => {
    const calls: string[][] = [];
    const process: ProcessPort = {
      execFile: async (command, args) => {
        calls.push([command, ...args]);
        return {
          exitCode: 0,
          stdout: 'LISTEN 0 4096 127.0.0.1:7890 0.0.0.0:*\n',
          stderr: ''
        };
      }
    };

    const result = await readListeningPorts(process);

    expect(calls).toEqual([
      ['ss', '-ltn']
    ]);
    expect(result).toEqual({
      ok: true,
      value: {
        7890: true,
        7891: false,
        9090: false
      }
    });
  });

  test('ss 返回失败时给出命令错误', async () => {
    const process: ProcessPort = {
      execFile: async () => ({
        exitCode: 1,
        stdout: '',
        stderr: 'permission denied'
      })
    };

    const result = await readListeningPorts(process);

    expect(result).toMatchObject({
      ok: false,
      error: {
        code: 'COMMAND_FAILED'
      }
    });
  });

  test('ss exitCode 为 0 但 stderr 非空时返回命令错误', async () => {
    const process: ProcessPort = {
      execFile: async () => ({
        exitCode: 0,
        stdout: 'State  Recv-Q Send-Q Local Address:Port Peer Address:Port Process\n',
        stderr: 'Cannot open netlink socket: Operation not permitted\n'
      })
    };

    const result = await readListeningPorts(process);

    expect(result).toMatchObject({
      ok: false,
      error: {
        code: 'COMMAND_FAILED'
      }
    });
  });

  test('ss 正常输出但没有监听行时返回全部未监听', async () => {
    const process: ProcessPort = {
      execFile: async () => ({
        exitCode: 0,
        stdout: 'State  Recv-Q Send-Q Local Address:Port Peer Address:Port Process\n',
        stderr: ''
      })
    };

    const result = await readListeningPorts(process);

    expect(result).toEqual({
      ok: true,
      value: {
        7890: false,
        7891: false,
        9090: false
      }
    });
  });
});
