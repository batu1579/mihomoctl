export type AppErrorCode =
  | 'CONFIG_NOT_SYMLINK'
  | 'TTY_REQUIRED'
  | 'VALIDATION_FAILED'
  | 'ACTIVE_PROFILE_DELETE_FORBIDDEN'
  | 'NOT_FOUND'
  | 'COMMAND_FAILED';

export interface AppError {
  code: AppErrorCode;
  message: string;
}

export interface Ok<T> {
  ok: true;
  value: T;
}

export interface Err {
  ok: false;
  error: AppError;
}

export type Result<T> = Ok<T> | Err;

export function ok<T>(value: T): Ok<T> {
  return {
    ok: true,
    value
  };
}

export function err(code: AppErrorCode, message: string): Err {
  return {
    ok: false,
    error: {
      code,
      message
    }
  };
}

export function isOk<T>(result: Result<T>): result is Ok<T> {
  return result.ok;
}

export function isErr<T>(result: Result<T>): result is Err {
  return !result.ok;
}

export function unwrapOrThrow<T>(result: Result<T>): T {
  if (isOk(result)) {
    return result.value;
  }

  throw new Error(`${result.error.code}: ${result.error.message}`);
}
