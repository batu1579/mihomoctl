# mihomoctl Implementation Plan（实施计划）

> **For agentic workers / 给 agentic workers：** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development`（推荐）或 `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 交付一个可全局安装的 TypeScript CLI `mihomoctl`，用于实时查看和管理本机 `mihomo` 服务、节点和 profile 配置。

**Architecture:** CLI 层只负责 commander 命令解析和输出编排；业务层通过显式依赖注入访问文件系统、进程、网络、TTY 和交互组件；测试通过内存适配器和 fixture 覆盖行为，避免触碰真实 `/etc/mihomo`、`systemctl`、`ss`、`mihomo.service` 和外部网络。配置状态不落盘，活跃配置只通过 `/etc/mihomo/config.yaml` symlink 实时解析。

**Tech Stack:** TypeScript、commander、@inquirer/prompts、yaml、Node 内置 `fetch`、Vitest。

---

## 执行规则

- 每个任务都按 TDD 执行：先写失败测试，再写最小实现，再重构。
- 所有测试文件放在 `test/`，测试夹具放在 `test/fixtures/`。
- 禁止在 `src/` 放置 `*.test.ts` 或 `*.spec.ts`。
- 禁止使用 `any`；需要未知输入时使用 `unknown` 并做运行时收窄。
- 测试不得写入真实 `/etc/mihomo`，不得调用真实 `systemctl`、`ss`、`mihomo`、OpenAI、Google 或 ipinfo。
- 每个任务完成时运行任务内测试、`npm run typecheck`，涉及入口或打包时运行 `npm run build`。
- 每个任务独立提交。提交前用 `git diff --name-only` 确认只包含该任务文件。

## 文件结构

- `src/index.ts`：保留 shebang，调用 `main(process.argv, process.env)`，把退出码交给 Node 进程。
- `src/cli.ts`：创建 commander program，注册顶层命令和子命令，向命令处理器传入依赖。
- `src/types.ts`：共享领域类型，例如路径配置、服务状态、端口状态、profile 摘要、网络可达性、命令结果。
- `src/core/result.ts`：统一 `Ok` / `Err` 结果类型和错误码。
- `src/core/dependencies.ts`：定义文件系统、进程执行、fetch、时钟、TTY、交互选择和输出依赖接口。
- `src/core/paths.ts`：默认路径、profile 目录解析、文件名校验、profile 文件扩展校验。
- `src/core/profiles.ts`：profile 列表、活跃 symlink 解析、当前 profile 标记、外部目录判断。
- `src/core/config-yaml.ts`：YAML 解析、必要字段补齐、候选配置序列化。
- `src/core/mihomo-validator.ts`：用临时目录和 `mihomo -t -d <dir>` 校验候选配置。
- `src/core/symlink.ts`：原子 symlink 替换和迁移前备份策略。
- `src/core/service.ts`：`systemctl` enabled/active/restart/enable/disable 适配。
- `src/core/ports.ts`：解析 `ss` 输出并判断 7890、7891、9090 监听状态。
- `src/core/network.ts`：ipinfo、OpenAI/Codex、Google 可达性检查。
- `src/core/mihomo-api.ts`：访问 `http://127.0.0.1:9090/proxies` 并切换策略组节点。
- `src/core/status.ts`：汇总服务、端口、配置、节点、出口国家和网络可达性。
- `src/commands/status.ts`：实现 `mihomoctl status` 输出。
- `src/commands/service.ts`：实现 `mihomoctl service` 及其子命令。
- `src/commands/node.ts`：实现 `mihomoctl node`、`node list`、`node use`。
- `src/commands/config.ts`：实现 `mihomoctl config`、`list`、`add`、`use`、`delete`、`rename`。
- `src/ui/pick.ts`：实现 `pickFromLargeList<T>()` 和无 TTY 错误。
- `src/ui/format.ts`：统一中文输出、状态表格和错误消息。
- `test/fixtures/profiles/`：profile YAML fixture。
- `test/fixtures/ss/`：`ss` 输出 fixture。
- `test/fixtures/mihomo-api/`：mihomo API JSON fixture。

## Task 1: 结果类型、依赖接口和测试约束

**Files:**
- Create: `src/core/result.ts`
- Create: `src/core/dependencies.ts`
- Modify: `src/types.ts`
- Test: `test/core/result.test.ts`
- Test: `test/core/dependencies.test.ts`

- [ ] **Step 1: Write the failing tests**

```ts
// test/core/result.test.ts
import { describe, expect, test } from 'vitest';
import { err, isErr, isOk, ok, unwrapOrThrow } from '../../src/core/result.js';

describe('result', () => {
  test('ok result carries a typed value', () => {
    const result = ok({ active: true });

    expect(isOk(result)).toBe(true);
    expect(isErr(result)).toBe(false);
    expect(unwrapOrThrow(result)).toEqual({ active: true });
  });

  test('err result carries a code and message', () => {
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
```

```ts
// test/core/dependencies.test.ts
import { describe, expect, test } from 'vitest';
import type { AppDependencies } from '../../src/core/dependencies.js';

describe('AppDependencies', () => {
  test('can model non-TTY execution without any', () => {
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
```

- [ ] **Step 2: Run tests to verify RED**

Run: `npm test -- test/core/result.test.ts test/core/dependencies.test.ts`

Expected: FAIL，提示找不到 `src/core/result.js` 或 `src/core/dependencies.js`。

