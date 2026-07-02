import { describe, expect, test } from 'vitest';
import { err, isErr, isOk, ok, unwrapOrThrow } from '../../src/core/result.js';

describe('result', () => {
  test('ok 结果携带类型化值', () => {
    const result = ok({ active: true });

    expect(isOk(result)).toBe(true);
    expect(isErr(result)).toBe(false);
    expect(unwrapOrThrow(result)).toEqual({ active: true });
  });

  test('err 结果携带错误码和中文消息', () => {
    const result = err('CONFIG_NOT_SYMLINK', '需要先初始化配置 symlink');

    expect(isErr(result)).toBe(true);
    expect(result).toEqual({
      ok: false,
      error: {
        code: 'CONFIG_NOT_SYMLINK',
        message: '需要先初始化配置 symlink'
      }
    });
  });
});
