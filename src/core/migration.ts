import { posix as pathPosix } from 'node:path';
import type { ClockPort, TtyPort } from './dependencies.js';
import { err, ok, type Result } from './result.js';

export type MigrationStep =
  | {
    kind: 'backup-active-config';
    source: string;
    destination: string;
  }
  | {
    kind: 'import-active-config';
    source: string;
    destination: string;
  }
  | {
    kind: 'validate-imported-profile';
    path: string;
  }
  | {
    kind: 'replace-active-symlink';
    targetProfilePath: string;
    activeConfigPath: string;
  }
  | {
    kind: 'restart-mihomo-service';
    service: 'mihomo';
  }
  | {
    kind: 'show-status';
  };

export interface ConfigMigrationPlan {
  activeConfigPath: string;
  backupPath: string;
  importedProfilePath: string;
  steps: readonly MigrationStep[];
}

export interface PlanConfigMigrationOptions {
  activeConfigPath: string;
  profilesDir: string;
  tty: Pick<TtyPort, 'stdin' | 'stdout'>;
  clock?: Pick<ClockPort, 'now'>;
}

const systemClock: Pick<ClockPort, 'now'> = {
  now: () => new Date()
};

export async function planConfigMigration(options: PlanConfigMigrationOptions): Promise<Result<ConfigMigrationPlan>> {
  if (!options.tty.stdin || !options.tty.stdout) {
    return err(
      'TTY_REQUIRED',
      '检测到 /etc/mihomo/config.yaml 是普通文件；非 TTY 环境不会执行迁移，请运行 mihomoctl config。'
    );
  }

  const timestamp = formatTimestamp((options.clock ?? systemClock).now());
  const backupPath = `${options.activeConfigPath}.mihomoctl-${timestamp}.bak`;
  const importedProfilePath = pathPosix.join(options.profilesDir, `imported-${timestamp}.yaml`);

  return ok({
    activeConfigPath: options.activeConfigPath,
    backupPath,
    importedProfilePath,
    steps: [
      {
        kind: 'backup-active-config',
        source: options.activeConfigPath,
        destination: backupPath
      },
      {
        kind: 'import-active-config',
        source: options.activeConfigPath,
        destination: importedProfilePath
      },
      {
        kind: 'validate-imported-profile',
        path: importedProfilePath
      },
      {
        kind: 'replace-active-symlink',
        targetProfilePath: importedProfilePath,
        activeConfigPath: options.activeConfigPath
      },
      {
        kind: 'restart-mihomo-service',
        service: 'mihomo'
      },
      {
        kind: 'show-status'
      }
    ]
  });
}

function formatTimestamp(date: Date): string {
  return [
    date.getUTCFullYear().toString(),
    pad2(date.getUTCMonth() + 1),
    pad2(date.getUTCDate()),
    pad2(date.getUTCHours()),
    pad2(date.getUTCMinutes()),
    pad2(date.getUTCSeconds()),
    pad3(date.getUTCMilliseconds())
  ].join('');
}

function pad2(value: number): string {
  return value.toString().padStart(2, '0');
}

function pad3(value: number): string {
  return value.toString().padStart(3, '0');
}
