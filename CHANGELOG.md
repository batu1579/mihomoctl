# Changelog

本项目遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 风格。

## [Unreleased]

### Added

- 初始化 TypeScript CLI 项目结构，并提供全局命令 `mihomoctl`。
- 新增 `status` 命令，用于查看本机 `mihomo` 服务、端口、当前 profile、当前节点和网络可达性。
- 新增 `node` 命令组，支持交互式选择节点、列出节点和通过纯 CLI 切换节点。
- 新增 `service` 命令组，支持查看、开启、关闭和重启 `mihomo.service`。
- 新增 `config` 命令组，支持 profile 列表、订阅添加、配置切换、删除、重命名和交互式管理。
- 新增 `/etc/mihomo/config.yaml` symlink profile 模式，不使用单独状态文件保存运行状态。
- 新增普通 active config 到 profile + symlink 模式的交互式迁移流程。
- 新增大列表交互选择控件，支持输入过滤、完整结果集上下移动和自动滚动。
- 新增 mihomo 配置 YAML 规范化与校验流程。
- 新增中文 `README.md`、设计文档和开发约定。
