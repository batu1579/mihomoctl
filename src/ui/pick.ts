import { search as inquirerSearch, select as inquirerSelect } from '@inquirer/prompts';
import type { PromptChoice, TtyPort } from '../core/dependencies.js';
import { err, ok, type Result } from '../core/result.js';

export const DEFAULT_PICK_PAGE_SIZE = 12;

export interface SearchPromptConfig<T> {
  readonly message: string;
  readonly pageSize: number;
  readonly source: (term: string) => readonly PromptChoice<T>[] | Promise<readonly PromptChoice<T>[]>;
}

export type SelectPromptConfig<T> = Parameters<typeof inquirerSelect<T>>[0];
export type SearchPrompt<T> = (config: SearchPromptConfig<T>) => Promise<T>;
export type SelectPrompt<T> = (config: SelectPromptConfig<T>) => Promise<T>;

export interface PickFromLargeListOptions<T> {
  readonly tty: TtyPort;
  readonly message: string;
  readonly choices: readonly PromptChoice<T>[];
  readonly alternativeCommandText: string;
  readonly pageSize?: number;
  readonly searchPrompt?: SearchPrompt<T>;
}

export interface SelectFromShortListOptions<T> {
  readonly tty: TtyPort;
  readonly message: string;
  readonly choices: readonly PromptChoice<T>[];
  readonly alternativeCommandText: string;
  readonly selectPrompt?: SelectPrompt<T>;
}

export function filterChoices<T>(
  choices: readonly PromptChoice<T>[],
  term: string
): PromptChoice<T>[] {
  const normalizedTerm = term.trim().toLowerCase();

  if (normalizedTerm.length === 0) {
    return [...choices];
  }

  return choices.filter((choice) => choice.name.toLowerCase().includes(normalizedTerm));
}

export function requireTtyForInteractive(
  tty: TtyPort,
  alternativeCommandText: string
): Result<void> {
  if (tty.stdin && tty.stdout) {
    return ok(undefined);
  }

  return err(
    'TTY_REQUIRED',
    `当前环境没有可用 TTY，无法使用交互式选择；请改用 ${alternativeCommandText}。`
  );
}

export async function pickFromLargeList<T>(
  options: PickFromLargeListOptions<T>
): Promise<Result<T>> {
  const ttyResult = requireTtyForInteractive(options.tty, options.alternativeCommandText);

  if (!ttyResult.ok) {
    return ttyResult;
  }

  const prompt = options.searchPrompt ?? defaultSearchPrompt;
  const value = await prompt({
    message: options.message,
    pageSize: options.pageSize ?? DEFAULT_PICK_PAGE_SIZE,
    source: (term: string) => filterChoices(options.choices, term)
  });

  return ok(value);
}

async function defaultSearchPrompt<T>(config: SearchPromptConfig<T>): Promise<T> {
  return inquirerSearch<T>({
    message: config.message,
    pageSize: config.pageSize,
    source: async (term: string | undefined) => config.source(term ?? '')
  });
}

export async function selectFromShortList<T>(
  options: SelectFromShortListOptions<T>
): Promise<Result<T>> {
  const ttyResult = requireTtyForInteractive(options.tty, options.alternativeCommandText);

  if (!ttyResult.ok) {
    return ttyResult;
  }

  const prompt = options.selectPrompt ?? inquirerSelect;
  const value = await prompt<T>({
    message: options.message,
    choices: options.choices
  });

  return ok(value);
}