- [ ] **Step 3: Implement minimal code**

Create `src/core/result.ts` with exported `AppErrorCode`, `AppError`, `Ok<T>`, `Err`, `Result<T>`, `ok`, `err`, `isOk`, `isErr`, `unwrapOrThrow`.

Create `src/core/dependencies.ts` with exported interfaces for `FileSystemPort`, `ProcessPort`, `FetchPort`, `ClockPort`, `TtyPort`, `PromptPort`, `OutputPort`, and `AppDependencies`. Every method returns typed `Promise` values and uses `unknown` for untrusted JSON.

Update `src/types.ts` with shared types:

```ts
export type TopLevelCommand = 'status' | 'node' | 'service' | 'config';
export type ProfileFileExtension = '.yaml' | '.yml';
export type ServiceAction = 'status' | 'on' | 'off' | 'restart';
export type NetworkTarget = 'ipinfo' | 'openai' | 'google';
```

- [ ] **Step 4: Run tests to verify GREEN**

Run: `npm test -- test/core/result.test.ts test/core/dependencies.test.ts`

Expected: PASS，2 个测试文件通过。

- [ ] **Step 5: Typecheck and commit**

Run: `npm run typecheck`

Expected: exit 0。

Commit:

```bash
git add src/core/result.ts src/core/dependencies.ts src/types.ts test/core/result.test.ts test/core/dependencies.test.ts
git commit -m "feat: add core result and dependency ports"
```

## Task 2: CLI 程序骨架和帮助输出

**Files:**
- Modify: `src/index.ts`
- Create: `src/cli.ts`
- Create: `src/ui/format.ts`
- Test: `test/cli.test.ts`

- [ ] **Step 1: Write the failing tests**

```ts
// test/cli.test.ts
import { describe, expect, test } from 'vitest';
import { createProgram } from '../src/cli.js';

describe('CLI help', () => {
  test('registers top-level commands', () => {
    const program = createProgram();
    const help = program.helpInformation();

    expect(help).toContain('status');
    expect(help).toContain('node');
    expect(help).toContain('service');
    expect(help).toContain('config');
  });

  test('uses mihomoctl as command name', () => {
    const program = createProgram();

    expect(program.name()).toBe('mihomoctl');
  });
});
```

- [ ] **Step 2: Run test to verify RED**

Run: `npm test -- test/cli.test.ts`

Expected: FAIL，提示找不到 `src/cli.js` 或 `createProgram`。

- [ ] **Step 3: Implement minimal code**

Create `src/cli.ts` exporting `createProgram()` and `main(argv, env, deps?)`. Register commands without business behavior beyond returning “命令尚未实现” for unimplemented handlers. `src/index.ts` imports `main` and sets `process.exitCode`.

Create `src/ui/format.ts` exporting `formatError(message: string): string` and `formatInfo(message: string): string` for later reuse.

- [ ] **Step 4: Run test to verify GREEN**

Run: `npm test -- test/cli.test.ts`

Expected: PASS。

- [ ] **Step 5: Build and commit**

Run: `npm run typecheck`

Expected: exit 0。

Run: `npm run build`

Expected: exit 0 and `dist/index.js` exists.

Commit:

```bash
git add src/index.ts src/cli.ts src/ui/format.ts test/cli.test.ts
git commit -m "feat: add mihomoctl cli skeleton"
```

## Task 3: profile 路径、文件名和 symlink 状态读取

**Files:**
- Create: `src/core/paths.ts`
- Create: `src/core/profiles.ts`
- Create: `test/core/profiles.test.ts`
- Create: `test/fixtures/profiles/korea.yaml`
- Create: `test/fixtures/profiles/us.yml`

- [ ] **Step 1: Write the failing tests**

```ts
// test/core/profiles.test.ts
import { describe, expect, test } from 'vitest';
import { listProfiles, resolveProfileName } from '../../src/core/profiles.js';
import { isProfileFileName } from '../../src/core/paths.js';

describe('profile files', () => {
  test('accepts only yaml and yml file names without path separators', () => {
    expect(isProfileFileName('korea.yaml')).toBe(true);
    expect(isProfileFileName('us.yml')).toBe(true);
    expect(isProfileFileName('../secret.yaml')).toBe(false);
    expect(isProfileFileName('mihomo.json')).toBe(false);
  });

  test('lists all yaml and yml profiles and marks the active symlink target', async () => {
    const files = new Map<string, string>([
      ['/etc/mihomo/profiles/korea.yaml', 'mode: rule\n'],
      ['/etc/mihomo/profiles/us.yml', 'mode: rule\n'],
      ['/etc/mihomo/profiles/readme.txt', 'ignore\n']
    ]);
    const fs = {
      readDir: async () => ['korea.yaml', 'us.yml', 'readme.txt'],
      realPath: async (path: string) => path === '/etc/mihomo/config.yaml'
        ? '/etc/mihomo/profiles/us.yml'
        : path,
      lstat: async (path: string) => ({ isSymbolicLink: path === '/etc/mihomo/config.yaml', isFile: files.has(path) })
    };

    const profiles = await listProfiles({
      fs,
      profilesDir: '/etc/mihomo/profiles',
      activeConfigPath: '/etc/mihomo/config.yaml'
    });

    expect(profiles).toEqual([
      { name: 'korea.yaml', path: '/etc/mihomo/profiles/korea.yaml', active: false },
      { name: 'us.yml', path: '/etc/mihomo/profiles/us.yml', active: true }
    ]);
  });

  test('resolves a profile name inside the configured directory', () => {
    expect(resolveProfileName('/etc/mihomo/profiles', 'korea.yaml')).toBe('/etc/mihomo/profiles/korea.yaml');
  });
});
```

