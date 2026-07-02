# mihomoctl 实施计划

> **给自动化执行者：** 实施本计划时必须使用 `superpowers:subagent-driven-development`（推荐）或 `superpowers:executing-plans`，逐任务执行并在任务间复核。本文使用复选框（`- [ ]`）记录执行状态。

**目标：** 交付一个可全局安装的 TypeScript CLI `mihomoctl`，用于实时查看和管理本机 `mihomo` 服务、节点和 profile 配置。

**架构：** CLI 层只负责 commander 命令解析和输出编排。业务层通过显式依赖注入访问文件系统、进程、网络、TTY 和交互组件，测试使用内存适配器与 fixture，避免触碰真实 `/etc/mihomo`、`systemctl`、`ss`、`mihomo.service` 和外部网络。运行状态不写入单独状态文件，活跃配置只通过 `/etc/mihomo/config.yaml` symlink 实时解析。

**技术栈：** TypeScript、commander、@inquirer/prompts、yaml、Node 内置 `fetch`、Vitest。

---

## 执行规则

- 每个任务都按 TDD 执行：先写失败测试，再写最小实现，再重构。
- 所有测试文件放在 `test/`，测试夹具放在 `test/fixtures/`。
- 禁止在 `src/` 放置 `*.test.ts` 或 `*.spec.ts`。
- 禁止使用 `any`；需要处理未知输入时使用 `unknown` 并做运行时收窄。
- 测试不得写入真实 `/etc/mihomo`，不得调用真实 `systemctl`、`ss`、`mihomo`、OpenAI、Google 或 ipinfo。
- 每个任务完成时运行任务内测试、`npm run typecheck`；涉及入口或打包时运行 `npm run build`。
- 每个任务独立提交。提交前运行 `git diff --name-only`，确认只包含该任务文件。

## 文件结构

- `src/index.ts`：保留 shebang，调用 `main(process.argv, process.env)`，并设置进程退出码。
- `src/cli.ts`：创建 commander program，注册顶层命令和子命令，并向命令处理器传入依赖。
- `src/types.ts`：共享领域类型，例如路径配置、服务状态、端口状态、profile 摘要、网络可达性、命令结果。
- `src/core/result.ts`：统一 `Ok` / `Err` 结果类型和错误码。
- `src/core/dependencies.ts`：定义文件系统、进程执行、fetch、时钟、TTY、交互选择和输出依赖接口。
- `src/core/paths.ts`：默认路径、profile 目录解析、文件名校验、profile 文件扩展名校验。
- `src/core/profiles.ts`：profile 列表、活跃 symlink 解析、当前 profile 标记、外部目录判断。
- `src/core/config-yaml.ts`：YAML 解析、必要字段补齐、候选配置序列化。
- `src/core/mihomo-validator.ts`：使用临时目录和 `mihomo -t -d <dir>` 校验候选配置。
- `src/core/symlink.ts`：原子 symlink 替换。
- `src/core/migration.ts`：普通 `/etc/mihomo/config.yaml` 迁移流程。
- `src/core/service.ts`：`systemctl` enabled、active、enable、disable、restart 适配。
- `src/core/ports.ts`：解析 `ss` 输出并判断 7890、7891、9090 监听状态。
- `src/core/network.ts`：ipinfo、OpenAI/Codex、Google 可达性检查。
- `src/core/mihomo-api.ts`：访问 `http://127.0.0.1:9090/proxies`，读取当前节点并切换策略组节点。
- `src/core/status.ts`：汇总服务、端口、配置、节点、出口国家和网络可达性。
- `src/commands/status.ts`：实现 `mihomoctl status` 输出。
- `src/commands/service.ts`：实现 `mihomoctl service` 及其子命令。
- `src/commands/node.ts`：实现 `mihomoctl node`、`node list`、`node use`。
- `src/commands/config.ts`：实现 `mihomoctl config`、`list`、`add`、`use`、`delete`、`rename`。
- `src/ui/pick.ts`：实现 `pickFromLargeList<T>()`、短列表选择和无 TTY 错误。
- `src/ui/format.ts`：统一中文输出、状态摘要和错误消息。
- `test/fixtures/profiles/`：profile YAML fixture。
- `test/fixtures/ss/`：`ss` 输出 fixture。
- `test/fixtures/mihomo-api/`：mihomo API JSON fixture。

