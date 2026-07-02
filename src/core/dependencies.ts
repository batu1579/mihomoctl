export interface FileStat {
  isFile(): boolean;
  isDirectory(): boolean;
  isSymbolicLink(): boolean;
}

export interface FileSystemPort {
  readFile(path: string): Promise<string>;
  writeFile(path: string, data: string): Promise<void>;
  copyFile(source: string, destination: string): Promise<void>;
  link(existingPath: string, newPath: string): Promise<void>;
  rename(source: string, destination: string): Promise<void>;
  rm(path: string, options?: FileRemoveOptions): Promise<void>;
  mkdir(path: string, options?: DirectoryCreateOptions): Promise<void>;
  readdir(path: string): Promise<readonly string[]>;
  lstat(path: string): Promise<FileStat>;
  stat(path: string): Promise<FileStat>;
  readlink(path: string): Promise<string>;
  symlink(target: string, path: string): Promise<void>;
  realpath(path: string): Promise<string>;
  mkdtemp(prefix: string): Promise<string>;
}

export interface FileRemoveOptions {
  recursive?: boolean;
  force?: boolean;
}

export interface DirectoryCreateOptions {
  recursive?: boolean;
}

export interface ProcessResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export interface ProcessOptions {
  cwd?: string;
  env?: Readonly<Record<string, string>>;
}

export interface ProcessPort {
  execFile(command: string, args: readonly string[], options?: ProcessOptions): Promise<ProcessResult>;
}

export interface FetchRequestOptions {
  method?: string;
  headers?: Readonly<Record<string, string>>;
  body?: string;
}

export interface FetchHeaders {
  get(name: string): string | null;
}

export interface FetchResponse {
  ok: boolean;
  status: number;
  headers: FetchHeaders;
  text(): Promise<string>;
  json(): Promise<unknown>;
}

export interface FetchPort {
  fetch(url: string | URL, options?: FetchRequestOptions): Promise<FetchResponse>;
}

export interface ClockPort {
  now(): Date;
}

export interface TtyPort {
  stdin: boolean;
  stdout: boolean;
}

export interface PromptChoice<T> {
  name: string;
  value: T;
  description?: string;
}

export interface PromptSearchOptions {
  pageSize?: number;
}

export interface PromptPort {
  select<T>(message: string, choices: readonly PromptChoice<T>[]): Promise<T>;
  search<T>(
    message: string,
    source: (term: string) => Promise<readonly PromptChoice<T>[]> | readonly PromptChoice<T>[],
    options?: PromptSearchOptions
  ): Promise<T>;
  confirm(message: string, defaultValue?: boolean): Promise<boolean>;
}

export interface OutputPort {
  info(message: string): void;
  warn(message: string): void;
  error(message: string): void;
  write(message: string): void;
}

export interface AppDependencies {
  fs: FileSystemPort;
  process: ProcessPort;
  fetch: FetchPort;
  clock: ClockPort;
  tty: TtyPort;
  prompt: PromptPort;
  output: OutputPort;
}
