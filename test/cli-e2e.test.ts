import { describe, expect, test } from 'vitest';
import { createProgram } from '../src/cli.js';

describe('CLI 端到端命令注册', () => {
  test('注册所有顶层命令', () => {
    const commandNames = createProgram().commands.map((command) => command.name()).sort();

    expect(commandNames).toEqual(['config', 'node', 'service', 'status']);
  });

  test('config 命令包含所有已设计子命令', () => {
    const configCommand = createProgram()
      .commands
      .find((command) => command.name() === 'config');

    expect(configCommand?.commands.map((command) => command.name()).sort()).toEqual([
      'add',
      'delete',
      'list',
      'rename',
      'use'
    ]);
  });
});
