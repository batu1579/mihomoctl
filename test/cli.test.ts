import { describe, expect, test } from 'vitest';
import { createProgram } from '../src/cli.js';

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
});
