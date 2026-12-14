# AgentRelay

用 Codex 给 DeepSeek Harness 桌面会话派发任务，在桌面里查看执行过程、处理审批，再由 Codex 取回结果。一个功能使用一个会话，返工时保留上下文。

**首版 0.1.0 · macOS · MIT**
已实测 DSH Desktop 0.3.0-rc.2 和 Node.js 20。当前执行端只有 DSH。Codex 通过 stdio MCP 接入，Claude 等其他客户端尚未验证。项目独立实现，未依赖其他桥接插件。

## 安装

先安装 DSH Desktop 及其 dsh 命令、Node.js 20+ 和 Codex CLI，在桌面应用中完成模型配置。先审阅代码，插件将在本机 DSH 进程内运行。

```sh
git clone https://github.com/codez-yydd/AgentRelay.git
cd AgentRelay
npm test
./install.sh
node cli.js catalog
```

安装脚本将运行文件复制到 DSH 数据目录下的 local-plugins，安装 desktop 插件，并注册名为 agentrelay 的 Codex MCP 服务。开发目录的修改不会自动影响运行实例。若查看目录时提示 ENOENT，先确认 DSH 已启动并完成插件加载。更新后如仍使用旧版，请等待桌面任务结束再完全退出并重开 DSH。新开 Codex 会话加载工具。

## 直接对 Codex 说

> 用 agentrelay 在当前项目新建功能「导航栏搜索」，用桌面默认模型，工作区写入。先确认设置，再让 DSH 实现。你审查差异，需要返工就在原会话继续。不要调用 dsh headless。

> 继续「导航栏搜索」，先查可选思考等级，切换到 high，修复键盘操作问题。不要创建新会话。

同一真实目录和完全相同的功能名对应同一个会话。要开新批次，可在名称末尾加批次号。只管理由本插件创建的会话。旧的手动会话不会被自动接管。

## 工具调用

| 工具 | 用法 |
| --- | --- |
| dsh_catalog | 查询默认模型、供应商、模型支持的思考等级和权限。可按 provider 筛选 |
| dsh_list | 列出本地功能映射，可用 cwd 限定项目 |
| dsh_open | 提供绝对路径 cwd 和 feature。可指定 provider、model、reasoningEffort、permission。已有会话返回实际配置，mismatch 为 true 时先处理差异 |
| dsh_configure | 指定 sessionId 修改空闲会话配置。设置失败时检查 ready 并重新配置 |
| dsh_send | 提供 sessionId、每个任务唯一的 requestId 和 text。保存回执 afterSeq |
| dsh_wait | 传入 sessionId 和原始 afterSeq，seconds 可设 1 至 40 秒。timeout 时继续等，input-required 时回桌面处理 |

只返回最近一条助手消息的文本，最多末尾 24000 个字符。idle 只代表空闲，仍需核对回答与实际改动。重复的 requestId 不会自动重发。如果 accepted 为 false 或连接中断，先在桌面确认任务是否已收到。确认未收到后再用新 ID 派发。

## 命令行排查

CLI 与 MCP 共用同一个桌面进程。命令接收 JSON，传入 - 可从标准输入读取。下例仅创建或查看会话，不发送模型请求。

```sh
node cli.js catalog
node cli.js open '{"cwd":"/absolute/path/to/project","feature":"Search 01","permission":"read-only"}'
node cli.js list
node cli.js help
```

## 权限和本地数据

- 默认 workspace-write。可选 read-only。实际权限由 DSH 本机预设定义。普通审批在 DSH 桌面完成。
- danger-full-access 允许访问工作区外的文件并关闭常规执行审批。仅在用户明确要求时使用。首次提权须通过 macOS 本机对话框确认，授权会持续到切换权限。完成后请用 dsh_configure 降回 workspace-write。
- 通信使用 Unix 套接字，不开放 TCP 端口。默认目录 ~/.dsh/agentrelay 权限为 0700，features.json 记录项目路径、功能名、会话 ID、授权状态和请求摘要。不要提交该文件。同一系统账号下的其他进程也能访问套接字，仅在可信本机和可信客户端中使用。
- 模型请求、会话内容及工具执行由 DSH 和相关模型供应商处理。DSH 插件使用版本相关的 Host API，升级前请验证兼容性。支持单一桌面 Host。
- 其他客户端、其他执行端、多项目并发调度和自动性能统计均未纳入本版。

## 卸载

```sh
codex mcp remove agentrelay
dsh plugin --profile desktop remove agentrelay-dsh-host
```

卸载不会删除桌面会话、映射文件和已安装快照。请在任务结束后再重启桌面端。