## 任务 1：结果类型、依赖接口和测试约束

**文件：**

- 新建：`src/core/result.ts`
- 新建：`src/core/dependencies.ts`
- 修改：`src/types.ts`
- 测试：`test/core/result.test.ts`
- 测试：`test/core/dependencies.test.ts`

- [ ] **步骤 1：编写失败测试**

```ts
// test/core/result.test.ts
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
```

```ts
// test/core/dependencies.test.ts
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
```

- [ ] **步骤 2：运行测试确认 RED**

运行：`npm test -- test/core/result.test.ts test/core/dependencies.test.ts`

预期：测试失败，错误指出找不到 `src/core/result.js` 或 `src/core/dependencies.js`。

- [ ] **步骤 3：实现最小代码**

实现 `src/core/result.ts`：

```ts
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
```

实现 `src/core/dependencies.ts`，定义 `FileSystemPort`、`ProcessPort`、`FetchPort`、`ClockPort`、`TtyPort`、`PromptPort`、`OutputPort` 和 `AppDependencies`。所有外部 JSON 输入使用 `unknown`。

更新 `src/types.ts`：

```ts
export type TopLevelCommand = 'status' | 'node' | 'service' | 'config';
export type ProfileFileExtension = '.yaml' | '.yml';
export type ServiceAction = 'status' | 'on' | 'off' | 'restart';
export type NetworkTarget = 'ipinfo' | 'openai' | 'google';
```

- [ ] **步骤 4：运行测试确认 GREEN**

运行：`npm test -- test/core/result.test.ts test/core/dependencies.test.ts`

预期：测试通过。

- [ ] **步骤 5：类型检查并提交**

运行：`npm run typecheck`

预期：退出码为 0。

提交：

```bash
git add src/core/result.ts src/core/dependencies.ts src/types.ts test/core/result.test.ts test/core/dependencies.test.ts
git commit -m "feat: add core result and dependency ports"
```

## 任务 2：CLI 程序骨架和帮助输出

**文件：**

- 修改：`src/index.ts`
- 新建：`src/cli.ts`
- 新建：`src/ui/format.ts`
- 测试：`test/cli.test.ts`

- [ ] **步骤 1：编写失败测试**

```ts
// test/cli.test.ts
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
```

- [ ] **步骤 2：运行测试确认 RED**

运行：`npm test -- test/cli.test.ts`

预期：测试失败，错误指出找不到 `src/cli.js` 或 `createProgram`。

- [ ] **步骤 3：实现最小代码**

`src/cli.ts` 导出：

```ts
export function createProgram(): Command;
export async function main(argv: readonly string[], env: NodeJS.ProcessEnv): Promise<number>;
```

注册 `status`、`node`、`service`、`config` 顶层命令；未实现的处理器只输出“命令尚未实现”并返回非 0。`src/index.ts` 保留 shebang，调用 `main()`。`src/ui/format.ts` 提供 `formatInfo()` 和 `formatError()`。

- [ ] **步骤 4：运行测试确认 GREEN**

运行：`npm test -- test/cli.test.ts`

预期：测试通过。

- [ ] **步骤 5：类型检查、构建并提交**

运行：`npm run typecheck`

预期：退出码为 0。

运行：`npm run build`

预期：退出码为 0，生成 `dist/index.js`。

提交：

```bash
git add src/index.ts src/cli.ts src/ui/format.ts test/cli.test.ts
git commit -m "feat: add mihomoctl cli skeleton"
```

## 任务 3：profile 路径、文件名和 symlink 状态读取

**文件：**

- 新建：`src/core/paths.ts`
- 新建：`src/core/profiles.ts`
- 测试：`test/core/profiles.test.ts`
- 夹具：`test/fixtures/profiles/korea.yaml`
- 夹具：`test/fixtures/profiles/us.yml`

- [ ] **步骤 1：编写失败测试**