- [ ] **Step 2: Run test to verify RED**

Run: `npm test -- test/core/profiles.test.ts`

Expected: FAIL，提示找不到 `src/core/profiles.js` 或 `src/core/paths.js`。

- [ ] **Step 3: Implement minimal code**

Implement `DEFAULT_ACTIVE_CONFIG_PATH = '/etc/mihomo/config.yaml'`, `DEFAULT_PROFILES_DIR = '/etc/mihomo/profiles'`, `isProfileFileName`, `resolveProfileName`, `listProfiles`. The implementation must preserve all `.yaml` and `.yml` entries and must not truncate lists.

- [ ] **Step 4: Run test to verify GREEN**

Run: `npm test -- test/core/profiles.test.ts`

Expected: PASS。

- [ ] **Step 5: Typecheck and commit**

Run: `npm run typecheck`

Expected: exit 0。

Commit:

```bash
git add src/core/paths.ts src/core/profiles.ts test/core/profiles.test.ts test/fixtures/profiles/korea.yaml test/fixtures/profiles/us.yml
git commit -m "feat: add profile path handling"
```

## Task 4: YAML 补齐和 mihomo 校验适配器

**Files:**
- Create: `src/core/config-yaml.ts`
- Create: `src/core/mihomo-validator.ts`
- Test: `test/core/config-yaml.test.ts`
- Test: `test/core/mihomo-validator.test.ts`
- Fixture: `test/fixtures/profiles/minimal.yaml`

- [ ] **Step 1: Write the failing tests**

```ts
// test/core/config-yaml.test.ts
import { describe, expect, test } from 'vitest';
import { normalizeMihomoConfigYaml } from '../../src/core/config-yaml.js';

describe('normalizeMihomoConfigYaml', () => {
  test('adds required mihomo controller fields without removing existing keys', () => {
    const output = normalizeMihomoConfigYaml('proxies: []\nproxy-groups: []\n');

    expect(output).toContain('mode: rule');
    expect(output).toContain('external-controller: 127.0.0.1:9090');
    expect(output).toContain('store-selected: true');
    expect(output).toContain('proxies: []');
  });
});
```

```ts
// test/core/mihomo-validator.test.ts
import { describe, expect, test } from 'vitest';
import { validateMihomoConfig } from '../../src/core/mihomo-validator.js';

describe('validateMihomoConfig', () => {
  test('writes candidate config into a temp config.yaml and runs mihomo -t -d tempDir', async () => {
    const calls: string[][] = [];
    const result = await validateMihomoConfig({
      yamlText: 'mode: rule\n',
      tempDir: '/tmp/mihomoctl-test',
      fs: {
        mkdir: async () => undefined,
        writeFile: async () => undefined,
        rm: async () => undefined
      },
      process: {
        execFile: async (command, args) => {
          calls.push([command, ...args]);
          return { exitCode: 0, stdout: 'ok', stderr: '' };
        }
      }
    });

    expect(result.ok).toBe(true);
    expect(calls).toEqual([['mihomo', '-t', '-d', '/tmp/mihomoctl-test']]);
  });
});
```

- [ ] **Step 2: Run tests to verify RED**

Run: `npm test -- test/core/config-yaml.test.ts test/core/mihomo-validator.test.ts`

Expected: FAIL，提示目标模块不存在。

- [ ] **Step 3: Implement minimal code**

Use `yaml` package to parse and stringify config. `profile` must become an object and `profile.store-selected` must be `true`. `validateMihomoConfig` writes `<tempDir>/config.yaml`, runs `mihomo -t -d <tempDir>`, returns `Result<void>`, and removes temp dir in both success and failure paths.

- [ ] **Step 4: Run tests to verify GREEN**

Run: `npm test -- test/core/config-yaml.test.ts test/core/mihomo-validator.test.ts`

Expected: PASS。

- [ ] **Step 5: Typecheck and commit**

Run: `npm run typecheck`

Expected: exit 0。

Commit:

```bash
git add src/core/config-yaml.ts src/core/mihomo-validator.ts test/core/config-yaml.test.ts test/core/mihomo-validator.test.ts test/fixtures/profiles/minimal.yaml
git commit -m "feat: normalize and validate mihomo configs"
```

## Task 5: 原子 symlink 替换和普通文件迁移

**Files:**
- Create: `src/core/symlink.ts`
- Create: `src/core/migration.ts`
- Test: `test/core/symlink.test.ts`
- Test: `test/core/migration.test.ts`

- [ ] **Step 1: Write the failing tests**

```ts
// test/core/symlink.test.ts
import { describe, expect, test } from 'vitest';
import { replaceActiveConfigSymlink } from '../../src/core/symlink.js';

describe('replaceActiveConfigSymlink', () => {
  test('creates a temporary symlink and renames it over config.yaml', async () => {
    const operations: string[] = [];
    await replaceActiveConfigSymlink({
      activeConfigPath: '/etc/mihomo/config.yaml',
      targetProfilePath: '/etc/mihomo/profiles/korea.yaml',
      fs: {
        symlink: async (target, path) => operations.push(`symlink ${target} ${path}`),
        rename: async (from, to) => operations.push(`rename ${from} ${to}`)
      },
      clock: { now: () => new Date('2026-07-02T00:00:00.000Z') }
    });

    expect(operations).toEqual([
      'symlink /etc/mihomo/profiles/korea.yaml /etc/mihomo/.config.yaml.mihomoctl-20260702000000000.tmp',
      'rename /etc/mihomo/.config.yaml.mihomoctl-20260702000000000.tmp /etc/mihomo/config.yaml'
    ]);
  });
});
```

