# mihomoctl 设计文档

## 当前阶段

当前阶段只创建项目结构和基础文档，不实现功能代码。后续实现必须遵循 TDD：先写失败测试，再写实现，再重构。

## 项目目标

`mihomoctl` 是一个全局 TypeScript CLI 工具，用于管理本机 `mihomo` 代理。项目名和命令名均为 `mihomoctl`。

核心原则：

- 不使用任何单独状态文件。
- 所有运行状态必须实时检查。
- `/etc/mihomo/config.yaml` 是活跃配置入口，迁移完成后必须永远是 symlink。
- `/etc/mihomo/profiles/*.yaml` 和 `/etc/mihomo/profiles/*.yml` 是真实配置文件。
- 工具只通过 `127.0.0.1:9090` 访问 mihomo API，不开放远程控制口。
- 交互式命令必须提供无 TTY 可用的纯 CLI 备选。

## 技术选型

- TypeScript
- commander：命令结构
- @inquirer/prompts：交互
- yaml：解析和修改 YAML
- Node 内置 `fetch`：访问 mihomo API、下载订阅、测试网络

TypeScript 配置必须开启：

- `strict: true`
- `noImplicitAny: true`

项目禁止使用 `any`。

## 命令结构

需要支持的命令：

```bash
mihomoctl status

mihomoctl node
mihomoctl node list [关键词]
mihomoctl node use <节点名>

mihomoctl service
mihomoctl service status
mihomoctl service on
mihomoctl service off
mihomoctl service restart

mihomoctl config
mihomoctl config list [--dir <目录>]
mihomoctl config add <订阅链接> [--name <文件名>] [--dir <目录>] [--use]
mihomoctl config use <文件名> [--dir <目录>]
mihomoctl config delete <文件名> [--dir <目录>] [--yes]
mihomoctl config rename <旧文件名> <新文件名> [--dir <目录>]

mihomoctl -h
mihomoctl --help
```

## 运行状态实时检查

禁止使用持久化状态文件。所有状态实时检查：

- service 状态查 `systemctl`。
- 监听端口查 `ss`。
- 当前节点查 mihomo API：`http://127.0.0.1:9090/proxies`。
- 出口国家实时请求 `https://ipinfo.io/json`。
- OpenAI/Codex 可达性实时请求 `https://api.openai.com/v1/models`，HTTP 401 视为网络可达。
- Google 可达性实时请求 `https://www.google.com`，HTTP 200 或 3xx 视为可达。
- 当前活跃配置通过 `/etc/mihomo/config.yaml` symlink 判断，等价于 `readlink -f /etc/mihomo/config.yaml`。

## 配置文件 symlink 模式

目录结构：

```text
/etc/mihomo/config.yaml -> /etc/mihomo/profiles/korea.yaml

/etc/mihomo/profiles/
  korea.yaml
  us.yaml
  backup.yaml
```

规则：

- `/etc/mihomo/profiles/*.yaml` 和 `/etc/mihomo/profiles/*.yml` 是真实配置文件。
- `/etc/mihomo/config.yaml` 永远是 symlink，指向当前启用的 profile。
- 不再通过复制 profile 覆盖 `/etc/mihomo/config.yaml`。
- 不保存当前 profile 到状态文件；当前配置只从 symlink 解析。

## 首次初始化和迁移

- 如果 `/etc/mihomo/config.yaml` 已经是 symlink，直接使用。
- 如果 `/etc/mihomo/config.yaml` 是普通文件，需要先提示用户初始化或迁移。
- 迁移动作不能静默执行，必须明确说明将做什么并获得确认。
- 迁移前必须备份当前普通文件。

迁移流程：

1. 备份 `/etc/mihomo/config.yaml`。
2. 复制当前普通配置到 `/etc/mihomo/profiles/imported-<timestamp>.yaml`。
3. 校验 imported profile。
4. 原子替换 `/etc/mihomo/config.yaml` 为指向 imported profile 的 symlink。
5. 重启 `mihomo.service`。
6. 显示 `status`。

非 TTY 环境下如果遇到需要迁移的情况，默认拒绝执行破坏性动作，并提示用户进入交互式 `mihomoctl config` 完成迁移。

## config list

- 默认列出 `/etc/mihomo/profiles` 下的 `.yaml` 和 `.yml`。
- 支持 `--dir <目录>` 指定其它 profile 目录。
- 使用 `readlink -f /etc/mihomo/config.yaml` 标记当前启用项。
- 如果 `/etc/mihomo/config.yaml` 不是 symlink，必须提示需要初始化或迁移。
- 如果当前 symlink 指向不在本次 `--dir` 目录内，也要明确显示“当前启用配置在外部目录”。

## config add

`mihomoctl config add <订阅链接> [--name <文件名>] [--dir <目录>] [--use]`

语义：

- 下载新配置到临时文件。
- 补齐必要字段：
  - `mode: rule`
  - `external-controller: 127.0.0.1:9090`
  - `profile.store-selected: true`
