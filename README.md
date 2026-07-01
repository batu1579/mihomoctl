# mihomoctl

`mihomoctl` 是一个使用 TypeScript 编写的全局 CLI 工具，目标是在当前工控机上管理本机 `mihomo` 代理。命令名与项目名均为 `mihomoctl`。

当前仓库处于第一阶段：只创建项目结构和基础文档，不实现功能代码。后续所有功能实现必须遵循 TDD：先写失败测试，再写实现，再重构。

## 项目目标

- 通过 `mihomoctl status` 实时查看本机 `mihomo` 服务、端口、当前配置、当前节点和网络可达性。
- 通过 `mihomoctl node` 管理节点选择，并提供交互式和纯 CLI 两种路径。
- 通过 `mihomoctl service` 管理 `mihomo.service`。
- 通过 `mihomoctl config` 管理 `/etc/mihomo/profiles` 下的真实配置文件。
- 使用 `/etc/mihomo/config.yaml` symlink 表示当前活跃配置，不使用任何单独状态文件。

## 目标命令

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

## 预期用法

查看状态：

```bash
mihomoctl status
```

列出节点：

```bash
mihomoctl node list
mihomoctl node list 香港
```

切换节点：

```bash
mihomoctl node use "节点名"
```

列出配置：

```bash
mihomoctl config list
```

添加订阅配置但不启用：

```bash
mihomoctl config add "https://example.com/subscription.yaml" --name korea.yaml
```

添加订阅配置并启用：

```bash
mihomoctl config add "https://example.com/subscription.yaml" --name korea.yaml --use
```

切换配置：

```bash
mihomoctl config use korea.yaml
```

删除非当前配置：

```bash
mihomoctl config delete old.yaml --yes
```

## 安装方式

安装方式待后续实现阶段确认。预期会支持从仓库构建后全局链接：

```bash
npm install
npm run build
npm link
```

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

## 配置管理原则

- `/etc/mihomo/profiles/*.yaml` 和 `/etc/mihomo/profiles/*.yml` 是真实配置文件。
- `/etc/mihomo/config.yaml` 必须是指向当前 profile 的 symlink。
- 工具不保存当前 profile 到状态文件。
- 所有运行状态都从 `systemctl`、`ss`、mihomo API、网络请求和 symlink 实时读取。
- 修改 `/etc/mihomo/config.yaml` 前必须先备份。