```ts
// test/core/migration.test.ts
import { describe, expect, test } from 'vitest';
import { planConfigMigration } from '../../src/core/migration.js';

describe('planConfigMigration', () => {
  test('refuses migration in non-TTY mode', async () => {
    const result = await planConfigMigration({
      activeConfigPath: '/etc/mihomo/config.yaml',
      profilesDir: '/etc/mihomo/profiles',
      tty: { stdin: false, stdout: false }
    });

    expect(result).toEqual({
      ok: false,
      error: {
        code: 'TTY_REQUIRED',
        message: '检测到 /etc/mihomo/config.yaml 是普通文件；非 TTY 环境不会执行迁移，请运行 mihomoctl config。'
      }
    });
  });
});
```

- [ ] **Step 2: Run tests to verify RED**

Run: `npm test -- test/core/symlink.test.ts test/core/migration.test.ts`

Expected: FAIL，提示模块不存在。

- [ ] **Step 3: Implement minimal code**

Implement deterministic temp symlink names from `clock.now()`. Implement migration planning that refuses non-TTY destructive action, produces backup path, imported profile path, validation step, symlink replacement step, service restart step, and status display step for interactive flow.

- [ ] **Step 4: Run tests to verify GREEN**

Run: `npm test -- test/core/symlink.test.ts test/core/migration.test.ts`

Expected: PASS。

- [ ] **Step 5: Typecheck and commit**

Run: `npm run typecheck`

Expected: exit 0。

Commit:

```bash
git add src/core/symlink.ts src/core/migration.ts test/core/symlink.test.ts test/core/migration.test.ts
git commit -m "feat: add config symlink migration primitives"
```

## Task 6: systemctl 服务适配器和 service 命令

**Files:**
- Create: `src/core/service.ts`
- Create: `src/commands/service.ts`
- Modify: `src/cli.ts`
- Test: `test/core/service.test.ts`
- Test: `test/commands/service.test.ts`

- [ ] **Step 1: Write the failing tests**

```ts
// test/core/service.test.ts
import { describe, expect, test } from 'vitest';
import { getServiceStatus, runServiceAction } from '../../src/core/service.js';

describe('service core', () => {
  test('reads enabled and active status through systemctl', async () => {
    const calls: string[][] = [];
    const process = {
      execFile: async (command: string, args: string[]) => {
        calls.push([command, ...args]);
        return { exitCode: 0, stdout: 'enabled\n', stderr: '' };
      }
    };

    const result = await getServiceStatus(process);

    expect(result.ok).toBe(true);
    expect(calls).toEqual([
      ['systemctl', 'is-enabled', 'mihomo.service'],
      ['systemctl', 'is-active', 'mihomo.service']
    ]);
  });

  test('maps on off restart to systemctl commands', async () => {
    const calls: string[][] = [];
    const process = {
      execFile: async (command: string, args: string[]) => {
        calls.push([command, ...args]);
        return { exitCode: 0, stdout: '', stderr: '' };
      }
    };

    await runServiceAction(process, 'on');
    await runServiceAction(process, 'off');
    await runServiceAction(process, 'restart');

    expect(calls).toEqual([
      ['systemctl', 'enable', '--now', 'mihomo.service'],
      ['systemctl', 'disable', '--now', 'mihomo.service'],
      ['systemctl', 'restart', 'mihomo.service']
    ]);
  });
});
```

- [ ] **Step 2: Run tests to verify RED**

Run: `npm test -- test/core/service.test.ts test/commands/service.test.ts`

Expected: FAIL，提示模块或命令处理器不存在。

- [ ] **Step 3: Implement minimal code**

Implement service core with typed action union. Implement command handlers for `service status`, `service on`, `service off`, `service restart`; `mihomoctl service` without subcommand uses prompt dependency and refuses non-TTY with a Chinese message naming pure CLI alternatives.

- [ ] **Step 4: Run tests to verify GREEN**

Run: `npm test -- test/core/service.test.ts test/commands/service.test.ts`

Expected: PASS。

- [ ] **Step 5: Typecheck, build, commit**

Run: `npm run typecheck`

Expected: exit 0。

Run: `npm run build`

Expected: exit 0。

Commit:

```bash
git add src/core/service.ts src/commands/service.ts src/cli.ts test/core/service.test.ts test/commands/service.test.ts
git commit -m "feat: add service command"
```

## Task 7: 端口、网络、mihomo API 只读能力和状态聚合

**Files:**
- Create: `src/core/ports.ts`
- Create: `src/core/network.ts`
- Create: `src/core/mihomo-api.ts`
- Create: `src/core/status.ts`
- Create: `src/commands/status.ts`
- Modify: `src/cli.ts`
- Test: `test/core/ports.test.ts`
- Test: `test/core/network.test.ts`
- Test: `test/core/mihomo-api-status.test.ts`
- Test: `test/core/status.test.ts`
- Test: `test/commands/status.test.ts`
- Fixture: `test/fixtures/ss/listening.txt`
- Fixture: `test/fixtures/mihomo-api/proxies.json`