```ts
// test/core/profiles.test.ts
import { describe, expect, test } from 'vitest';
import { isProfileFileName } from '../../src/core/paths.js';
import { listProfiles, resolveProfileName } from '../../src/core/profiles.js';

describe('profile 文件', () => {
  test('只接受 profiles 目录内的 yaml 和 yml 文件名', () => {
    expect(isProfileFileName('korea.yaml')).toBe(true);
    expect(isProfileFileName('us.yml')).toBe(true);
    expect(isProfileFileName('../secret.yaml')).toBe(false);
    expect(isProfileFileName('mihomo.json')).toBe(false);
  });

  test('列出全部 yaml 和 yml profile 并标记当前 symlink 目标', async () => {
    const fs = {
      readDir: async () => ['korea.yaml', 'us.yml', 'readme.txt'],
      realPath: async (path: string) => path === '/etc/mihomo/config.yaml'
        ? '/etc/mihomo/profiles/us.yml'
        : path,
      lstat: async (path: string) => ({
        isSymbolicLink: path === '/etc/mihomo/config.yaml',
        isFile: path !== '/etc/mihomo/profiles/readme.txt'
      })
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

  test('把 profile 文件名解析到指定 profiles 目录内', () => {
    expect(resolveProfileName('/etc/mihomo/profiles', 'korea.yaml')).toBe('/etc/mihomo/profiles/korea.yaml');
  });
});
```

- [ ] **步骤 2：运行测试确认 RED**

运行：`npm test -- test/core/profiles.test.ts`

预期：测试失败，错误指出找不到 `src/core/profiles.js` 或 `src/core/paths.js`。

- [ ] **步骤 3：实现最小代码**

实现常量 `DEFAULT_ACTIVE_CONFIG_PATH = '/etc/mihomo/config.yaml'`、`DEFAULT_PROFILES_DIR = '/etc/mihomo/profiles'`，以及 `isProfileFileName()`、`resolveProfileName()`、`listProfiles()`。`listProfiles()` 必须保留全部 `.yaml` 和 `.yml` 条目，不做固定数量截断。

- [ ] **步骤 4：运行测试确认 GREEN**

运行：`npm test -- test/core/profiles.test.ts`

预期：测试通过。

- [ ] **步骤 5：类型检查并提交**

运行：`npm run typecheck`

预期：退出码为 0。

提交：

```bash
git add src/core/paths.ts src/core/profiles.ts test/core/profiles.test.ts test/fixtures/profiles/korea.yaml test/fixtures/profiles/us.yml
git commit -m "feat: add profile path handling"
```

## 任务 4：YAML 补齐和 mihomo 校验适配器

**文件：**

- 新建：`src/core/config-yaml.ts`
- 新建：`src/core/mihomo-validator.ts`
- 测试：`test/core/config-yaml.test.ts`
- 测试：`test/core/mihomo-validator.test.ts`
- 夹具：`test/fixtures/profiles/minimal.yaml`

- [ ] **步骤 1：编写失败测试**

```ts
// test/core/config-yaml.test.ts
import { describe, expect, test } from 'vitest';
import { normalizeMihomoConfigYaml } from '../../src/core/config-yaml.js';

describe('normalizeMihomoConfigYaml', () => {
  test('补齐必要字段且保留已有字段', () => {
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
  test('把候选配置写入临时 config.yaml 并执行 mihomo -t -d', async () => {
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

- [ ] **步骤 2：运行测试确认 RED**

运行：`npm test -- test/core/config-yaml.test.ts test/core/mihomo-validator.test.ts`

预期：测试失败，错误指出目标模块不存在。

- [ ] **步骤 3：实现最小代码**

使用 `yaml` 解析和序列化配置。补齐 `mode: rule`、`external-controller: 127.0.0.1:9090` 和 `profile.store-selected: true`。`validateMihomoConfig()` 写入 `<tempDir>/config.yaml`，执行 `mihomo -t -d <tempDir>`，成功返回 `Result<void>`，失败返回带 stderr 的错误结果，并在成功或失败后清理临时目录。

- [ ] **步骤 4：运行测试确认 GREEN**

运行：`npm test -- test/core/config-yaml.test.ts test/core/mihomo-validator.test.ts`

预期：测试通过。

- [ ] **步骤 5：类型检查并提交**

运行：`npm run typecheck`

预期：退出码为 0。

提交：

```bash
git add src/core/config-yaml.ts src/core/mihomo-validator.ts test/core/config-yaml.test.ts test/core/mihomo-validator.test.ts test/fixtures/profiles/minimal.yaml
git commit -m "feat: normalize and validate mihomo configs"
```

## 任务 5：原子 symlink 替换和普通文件迁移

**文件：**

- 新建：`src/core/symlink.ts`
- 新建：`src/core/migration.ts`
- 测试：`test/core/symlink.test.ts`
- 测试：`test/core/migration.test.ts`

- [ ] **步骤 1：编写失败测试**

```ts
// test/core/symlink.test.ts
import { describe, expect, test } from 'vitest';
import { replaceActiveConfigSymlink } from '../../src/core/symlink.js';

