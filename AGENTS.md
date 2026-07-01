# AGENTS.md

## 语言要求

- 回复和文档默认使用中文。
- `spec`、`plan`、证据文档、`README.md`、`CHANGELOG.md`、`AGENTS.md` 均使用中文。
- 代码注释使用中文。
- 命令、路径、包名、配置键和日志原文保持英文或原始格式，便于检索和复现。

## TypeScript 规则

- TypeScript 禁止使用 `any`。
- `tsconfig.json` 必须保持 `strict: true` 和 `noImplicitAny: true`。
- 新增代码应优先使用明确类型、联合类型、泛型约束和运行时校验结果类型。

## 测试规则

- 后续实现必须使用 TDD：先写失败测试，再写实现，再重构。
- 所有测试文件必须集中放在 `test/` 目录。
- 禁止将 `*.test.ts`、`*.spec.ts` 放入 `src/`。
- 测试夹具放在 `test/fixtures/`。

## mihomo 管理边界

- 修改 mihomo 系统配置前必须先备份。
- `/etc/mihomo/config.yaml` 是活跃配置入口，并且在迁移完成后必须永远是 symlink。
- 默认 profile 目录是 `/etc/mihomo/profiles`。
- `/etc/mihomo/profiles/*.yaml` 和 `/etc/mihomo/profiles/*.yml` 是真实配置文件。
- 工具不使用任何单独状态文件，例如禁止创建 `/etc/mihomo/mihomoctl-state.json`。
- 所有运行状态必须实时检查。
- 工具只通过 `127.0.0.1:9090` 访问 mihomo API，不开放远程控制口。
- 需要兼容无 TTY 场景；交互式命令必须提供纯 CLI 备选。

## 本机验证约定

- Node/npm 命令在这台机器上可以直接执行。
- 每次运行验证命令前必须说明目的。