- [ ] **Step 1: Write the failing tests**

```ts
// test/core/ports.test.ts
import { describe, expect, test } from 'vitest';
import { parseListeningPorts } from '../../src/core/ports.js';

describe('parseListeningPorts', () => {
  test('detects 7890 7891 and 9090 from ss output', () => {
    const output = [
      'tcp LISTEN 0 4096 127.0.0.1:7890 0.0.0.0:*',
      'tcp LISTEN 0 4096 127.0.0.1:9090 0.0.0.0:*'
    ].join('\n');

    expect(parseListeningPorts(output)).toEqual({
      7890: true,
      7891: false,
      9090: true
    });
  });
});
```

```ts
// test/core/network.test.ts
import { describe, expect, test } from 'vitest';
import { checkOpenAIReachability } from '../../src/core/network.js';

describe('network checks', () => {
  test('treats OpenAI HTTP 401 as reachable', async () => {
    const result = await checkOpenAIReachability(async () => new Response('', { status: 401 }));

    expect(result).toEqual({ target: 'openai', reachable: true, status: 401 });
  });
});
```

```ts
// test/core/mihomo-api-status.test.ts
import { describe, expect, test } from 'vitest';
import { getCurrentProxySelection } from '../../src/core/mihomo-api.js';

describe('getCurrentProxySelection', () => {
  test('reads current node from the default policy group', async () => {
    const payload = {
      proxies: {
        '🚀 节点选择': {
          type: 'Selector',
          now: 'HK 01',
          all: ['HK 01', 'US 01']
        }
      }
    };

    const result = await getCurrentProxySelection(async () => new Response(JSON.stringify(payload)));

    expect(result).toEqual({
      group: '🚀 节点选择',
      current: 'HK 01'
    });
  });
});
```

- [ ] **Step 2: Run tests to verify RED**

Run: `npm test -- test/core/ports.test.ts test/core/network.test.ts test/core/mihomo-api-status.test.ts test/core/status.test.ts test/commands/status.test.ts`

Expected: FAIL，提示模块不存在。

- [ ] **Step 3: Implement minimal code**

Implement `ss -ltn` adapter, parse exact ports 7890/7891/9090, implement network checks for ipinfo/OpenAI/Google with status rules from `docs/design.md`, implement `getCurrentProxySelection` against `http://127.0.0.1:9090/proxies`, and implement `buildStatusReport(deps)` that composes service, ports, profiles, mihomo API current node and network checks.

- [ ] **Step 4: Run tests to verify GREEN**

Run: `npm test -- test/core/ports.test.ts test/core/network.test.ts test/core/mihomo-api-status.test.ts test/core/status.test.ts test/commands/status.test.ts`

Expected: PASS。

- [ ] **Step 5: Typecheck, build, commit**

Run: `npm run typecheck`

Expected: exit 0。

Run: `npm run build`

Expected: exit 0。

Commit:

```bash
git add src/core/ports.ts src/core/network.ts src/core/mihomo-api.ts src/core/status.ts src/commands/status.ts src/cli.ts test/core/ports.test.ts test/core/network.test.ts test/core/mihomo-api-status.test.ts test/core/status.test.ts test/commands/status.test.ts test/fixtures/ss/listening.txt test/fixtures/mihomo-api/proxies.json
git commit -m "feat: add status command"
```

## Task 8: mihomo API 和 node 命令

**Files:**
- Modify: `src/core/mihomo-api.ts`
- Create: `src/commands/node.ts`
- Modify: `src/cli.ts`
- Test: `test/core/mihomo-api.test.ts`
- Test: `test/commands/node.test.ts`

- [ ] **Step 1: Write the failing tests**

```ts
// test/core/mihomo-api.test.ts
import { describe, expect, test } from 'vitest';
import { listSelectableNodes, switchNode } from '../../src/core/mihomo-api.js';

describe('mihomo api', () => {
  test('extracts nodes from the default policy group', async () => {
    const payload = {
      proxies: {
        '🚀 节点选择': {
          type: 'Selector',
          now: 'HK 01',
          all: ['HK 01', 'US 01']
        }
      }
    };
    const nodes = await listSelectableNodes(async () => new Response(JSON.stringify(payload)));

    expect(nodes).toEqual({
      group: '🚀 节点选择',
      current: 'HK 01',
      nodes: ['HK 01', 'US 01']
    });
  });

  test('switches node through PUT /proxies/group', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    await switchNode({
      fetch: async (url, init) => {
        calls.push({ url: String(url), init });
        return new Response('', { status: 204 });
      },
      group: '🚀 节点选择',
      node: 'US 01'
    });

    expect(calls[0]?.url).toBe('http://127.0.0.1:9090/proxies/%F0%9F%9A%80%20%E8%8A%82%E7%82%B9%E9%80%89%E6%8B%A9');
    expect(calls[0]?.init?.method).toBe('PUT');
    expect(calls[0]?.init?.body).toBe(JSON.stringify({ name: 'US 01' }));
  });
});
```

- [ ] **Step 2: Run tests to verify RED**

Run: `npm test -- test/core/mihomo-api.test.ts test/commands/node.test.ts`

Expected: FAIL，提示 `switchNode` 或 node 命令处理器不存在。

- [ ] **Step 3: Implement minimal code**

