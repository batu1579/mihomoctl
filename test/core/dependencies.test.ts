import { describe, expect, test } from 'vitest';
import type { AppDependencies } from '../../src/core/dependencies.js';

describe('AppDependencies', () => {
  test('可以表达无 TTY 运行环境且不使用 any', () => {
    const deps: Pick<AppDependencies, 'tty'> = {
      tty: {
        stdin: false,
        stdout: false
      }
    };

    expect(deps.tty.stdin).toBe(false);
    expect(deps.tty.stdout).toBe(false);
  });
});