describe('replaceActiveConfigSymlink', () => {
  test('先创建临时 symlink 再 rename 覆盖 config.yaml', async () => {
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
  test('非 TTY 环境拒绝迁移动作', async () => {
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

- [ ] **步骤 2：运行测试确认 RED**

运行：`npm test -- test/core/symlink.test.ts test/core/migration.test.ts`

预期：测试失败，错误指出目标模块不存在。

- [ ] **步骤 3：实现最小代码**

`replaceActiveConfigSymlink()` 使用 `clock.now()` 生成确定性的临时 symlink 名称，并用 `rename` 原子替换 `/etc/mihomo/config.yaml`。`planConfigMigration()` 在非 TTY 时返回 `TTY_REQUIRED`，在交互式路径中生成备份路径、`imported-<timestamp>.yaml` 路径、校验步骤、symlink 替换步骤、service restart 步骤和 status 显示步骤。

- [ ] **步骤 4：运行测试确认 GREEN**

运行：`npm test -- test/core/symlink.test.ts test/core/migration.test.ts`

预期：测试通过。

- [ ] **步骤 5：类型检查并提交**

运行：`npm run typecheck`

预期：退出码为 0。

提交：

```bash
git add src/core/symlink.ts src/core/migration.ts test/core/symlink.test.ts test/core/migration.test.ts
git commit -m "feat: add config symlink migration primitives"
```

## 任务 6：systemctl 服务适配器和 service 命令

**文件：**

- 新建：`src/core/service.ts`
- 新建：`src/commands/service.ts`
- 修改：`src/cli.ts`
- 测试：`test/core/service.test.ts`
- 测试：`test/commands/service.test.ts`

- [ ] **步骤 1：编写失败测试**

```ts
// test/core/service.test.ts
import { describe, expect, test } from 'vitest';
import { getServiceStatus, runServiceAction } from '../../src/core/service.js';

describe('service core', () => {
  test('通过 systemctl 读取 enabled 和 active 状态', async () => {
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

  test('把 on off restart 映射为明确的 systemctl 命令', async () => {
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

- [ ] **步骤 2：运行测试确认 RED**

运行：`npm test -- test/core/service.test.ts test/commands/service.test.ts`

预期：测试失败，错误指出模块或命令处理器不存在。

- [ ] **步骤 3：实现最小代码**

实现 `getServiceStatus()`、`runServiceAction()` 和 `handleServiceCommand()`。`mihomoctl service status/on/off/restart` 走纯 CLI 路径；`mihomoctl service` 无子命令时使用短列表选择。无 TTY 时返回中文错误，并提示 `mihomoctl service status`、`mihomoctl service on`、`mihomoctl service off`、`mihomoctl service restart`。

- [ ] **步骤 4：运行测试确认 GREEN**

运行：`npm test -- test/core/service.test.ts test/commands/service.test.ts`

预期：测试通过。

- [ ] **步骤 5：类型检查、构建并提交**

运行：`npm run typecheck`

预期：退出码为 0。

运行：`npm run build`

预期：退出码为 0。

提交：

```bash
git add src/core/service.ts src/commands/service.ts src/cli.ts test/core/service.test.ts test/commands/service.test.ts
git commit -m "feat: add service command"
```

## 任务 7：端口、网络、mihomo API 只读能力和 status 命令

**文件：**

- 新建：`src/core/ports.ts`
- 新建：`src/core/network.ts`
- 新建：`src/core/mihomo-api.ts`
- 新建：`src/core/status.ts`
- 新建：`src/commands/status.ts`
- 修改：`src/cli.ts`
- 测试：`test/core/ports.test.ts`
- 测试：`test/core/network.test.ts`
- 测试：`test/core/mihomo-api-status.test.ts`
- 测试：`test/core/status.test.ts`
- 测试：`test/commands/status.test.ts`
- 夹具：`test/fixtures/ss/listening.txt`
- 夹具：`test/fixtures/mihomo-api/proxies.json`

- [ ] **步骤 1：编写失败测试**

```ts
// test/core/ports.test.ts
import { describe, expect, test } from 'vitest';
import { parseListeningPorts } from '../../src/core/ports.js';

describe('parseListeningPorts', () => {
  test('从 ss 输出中识别 7890 7891 9090', () => {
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
  test('OpenAI HTTP 401 视为网络可达', async () => {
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
  test('从默认策略组读取当前节点', async () => {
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

- [ ] **步骤 2：运行测试确认 RED**

运行：`npm test -- test/core/ports.test.ts test/core/network.test.ts test/core/mihomo-api-status.test.ts test/core/status.test.ts test/commands/status.test.ts`

预期：测试失败，错误指出目标模块不存在。

- [ ] **步骤 3：实现最小代码**

实现 `ss -ltn` 适配器、端口解析、ipinfo/OpenAI/Google 可达性规则、`getCurrentProxySelection()` 和 `buildStatusReport()`。`status` 输出包含 service enabled/active、端口 7890/7891/9090、当前 symlink 目标、当前配置是否位于 profiles 目录、默认策略组、当前节点、出口国家、OpenAI/Codex 可达性和 Google 可达性。

- [ ] **步骤 4：运行测试确认 GREEN**

运行：`npm test -- test/core/ports.test.ts test/core/network.test.ts test/core/mihomo-api-status.test.ts test/core/status.test.ts test/commands/status.test.ts`

预期：测试通过。

- [ ] **步骤 5：类型检查、构建并提交**

运行：`npm run typecheck`

预期：退出码为 0。

运行：`npm run build`

预期：退出码为 0。

提交：

```bash
git add src/core/ports.ts src/core/network.ts src/core/mihomo-api.ts src/core/status.ts src/commands/status.ts src/cli.ts test/core/ports.test.ts test/core/network.test.ts test/core/mihomo-api-status.test.ts test/core/status.test.ts test/commands/status.test.ts test/fixtures/ss/listening.txt test/fixtures/mihomo-api/proxies.json
git commit -m "feat: add status command"
```

## 任务 8：mihomo API 节点切换和 node 命令

**文件：**

- 修改：`src/core/mihomo-api.ts`
- 新建：`src/commands/node.ts`
- 修改：`src/cli.ts`
- 测试：`test/core/mihomo-api.test.ts`
- 测试：`test/commands/node.test.ts`

- [ ] **步骤 1：编写失败测试**

```ts
// test/core/mihomo-api.test.ts
import { describe, expect, test } from 'vitest';
import { listSelectableNodes, switchNode } from '../../src/core/mihomo-api.js';

describe('mihomo api', () => {
  test('从默认策略组提取可选节点', async () => {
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

  test('通过 PUT /proxies/<group> 切换节点', async () => {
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

- [ ] **步骤 2：运行测试确认 RED**

运行：`npm test -- test/core/mihomo-api.test.ts test/commands/node.test.ts`

预期：测试失败，错误指出 `switchNode` 或 node 命令处理器不存在。

- [ ] **步骤 3：实现最小代码**

扩展 `src/core/mihomo-api.ts`，提供节点列表和节点切换能力。默认策略组是 `🚀 节点选择`，对 mihomo API 返回的 `unknown` JSON 做运行时收窄。实现 `node list [关键词]` 的包含式过滤、`node use <节点名>` 的切换和 status 显示回调，以及交互式 `node` 的 `pickFromLargeList()` 路径。

- [ ] **步骤 4：运行测试确认 GREEN**

运行：`npm test -- test/core/mihomo-api.test.ts test/commands/node.test.ts`

预期：测试通过。

- [ ] **步骤 5：类型检查、构建并提交**

运行：`npm run typecheck`

预期：退出码为 0。

运行：`npm run build`

预期：退出码为 0。

提交：

```bash
git add src/core/mihomo-api.ts src/commands/node.ts src/cli.ts test/core/mihomo-api.test.ts test/commands/node.test.ts
git commit -m "feat: add node commands"
```

## 任务 9：大列表选择组件和无 TTY 保护

**文件：**

- 新建：`src/ui/pick.ts`
- 测试：`test/ui/pick.test.ts`

- [ ] **步骤 1：编写失败测试**

```ts
// test/ui/pick.test.ts
import { describe, expect, test } from 'vitest';
import { filterChoices, requireTtyForInteractive } from '../../src/ui/pick.js';

describe('pickFromLargeList helpers', () => {
  test('过滤结果保留全部匹配项，不做固定数量截断', () => {
    const choices = Array.from({ length: 80 }, (_, index) => ({
      name: `香港节点 ${index}`,
      value: index
    }));

    const result = filterChoices(choices, '香港');

    expect(result).toHaveLength(80);
  });

  test('无 TTY 时返回纯 CLI 替代命令', () => {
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

- [ ] **步骤 2：运行测试确认 RED**

运行：`npm test -- test/ui/pick.test.ts`

预期：测试失败，错误指出 `src/ui/pick.js` 不存在。

- [ ] **步骤 3：实现最小代码**

实现 `filterChoices()`，使用大小写不敏感的包含式匹配并返回完整过滤结果。实现 `pickFromLargeList<T>()`，使用 `@inquirer/prompts` 的 `search`，`pageSize` 控制一次可见 10-15 行；`source(term)` 只按输入过滤，不做固定数量截断。实现 `selectFromShortList<T>()`，使用 `select` 支持 service 等短菜单。

- [ ] **步骤 4：运行测试确认 GREEN**

运行：`npm test -- test/ui/pick.test.ts`

预期：测试通过。

- [ ] **步骤 5：类型检查并提交**

运行：`npm run typecheck`

预期：退出码为 0。

提交：

```bash
git add src/ui/pick.ts test/ui/pick.test.ts
git commit -m "feat: add interactive list picker"
```

## 任务 10：config list 和 config use

**文件：**

- 新建：`src/commands/config.ts`
- 修改：`src/cli.ts`
- 测试：`test/commands/config-list.test.ts`
- 测试：`test/commands/config-use.test.ts`

- [ ] **步骤 1：编写失败测试**

```ts
// test/commands/config-list.test.ts
import { describe, expect, test } from 'vitest';
import { handleConfigList } from '../../src/commands/config.js';

describe('config list', () => {
  test('输出全部 profile 并标记当前启用项', async () => {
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
  test('先校验目标 profile，再替换 symlink、重启服务并显示 status', async () => {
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

- [ ] **步骤 2：运行测试确认 RED**

运行：`npm test -- test/commands/config-list.test.ts test/commands/config-use.test.ts`

预期：测试失败，错误指出 `src/commands/config.js` 不存在。

- [ ] **步骤 3：实现最小代码**

实现 `config list` 和 `config use`。`config list` 检查活跃配置是否为 symlink，标记当前 profile，并在 symlink 目标不在本次 `--dir` 目录内时输出“当前启用配置在外部目录”。`config use` 校验目标 profile，通过后原子更新 `/etc/mihomo/config.yaml` symlink，重启 `mihomo.service` 并自动显示 status。

- [ ] **步骤 4：运行测试确认 GREEN**

运行：`npm test -- test/commands/config-list.test.ts test/commands/config-use.test.ts`

预期：测试通过。

- [ ] **步骤 5：类型检查、构建并提交**

运行：`npm run typecheck`

预期：退出码为 0。

运行：`npm run build`

预期：退出码为 0。

提交：

```bash
git add src/commands/config.ts src/cli.ts test/commands/config-list.test.ts test/commands/config-use.test.ts
git commit -m "feat: add config list and use commands"
```

## 任务 11：config add

**文件：**

- 修改：`src/commands/config.ts`
- 测试：`test/commands/config-add.test.ts`

- [ ] **步骤 1：编写失败测试**

```ts
// test/commands/config-add.test.ts
import { describe, expect, test } from 'vitest';
import { handleConfigAdd } from '../../src/commands/config.js';

describe('config add', () => {
  test('下载、补齐、校验并保存配置，默认不切换', async () => {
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

- [ ] **步骤 2：运行测试确认 RED**

运行：`npm test -- test/commands/config-add.test.ts`

预期：测试失败，错误指出处理器不存在或行为不符合预期。

- [ ] **步骤 3：实现最小代码**

使用注入的 `fetch` 下载订阅内容，补齐 YAML 必要字段，使用临时目录校验，通过后写入 profiles 目录。默认不切换当前配置；带 `--use` 时调用同一个内部 `config use` 流程。不保存订阅链接到任何状态文件。

- [ ] **步骤 4：运行测试确认 GREEN**

运行：`npm test -- test/commands/config-add.test.ts`

预期：测试通过。

- [ ] **步骤 5：类型检查、构建并提交**

运行：`npm run typecheck`

预期：退出码为 0。

运行：`npm run build`

预期：退出码为 0。

提交：

```bash
git add src/commands/config.ts test/commands/config-add.test.ts
git commit -m "feat: add config add command"
```

## 任务 12：config delete 和 config rename

**文件：**

- 修改：`src/commands/config.ts`
- 测试：`test/commands/config-delete.test.ts`
- 测试：`test/commands/config-rename.test.ts`

- [ ] **步骤 1：编写失败测试**

```ts
// test/commands/config-delete.test.ts
import { describe, expect, test } from 'vitest';
import { handleConfigDelete } from '../../src/commands/config.js';

describe('config delete', () => {
  test('禁止删除当前启用 profile', async () => {
    const result = await handleConfigDelete({
      fileName: 'korea.yaml',
      options: { dir: '/etc/mihomo/profiles', yes: true },
      deps: {
        fs: {
          realPath: async (path: string) => path === '/etc/mihomo/config.yaml'
            ? '/etc/mihomo/profiles/korea.yaml'
            : path,
          rm: async () => {
            throw new Error('不应调用 rm');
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
  test('重命名当前 profile 后同步更新 config symlink', async () => {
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

- [ ] **步骤 2：运行测试确认 RED**

运行：`npm test -- test/commands/config-delete.test.ts test/commands/config-rename.test.ts`

预期：测试失败，错误指出处理器不存在或行为不符合预期。

- [ ] **步骤 3：实现最小代码**

`config delete` 禁止删除当前 symlink 指向的 profile；交互式删除需要二次确认；纯 CLI 删除必须带 `--yes`。`config rename` 校验旧文件位于 profiles 目录内，新文件名必须以 `.yaml` 或 `.yml` 结尾，不允许覆盖已有文件；如果重命名当前启用 profile，重命名后同步原子更新 symlink，并显示 config 摘要。

- [ ] **步骤 4：运行测试确认 GREEN**

运行：`npm test -- test/commands/config-delete.test.ts test/commands/config-rename.test.ts`

预期：测试通过。

- [ ] **步骤 5：类型检查、构建并提交**

运行：`npm run typecheck`

预期：退出码为 0。

运行：`npm run build`

预期：退出码为 0。

提交：

```bash
git add src/commands/config.ts test/commands/config-delete.test.ts test/commands/config-rename.test.ts
git commit -m "feat: add config delete and rename commands"
```

## 任务 13：交互式 config 菜单和迁移入口

**文件：**

- 修改：`src/commands/config.ts`
- 修改：`src/core/migration.ts`
- 测试：`test/commands/config-interactive.test.ts`
- 测试：`test/core/migration-flow.test.ts`

- [ ] **步骤 1：编写失败测试**

```ts
// test/commands/config-interactive.test.ts
import { describe, expect, test } from 'vitest';
import { handleConfigInteractive } from '../../src/commands/config.js';

describe('interactive config', () => {
  test('无 TTY 时拒绝交互式配置管理并提示纯 CLI 命令', async () => {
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

- [ ] **步骤 2：运行测试确认 RED**

运行：`npm test -- test/commands/config-interactive.test.ts test/core/migration-flow.test.ts`

预期：测试失败，错误指出交互式处理器或迁移流程不存在。

- [ ] **步骤 3：实现最小代码**

交互式 `mihomoctl config` 使用 `selectFromShortList()` 和 `pickFromLargeList()`。如果检测到 `/etc/mihomo/config.yaml` 是普通文件，显示迁移计划并要求明确确认；确认后备份普通文件，导入为 `imported-<timestamp>.yaml`，校验 imported profile，原子替换 `/etc/mihomo/config.yaml` symlink，重启 `mihomo.service`，最后显示 status。非 TTY 环境拒绝执行迁移。

- [ ] **步骤 4：运行测试确认 GREEN**

运行：`npm test -- test/commands/config-interactive.test.ts test/core/migration-flow.test.ts`

预期：测试通过。

- [ ] **步骤 5：类型检查、构建并提交**

运行：`npm run typecheck`

预期：退出码为 0。

运行：`npm run build`

预期：退出码为 0。

提交：

```bash
git add src/commands/config.ts src/core/migration.ts test/commands/config-interactive.test.ts test/core/migration-flow.test.ts
git commit -m "feat: add interactive config migration"
```

## 任务 14：README、CHANGELOG 和端到端 CLI 验证

**文件：**

- 修改：`README.md`
- 修改：`CHANGELOG.md`
- 测试：`test/cli-e2e.test.ts`

- [ ] **步骤 1：编写失败测试**

```ts
// test/cli-e2e.test.ts
import { describe, expect, test } from 'vitest';
import { createProgram } from '../src/cli.js';

describe('CLI 命令注册', () => {
  test('帮助信息包含所有顶层命令', () => {
    const help = createProgram().helpInformation();

    for (const command of ['status', 'node', 'service', 'config']) {
      expect(help).toContain(command);
    }
  });

  test('config 命令包含所有已设计子命令', () => {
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

- [ ] **步骤 2：运行测试确认 RED**

运行：`npm test -- test/cli-e2e.test.ts`

预期：如果命令注册不完整，测试失败。

- [ ] **步骤 3：更新中文文档**

更新 `README.md`，补充安装后的命令行为、symlink profile 模式、安全迁移警告、每个纯 CLI 命令示例和开发命令。更新 `CHANGELOG.md` 的 `Unreleased`，记录已实现能力。

- [ ] **步骤 4：运行完整验证**

运行：`npm test`

预期：全部测试通过。

运行：`npm run typecheck`

预期：退出码为 0。

运行：`npm run build`

预期：退出码为 0。

运行：`npm audit --audit-level=high`

预期：退出码为 0；如果失败，记录具体 advisory，并说明它是否影响本地 CLI 运行时。

- [ ] **步骤 5：提交**

```bash
git add README.md CHANGELOG.md test/cli-e2e.test.ts
git commit -m "docs: document mihomoctl usage"
```

## 最终验收

- [ ] `npm test` 通过。
- [ ] `npm run typecheck` 通过。
- [ ] `npm run build` 通过。
- [ ] `npm audit --audit-level=high` 通过，或有明确风险说明。
- [ ] `rg -n "\\bany\\b" src test` 没有输出。
- [ ] `find src -type f \( -name "*.test.ts" -o -name "*.spec.ts" \) -print` 没有输出。
- [ ] `node dist/index.js --help` 显示 `mihomoctl`、`status`、`node`、`service`、`config`。
- [ ] `node dist/index.js config --help` 显示 `list`、`add`、`use`、`delete`、`rename`。
- [ ] 非 TTY 交互式命令返回中文错误，并提示对应纯 CLI 命令。
- [ ] 测试没有写入真实 `/etc/mihomo`，没有调用真实 `systemctl`、`ss`、`mihomo` 或外部网络。

## 实施方式

计划确认后有两种实施方式：

1. `superpowers:subagent-driven-development`：推荐。每个任务使用一个 fresh subagent 执行，我在任务间复核差异和验证输出。
2. `superpowers:executing-plans`：在当前会话按任务顺序执行，适合需要持续人工观察的实现过程。
