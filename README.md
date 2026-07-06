# mihomoctl

`mihomoctl` 是一个使用 TypeScript 编写的 CLI 工具，用于管理当前工控机上的本机 `mihomo` 代理。项目名和命令名均为 `mihomoctl`。

工具只面向本机管理场景：通过 `systemctl` 管理 `mihomo.service`，通过 `127.0.0.1:9090` 访问本机 `mihomo` API，通过 `/etc/mihomo/config.yaml` 的 symlink 指向当前启用的 profile，不使用单独状态文件。

## 安装

从源码安装到全局命令：

```bash
npm ci
npm run build
npm install -g .
```

安装后，`package.json` 的 `bin` 会把全局命令 `mihomoctl` 指向 `dist/index.js`。后续在任意目录运行 `mihomoctl` 时，读取和修改的仍是本机系统路径与本机 `mihomo` 服务。

开发时也可以使用本地链接：

```bash
npm ci
npm run build
npm link
```

## 配置模型

`mihomoctl` 使用 profile + symlink 模式管理配置：

- `/etc/mihomo/profiles` 是默认 profile 目录。
- `/etc/mihomo/profiles/*.yaml` 和 `/etc/mihomo/profiles/*.yml` 是真实配置文件。
- `/etc/mihomo/config.yaml` 是活跃配置入口，迁移完成后必须保持为 symlink。
- 当前启用的 profile 通过读取 `/etc/mihomo/config.yaml` 的 symlink 目标实时判断。
- 工具不创建、不读取、不维护 `/etc/mihomo/mihomoctl-state.json` 之类的状态文件。

如果检测到 `/etc/mihomo/config.yaml` 仍是普通文件，交互式 `mihomoctl config` 会提示执行迁移：先备份原文件，再导入到 profile 目录，随后把 `/etc/mihomo/config.yaml` 替换为指向导入 profile 的 symlink，并重启 `mihomo.service`。

## 安全提醒

修改 mihomo 系统配置前必须先确认备份策略。迁移普通 `/etc/mihomo/config.yaml` 时工具会生成带时间戳的 `.bak` 备份；执行 `config use`、`config rename`、`config delete` 前，应确认 profile 文件和当前 symlink 状态符合预期。

切换配置时，工具会先校验目标 profile，再原子替换 `/etc/mihomo/config.yaml` symlink，并尝试重启 `mihomo.service`。不要手工把 `/etc/mihomo/config.yaml` 改回普通文件，否则依赖 active config 的纯 CLI 路径（`config list`、`config use`、`config delete`、`config rename` 以及 `config add --use`）会在非 symlink 状态下拒绝继续修改。

## 命令示例

### status

查看 mihomo 服务、端口、当前 profile、当前节点和网络可达性：

```bash
mihomoctl status
```

### node

交互式选择节点：

```bash
mihomoctl node
```

列出节点，或按关键词过滤：

```bash
mihomoctl node list
mihomoctl node list 香港
```

切换到指定节点：

```bash
mihomoctl node use "节点名"
```

`mihomoctl node` 需要 TTY。无 TTY 场景请使用纯 CLI 备选：`mihomoctl node list [关键词]` 和 `mihomoctl node use <节点名>`。

### service

交互式管理 `mihomo.service`：

```bash
mihomoctl service
```

查看服务状态：

```bash
mihomoctl service status
```

启用并启动服务：

```bash
mihomoctl service on
```

停用并停止服务：

```bash
mihomoctl service off
```

重启服务：

```bash
mihomoctl service restart
```

`mihomoctl service` 需要 TTY。无 TTY 场景请使用纯 CLI 备选：`mihomoctl service status`、`mihomoctl service on`、`mihomoctl service off`、`mihomoctl service restart`。

### config

交互式管理配置：

```bash
mihomoctl config
```

列出 profile，并标记当前启用项：

```bash
mihomoctl config list
```

添加订阅配置但不立即启用：

```bash
mihomoctl config add "https://example.com/subscription.yaml" --name korea.yaml
```

添加订阅配置并立即启用：

```bash
mihomoctl config add "https://example.com/subscription.yaml" --name korea.yaml --use
```

切换到指定 profile：

```bash
mihomoctl config use korea.yaml
```

删除非当前 profile：

```bash
mihomoctl config delete old.yaml --yes
```

重命名 profile：

```bash
mihomoctl config rename korea.yaml seoul.yaml
```

需要临时覆盖 profile 目录时，可对支持的命令使用 `--dir <目录>`：

```bash
mihomoctl config list --dir /etc/mihomo/profiles
```

`mihomoctl config` 需要 TTY。无 TTY 场景请使用纯 CLI 备选：`mihomoctl config list`、`mihomoctl config add <订阅链接> --name <文件名>`、`mihomoctl config use <文件名>`、`mihomoctl config delete <文件名> --yes`、`mihomoctl config rename <旧文件名> <新文件名>`。

## 开发命令

运行测试：

```bash
npm test
```

运行类型检查：

```bash
npm run typecheck
```

构建项目：

```bash
npm run build
```