Extend the existing `src/core/mihomo-api.ts` with node listing and switching. Keep default group `🚀 节点选择`, decode unknown JSON safely, implement `node list [关键词]` contains-style filtering, `node use <节点名>` switching and status display callback, and interactive `node` using `pickFromLargeList`.

- [ ] **Step 4: Run tests to verify GREEN**

Run: `npm test -- test/core/mihomo-api.test.ts test/commands/node.test.ts`

Expected: PASS。

- [ ] **Step 5: Typecheck, build, commit**

Run: `npm run typecheck`

Expected: exit 0。

Run: `npm run build`

Expected: exit 0。

Commit:

```bash
git add src/core/mihomo-api.ts src/commands/node.ts src/cli.ts test/core/mihomo-api.test.ts test/commands/node.test.ts
git commit -m "feat: add node commands"
```

## Task 9: 大列表选择组件和无 TTY 保护

**Files:**
- Create: `src/ui/pick.ts`
- Test: `test/ui/pick.test.ts`

- [ ] **Step 1: Write the failing tests**

```ts
// test/ui/pick.test.ts
import { describe, expect, test } from 'vitest';
import { filterChoices, requireTtyForInteractive } from '../../src/ui/pick.js';

describe('pickFromLargeList helpers', () => {
  test('filterChoices returns every matching item without fixed truncation', () => {
    const choices = Array.from({ length: 80 }, (_, index) => ({
      name: `香港节点 ${index}`,
      value: index
    }));

    const result = filterChoices(choices, '香港');

    expect(result).toHaveLength(80);
  });

  test('requireTtyForInteractive rejects non-TTY with pure CLI suggestion', () => {
    const result = requireTtyForInteractive(
      { stdin: false, stdout: false },
      'mihomoctl node list [关键词] 或 mihomoctl node use <节点名>'
    );

    expect(result).toEqual({
      ok: false,
      error: {
        code: 'TTY_REQUIRED',
        message: '当前环境没有可用 TTY，无法使用交互式选择；请改用 mihomoctl node list [关键词] 或 mihomoctl node use <节点名>。'
      }
    });
  });
});
```

- [ ] **Step 2: Run test to verify RED**

Run: `npm test -- test/ui/pick.test.ts`

Expected: FAIL，提示 `src/ui/pick.js` 不存在。

- [ ] **Step 3: Implement minimal code**

Implement `filterChoices` using case-insensitive includes matching and returning the full filtered result. Implement `pickFromLargeList<T>()` with `@inquirer/prompts` `search`, `pageSize` 10-15, and `source(term)` that filters only and does not apply fixed-count truncation. Implement `selectFromShortList<T>()` with `select` for service menu.

- [ ] **Step 4: Run test to verify GREEN**

Run: `npm test -- test/ui/pick.test.ts`

Expected: PASS。

- [ ] **Step 5: Typecheck and commit**

Run: `npm run typecheck`

Expected: exit 0。

Commit:

```bash
git add src/ui/pick.ts test/ui/pick.test.ts
git commit -m "feat: add interactive list picker"
```

## Task 10: config list 和 config use

**Files:**
- Create: `src/commands/config.ts`
- Modify: `src/cli.ts`
- Test: `test/commands/config-list.test.ts`
- Test: `test/commands/config-use.test.ts`

- [ ] **Step 1: Write the failing tests**

```ts
// test/commands/config-list.test.ts
import { describe, expect, test } from 'vitest';
import { handleConfigList } from '../../src/commands/config.js';

describe('config list', () => {
  test('prints active profile and preserves every profile entry', async () => {
    const lines: string[] = [];
    await handleConfigList({
      options: { dir: '/etc/mihomo/profiles' },
      deps: {
        output: { line: (text: string) => lines.push(text) },
        fs: {
          readDir: async () => ['korea.yaml', 'us.yml'],
          realPath: async (path: string) => path === '/etc/mihomo/config.yaml'
            ? '/etc/mihomo/profiles/korea.yaml'
            : path,
          lstat: async (path: string) => ({ isSymbolicLink: path === '/etc/mihomo/config.yaml', isFile: true })
        }
      }
    });

    expect(lines.join('\n')).toContain('* korea.yaml');
    expect(lines.join('\n')).toContain('  us.yml');
  });
});
```

```ts
// test/commands/config-use.test.ts
import { describe, expect, test } from 'vitest';
import { handleConfigUse } from '../../src/commands/config.js';

describe('config use', () => {
  test('validates target profile before replacing symlink and restarting service', async () => {
    const operations: string[] = [];
    const result = await handleConfigUse({
      fileName: 'korea.yaml',
      options: { dir: '/etc/mihomo/profiles' },
      deps: {
        fs: {
          lstat: async () => ({ isFile: true, isSymbolicLink: false }),
          symlink: async () => operations.push('symlink'),
          rename: async () => operations.push('rename')
        },
        validator: async () => {
          operations.push('validate');
          return { ok: true, value: undefined };
        },
        service: async () => operations.push('restart'),
        status: async () => operations.push('status')
      }
    });

    expect(result.ok).toBe(true);
    expect(operations).toEqual(['validate', 'symlink', 'rename', 'restart', 'status']);
  });
});
```

- [ ] **Step 2: Run tests to verify RED**

Run: `npm test -- test/commands/config-list.test.ts test/commands/config-use.test.ts`

Expected: FAIL，提示 `src/commands/config.js` 不存在。