- 使用临时目录校验，不影响当前 `/etc/mihomo/config.yaml`。
- 校验方式：创建临时目录，将候选配置写为临时目录中的 `config.yaml`，执行 `mihomo -t -d <临时目录>`。
- 校验通过后保存到 profiles 目录。
- 默认不切换当前配置。
- 如果带 `--use`，保存成功后调用 `config use <文件名>`。
- 不保存订阅链接到任何状态文件。

## config use

`mihomoctl config use <文件名> [--dir <目录>]`

语义：

- 只允许使用 profiles 目录内的 `.yaml` 和 `.yml` 文件。
- 先校验目标配置。
- 校验通过后原子更新 `/etc/mihomo/config.yaml` symlink：
  - 先在 `/etc/mihomo` 下创建临时 symlink。
  - 再用原子 rename 或 `mv -T` 替换 `/etc/mihomo/config.yaml`。
- 重启 `mihomo.service`。
- 自动显示 `status`。
- 不复制 profile 内容到 `/etc/mihomo/config.yaml`。

## config delete

`mihomoctl config delete <文件名> [--dir <目录>] [--yes]`

语义：

- 禁止删除当前 symlink 指向的 profile。
- 交互式删除需要二次确认。
- 纯 CLI 删除必须带 `--yes`，否则拒绝。
- 只允许删除 profiles 目录内的 `.yaml` 和 `.yml` 文件。

## config rename

`mihomoctl config rename <旧文件名> <新文件名> [--dir <目录>]`

语义：

- 旧文件必须位于 profiles 目录内。
- 新文件名必须以 `.yaml` 或 `.yml` 结尾。
- 不允许覆盖已有文件；第一版不提供 `--force`。
- 如果重命名的是当前启用 profile，重命名后必须同步原子更新 `/etc/mihomo/config.yaml` symlink。
- 重命名后建议运行 `config list` 或显示当前配置摘要。

## 交互式与纯 CLI 边界

`mihomoctl node`：

- 交互式搜索并选择节点。
- 支持模糊过滤。
- 选择后立即切换节点。
- 切换后自动显示 `status`。

`mihomoctl node list [关键词]`：

- 纯 CLI 输出节点列表。
- 不带关键词显示全部或分页摘要。
- 带关键词做包含式模糊搜索。

`mihomoctl node use <节点名>`：

- 纯 CLI 切换节点。
- 切换后自动显示 `status`。

`mihomoctl service`：

- 交互式选择查看状态、启用、关闭、重启。

`mihomoctl service on/off/restart/status`：

- 纯 CLI 服务操作。

`mihomoctl config`：

- 交互式配置文件管理，可以浏览、add、use、rename、delete。
- 如果检测到 `/etc/mihomo/config.yaml` 是普通文件，应在这里提示初始化或迁移。

`mihomoctl config list/use/delete/rename/add`：

- 纯 CLI 备选路径。
- 涉及危险操作时必须有明确保护，例如 `delete --yes`。

## 状态显示

`mihomoctl status` 显示：

- `mihomo.service` 是否 enabled。
- `mihomo.service` 是否 active。
- 监听端口：7890、7891、9090。
- 当前配置 symlink 目标。
- 当前配置是否位于 profiles 目录内。
- 当前策略组，默认 `🚀 节点选择`。
- 当前节点。
- 出口国家，使用 `https://ipinfo.io/json`。
- OpenAI/Codex 可达性，测试 `https://api.openai.com/v1/models`，HTTP 401 也视为可达。
- Google 可达性，测试 `https://www.google.com`，HTTP 200 或 3xx 视为可达。

## 虚拟列表和大列表选择

所有需要选择的地方共用一个内部选择组件，例如 `pickFromLargeList<T>()`。

使用场景：

- 节点选择。
- 配置文件选择。
- service 交互菜单。

优先使用 `@inquirer/prompts` 中的 `search` 和 `select`：

- `search` 用于节点、配置这类可能很长的列表。
- `select` 用于 service 这种短列表。
- 使用 `pageSize` 控制一次可见 10-15 行；这只是终端可视窗口，不是分页机制。
- 不允许对候选列表做固定数量上限保护，例如不能只返回前 50 个。
- 列表必须保留当前结果集中的全部条目。
- 上下键可以在当前完整结果集中连续移动；超出可视窗口时列表自动滚动。
- 在列表中直接键入内容进行过滤搜索；搜索前和搜索后都可以继续使用上下键选择。
- `source(term)` 只负责按输入内容过滤，不负责截断候选数量。
- 无 TTY 时，交互式命令必须报清楚原因，并提示对应纯 CLI 命令。

## 测试和实现边界

- 所有测试文件必须集中放在 `test/` 目录。
- 禁止将 `*.test.ts`、`*.spec.ts` 放入 `src/`。
- 测试 fixture 放入 `test/fixtures/`。
- 后续实现必须先写失败测试，再写实现。
- 第一阶段不得实现命令逻辑、系统调用、文件迁移、配置修改、网络请求或 mihomo API 访问。
