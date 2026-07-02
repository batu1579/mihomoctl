import type { ProcessPort, ProcessResult } from './dependencies.js';
import { err, ok, type Result } from './result.js';

export const STATUS_PORTS = [7890, 7891, 9090] as const;

export type StatusPort = typeof STATUS_PORTS[number];
export type ListeningPorts = Record<StatusPort, boolean>;

const SS_COMMAND = 'ss';
const SS_ARGS = ['-ltn'] as const;

export function parseListeningPorts(output: string): ListeningPorts {
  const ports = createEmptyListeningPorts();

  for (const line of output.split(/\r?\n/u)) {
    const localAddress = readLocalAddressToken(line);

    if (localAddress === undefined) {
      continue;
    }

    const port = parseStatusPort(localAddress);

    if (port !== undefined) {
      ports[port] = true;
    }
  }

  return ports;
}

export async function readListeningPorts(process: ProcessPort): Promise<Result<ListeningPorts>> {
  let result: ProcessResult;

  try {
    result = await process.execFile(SS_COMMAND, SS_ARGS);
  } catch (error: unknown) {
    return err('COMMAND_FAILED', formatThrownFailure(error));
  }

  if (result.exitCode !== 0) {
    return err('COMMAND_FAILED', formatProcessFailure(result));
  }

  return ok(parseListeningPorts(result.stdout));
}

function createEmptyListeningPorts(): ListeningPorts {
  return {
    7890: false,
    7891: false,
    9090: false
  };
}

function readLocalAddressToken(line: string): string | undefined {
  const columns = line.trim().split(/\s+/u);

  if (columns.length === 0 || columns[0] === 'State' || columns[0] === 'Netid') {
    return undefined;
  }

  const listenIndex = columns.findIndex((column) => column.toUpperCase() === 'LISTEN');
  if (listenIndex >= 0) {
    return columns[listenIndex + 3];
  }

  return columns[3];
}

function parseStatusPort(localAddress: string): StatusPort | undefined {
  const match = localAddress.match(/:(\d+)$/u);
  const portText = match?.[1];

  if (portText === undefined) {
    return undefined;
  }

  const port = Number(portText);
  return isStatusPort(port) ? port : undefined;
}

function isStatusPort(port: number): port is StatusPort {
  return STATUS_PORTS.some((statusPort) => statusPort === port);
}

function formatThrownFailure(error: unknown): string {
  const detail = error instanceof Error ? error.message : String(error);
  return `ss -ltn 执行失败：${detail}`;
}

function formatProcessFailure(result: ProcessResult): string {
  const stderr = result.stderr.trim();
  const stdout = result.stdout.trim();

  if (stderr.length > 0) {
    return `ss -ltn 执行失败：${stderr}`;
  }

  if (stdout.length > 0) {
    return `ss -ltn 执行失败：${stdout}`;
  }

  return `ss -ltn 执行失败：exitCode ${result.exitCode}`;
}