- [ ] **Step 3: Implement minimal code**

Implement `config list` and `config use`. `config list` checks active config is symlink, marks active profile, and prints “当前启用配置在外部目录” when symlink target is outside selected `--dir`. `config use` validates the target profile, atomically updates symlink, restarts `mihomo.service`, and displays status.

- [ ] **Step 4: Run tests to verify GREEN**

Run: `npm test -- test/commands/config-list.test.ts test/commands/config-use.test.ts`

Expected: PASS。

- [ ] **Step 5: Typecheck, build, commit**

Run: `npm run typecheck`

Expected: exit 0。

Run: `npm run build`

Expected: exit 0。

Commit:

```bash
git add src/commands/config.ts src/cli.ts test/commands/config-list.test.ts test/commands/config-use.test.ts
git commit -m "feat: add config list and use commands"
```

## Task 11: config add

**Files:**
- Modify: `src/commands/config.ts`
- Test: `test/commands/config-add.test.ts`

- [ ] **Step 1: Write the failing tests**

```ts
// test/commands/config-add.test.ts
import { describe, expect, test } from 'vitest';
import { handleConfigAdd } from '../../src/commands/config.js';

describe('config add', () => {
  test('downloads normalizes validates and saves without switching by default', async () => {
    const operations: string[] = [];
    const result = await handleConfigAdd({
      subscriptionUrl: 'https://example.com/sub.yaml',
      options: { name: 'korea.yaml', dir: '/etc/mihomo/profiles', use: false },
      deps: {
        fetch: async () => new Response('proxies: []\nproxy-groups: []\n'),
        fs: {
          writeFile: async (path: string, content: string) => operations.push(`write ${path} ${content.includes('external-controller')}`)
        },
        validator: async () => {
          operations.push('validate');
          return { ok: true, value: undefined };
        },
        useConfig: async () => operations.push('use')
      }
    });

    expect(result.ok).toBe(true);
    expect(operations).toEqual(['validate', 'write /etc/mihomo/profiles/korea.yaml true']);
  });
});
```

- [ ] **Step 2: Run test to verify RED**

Run: `npm test -- test/commands/config-add.test.ts`

Expected: FAIL for missing handler or behavior.

- [ ] **Step 3: Implement minimal code**

Implement download with injected fetch, YAML normalization, temp-dir validation, write to profiles dir only after validation, and optional `--use` path that calls the same internal use handler. Do not persist subscription URL.

- [ ] **Step 4: Run test to verify GREEN**

Run: `npm test -- test/commands/config-add.test.ts`

Expected: PASS。

- [ ] **Step 5: Typecheck, build, commit**

Run: `npm run typecheck`

Expected: exit 0。

Run: `npm run build`

Expected: exit 0。

Commit:

```bash
git add src/commands/config.ts test/commands/config-add.test.ts
git commit -m "feat: add config add command"
```

## Task 12: config delete 和 config rename

**Files:**
- Modify: `src/commands/config.ts`
- Test: `test/commands/config-delete.test.ts`
- Test: `test/commands/config-rename.test.ts`

- [ ] **Step 1: Write the failing tests**

```ts
// test/commands/config-delete.test.ts
import { describe, expect, test } from 'vitest';
import { handleConfigDelete } from '../../src/commands/config.js';

describe('config delete', () => {
  test('refuses to delete current active profile', async () => {
    const result = await handleConfigDelete({
      fileName: 'korea.yaml',
      options: { dir: '/etc/mihomo/profiles', yes: true },
      deps: {
        fs: {
          realPath: async (path: string) => path === '/etc/mihomo/config.yaml'
            ? '/etc/mihomo/profiles/korea.yaml'
            : path,
          rm: async () => {
            throw new Error('rm must not be called');
          }
        }
      }
    });

    expect(result).toEqual({
      ok: false,
      error: {
        code: 'ACTIVE_PROFILE_DELETE_FORBIDDEN',
        message: '不能删除当前启用的 profile：korea.yaml'
      }
    });
  });
});
```

```ts
// test/commands/config-rename.test.ts
import { describe, expect, test } from 'vitest';
import { handleConfigRename } from '../../src/commands/config.js';

describe('config rename', () => {
  test('renames active profile and updates config symlink atomically', async () => {
    const operations: string[] = [];
    const result = await handleConfigRename({
      oldName: 'korea.yaml',
      newName: 'kr.yaml',
      options: { dir: '/etc/mihomo/profiles' },
      deps: {
        fs: {
          realPath: async (path: string) => path === '/etc/mihomo/config.yaml'
            ? '/etc/mihomo/profiles/korea.yaml'
            : path,
          rename: async () => operations.push('rename-profile'),
          symlink: async () => operations.push('symlink'),
          lstat: async () => ({ isFile: true, isSymbolicLink: false })
        },
        replaceSymlink: async () => operations.push('replace-symlink'),
        listConfig: async () => operations.push('list')
      }
    });

    expect(result.ok).toBe(true);
    expect(operations).toEqual(['rename-profile', 'replace-symlink', 'list']);
  });
});
```

- [ ] **Step 2: Run tests to verify RED**

Run: `npm test -- test/commands/config-delete.test.ts test/commands/config-rename.test.ts`

Expected: FAIL for missing handlers or behavior.

- [ ] **Step 3: Implement minimal code**

Implement delete with current-profile protection, interactive confirmation, and `--yes` requirement in non-interactive pure CLI path. Implement rename with extension validation, no overwrite, profile-dir confinement, active symlink update when renaming active profile, and summary output through config list.

- [ ] **Step 4: Run tests to verify GREEN**

Run: `npm test -- test/commands/config-delete.test.ts test/commands/config-rename.test.ts`

Expected: PASS。

- [ ] **Step 5: Typecheck, build, commit**

Run: `npm run typecheck`

Expected: exit 0。

Run: `npm run build`

Expected: exit 0。

Commit:

```bash
git add src/commands/config.ts test/commands/config-delete.test.ts test/commands/config-rename.test.ts
git commit -m "feat: add config delete and rename commands"
```

## Task 13: 交互式 config 菜单和迁移入口

**Files:**
- Modify: `src/commands/config.ts`
- Modify: `src/core/migration.ts`
- Test: `test/commands/config-interactive.test.ts`
- Test: `test/core/migration-flow.test.ts`

- [ ] **Step 1: Write the failing tests**

```ts
// test/commands/config-interactive.test.ts
import { describe, expect, test } from 'vitest';
import { handleConfigInteractive } from '../../src/commands/config.js';

describe('interactive config', () => {
  test('refuses interactive config menu without TTY and suggests pure CLI commands', async () => {
    const result = await handleConfigInteractive({
      deps: {
        tty: { stdin: false, stdout: false }
      }
    });

    expect(result).toEqual({
      ok: false,
      error: {
        code: 'TTY_REQUIRED',
        message: '当前环境没有可用 TTY，无法使用交互式配置管理；请改用 mihomoctl config list/use/add/delete/rename。'
      }
    });
  });
});
```

- [ ] **Step 2: Run tests to verify RED**

Run: `npm test -- test/commands/config-interactive.test.ts test/core/migration-flow.test.ts`

Expected: FAIL for missing interactive handler behavior.

- [ ] **Step 3: Implement minimal code**

Implement interactive config menu using `selectFromShortList` and `pickFromLargeList`. When `/etc/mihomo/config.yaml` is a regular file, show the migration plan, ask explicit confirmation, back up the file, import it as `imported-<timestamp>.yaml`, validate it, replace config symlink, restart service, and show status.

- [ ] **Step 4: Run tests to verify GREEN**

Run: `npm test -- test/commands/config-interactive.test.ts test/core/migration-flow.test.ts`

Expected: PASS。

- [ ] **Step 5: Typecheck, build, commit**

Run: `npm run typecheck`

Expected: exit 0。

Run: `npm run build`

Expected: exit 0。

Commit:

```bash
git add src/commands/config.ts src/core/migration.ts test/commands/config-interactive.test.ts test/core/migration-flow.test.ts
git commit -m "feat: add interactive config migration"
```

## Task 14: README、CHANGELOG 和端到端 CLI 验证

**Files:**
- Modify: `README.md`
- Modify: `CHANGELOG.md`
- Test: `test/cli-e2e.test.ts`

- [ ] **Step 1: Write the failing tests**

```ts
// test/cli-e2e.test.ts
import { describe, expect, test } from 'vitest';
import { createProgram } from '../src/cli.js';

describe('cli command registration', () => {
  test('help includes all documented commands', () => {
    const help = createProgram().helpInformation();

    for (const command of ['status', 'node', 'service', 'config']) {
      expect(help).toContain(command);
    }
  });

  test('config command includes documented subcommands', () => {
    const configCommand = createProgram().commands.find((command) => command.name() === 'config');

    expect(configCommand?.commands.map((command) => command.name()).sort()).toEqual([
      'add',
      'delete',
      'list',
      'rename',
      'use'
    ]);
  });
});
```

- [ ] **Step 2: Run test to verify RED**

Run: `npm test -- test/cli-e2e.test.ts`

Expected: FAIL if command registration is incomplete.

- [ ] **Step 3: Implement minimal documentation updates**

Update `README.md` with installed command behavior, symlink profile model, safe migration warning, examples for every pure CLI command, and development commands. Update `CHANGELOG.md` under `Unreleased` with the implemented features.

- [ ] **Step 4: Run full verification**

Run: `npm test`

Expected: all tests PASS。

Run: `npm run typecheck`

Expected: exit 0。

Run: `npm run build`

Expected: exit 0。

Run: `npm audit --audit-level=high`

Expected: exit 0 or document exact advisory and why it does not affect local CLI runtime.

- [ ] **Step 5: Commit**

```bash
git add README.md CHANGELOG.md test/cli-e2e.test.ts
git commit -m "docs: document mihomoctl usage"
```

## 最终验收

- [ ] `npm test` 通过。
- [ ] `npm run typecheck` 通过。
- [ ] `npm run build` 通过。
- [ ] `npm audit --audit-level=high` 通过或有明确风险说明。
- [ ] `rg -n "\\bany\\b" src test` 没有输出。
- [ ] `find src -type f \( -name "*.test.ts" -o -name "*.spec.ts" \) -print` 没有输出。
- [ ] `node dist/index.js --help` 显示 `mihomoctl`、`status`、`node`、`service`、`config`。
- [ ] `node dist/index.js config --help` 显示 `list`、`add`、`use`、`delete`、`rename`。
- [ ] 非 TTY 交互式命令返回中文错误，并提示对应纯 CLI 命令。
- [ ] 测试没有写入真实 `/etc/mihomo`，没有调用真实 `systemctl`、`ss`、`mihomo` 或外部网络。
