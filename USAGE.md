# dsh-plugin-agent-bridge 使用说明

## 验证连接

点击「接入 Codex」或「接入 Claude Desktop」后，在对应客户端新开会话（Claude 桌面版请选择 Code 模式），直接发送以下内容。

> 使用 dsh-agent-bridge 检测 DSH 桌面连接，查询当前可用模型、思考等级和执行权限，暂时不要创建开发任务。

确认模型和权限后，再按下面的示例创建开发任务。

## 接入 Claude Desktop

在 macOS 上，插件检测 /Applications 或 ~/Applications 中的 Claude.app。Windows 上会检测 Claude Desktop 的应用执行别名及常见安装路径。检测到桌面版时使用「接入 Claude Desktop」，无需安装 CLI。桌面版 Code 模式与默认 Claude Code CLI 共用 ~/.claude.json 中的 mcpServers.dsh-agent-bridge，因此仅显示一个入口。断开时只移除匹配本插件当前启动配置的条目。已有同名配置不匹配时请先核对，不会自动覆盖。不会修改普通聊天的 claude_desktop_config.json。

只装 CLI 时仍通过 claude mcp 命令接入。自定义配置目录请手动核对。

## 开发任务示例

> 用 dsh-agent-bridge 在当前项目新建功能「导航栏搜索」，继承插件面板设置，只传 cwd 和 feature。先确认设置，再让 DSH 实现。你审查差异，需要返工就在原会话继续。不要调用 dsh headless。

> 继续「导航栏搜索」，先查可选思考等级，切换到 high，修复键盘操作问题。不要创建新会话。

同一真实目录和完全相同的功能名对应同一个会话。要开新批次，可在名称末尾加批次号。只管理由本插件创建的会话。旧的手动会话不会被自动接管。

## 任务运行中追加指令

审查者在 DSH 工作中可以继续给同一个会话追加输入。`steer` 和 `queue` 不需要等当前回合结束，也不会中止当前任务；`interrupt` 仅在用户明确要求停止当前工作时使用：

- `dsh_send` 传 `mode:"steer"`：实时引导。会话必须正在运行，DSH 会在下一个步骤边界采用该指令；不能用于空闲会话，不会取消正在执行的步骤。
- `dsh_send` 传 `mode:"queue"`：队列追加。把指令作为后续回合加入队列；运行中或空闲时都可使用，当前回合继续执行。
- `dsh_send` 传 `mode:"interrupt"`：仅在用户明确要求立即停止当前工作时使用。运行中会通过 DSH 取消当前回合，但保留已有排队任务；等待会话不再运行且没有待审批/提问后，把新消息追加到保留队列之后。已经空闲时直接发送，不调用取消；等待停止超时或期间出现审批/提问时返回 `accepted:false`，且不发送新消息。
- 不传 `mode`：保持 0.2.4 及更早客户端的旧行为，仅在会话空闲时以队列方式发送。旧客户端无需改动；新客户端刷新工具说明后可使用实时引导。

三种显式模式在 DSH 等待审批或提问（`pendingInput` 非空）时都会拒绝，请先在 DSH 桌面处理。`queue` 和 `steer` 不会调用取消；只有 `interrupt` 使用 DSH 的保留队列取消。`dsh_configure` 仍只允许在空闲时修改设置。

`accepted:true` 只表示 DSH 已接收（`steer` 进入下一步骤，`queue` 进入后续回合，`interrupt` 在停止后把新消息加入队列），不表示模型已阅读、已经采用或任务完成。回执中的 `mode` 区分语义，`afterSeq` 是发送前的游标，请原样传给 `dsh_wait`。相同 `requestId`、文本和模式的重试只返回原回执，不会再发一次；同一 `requestId` 改文本或模式会被拒绝。超时或连接中断时不要换新 `requestId` 重发，先按原 `afterSeq` 等待或到 DSH 桌面核对。

`interrupt` 的 `requestId` 在调用取消前已保存，回执带 `cancelled`、必要时带 `timedOut` 和 `reason`。一旦返回过取消超时或 `input-required`，相同 `requestId` 重试也只返回原回执，绝不会二次取消或补发；请先处理原因或用新 `requestId` 重新发起。保留的排队任务不会被清空，新消息按队列顺序排在它们之后。

## 工作区与默认设置

- 插件按真实目录精确匹配 DSH 工作区；目录未登记时会自动创建同名工作区，再创建会话。启动和复用时也会修复旧版未分组 Bridge 会话的归属，跳过已归档、已分组和目录已不存在的会话，不移动其他分组中的会话。
- 已经登记的工作区会直接复用，并发修复同一目录时不会重复创建。
- dsh_catalog 的 default 返回插件生效的默认值，desktopDefault 单独列出 DSH 桌面默认模型。除非用户明确指定覆盖项，dsh_open 只传 cwd、feature。请求中的显式设置优先。
- 原会话不会因保存默认值而切换模型或提权。在空闲时打开面板的「已有会话」，选中目标并点击「应用已保存设置」，或调用 dsh_configure 并传 sessionId 和 useDefaults=true。Windows 上完全访问会直接应用到空闲目标；macOS 仅当前权限仍为完全访问且本会话已确认时免弹窗，降权后再提权须重新确认。不要因拒绝或超时而另建会话或静默降级。

## 工具调用

| 工具 | 用法 |
| --- | --- |
| dsh_catalog | 查询默认模型、供应商、模型支持的思考等级和权限。可按 provider 筛选 |
| dsh_list | 列出本地功能映射，可用 cwd 限定项目 |
| dsh_open | 提供绝对路径 cwd 和 feature；目录未注册时会自动创建同名 DSH 工作区。可指定 provider、model、reasoningEffort、permission，Windows 上显式权限直接应用，macOS 的完全访问需本机确认。已有会话返回实际配置，mismatch 为 true 时先处理差异 |
| dsh_configure | 指定 sessionId 修改空闲会话配置，不改运行中的会话。Windows 上三种权限直接切换，macOS 提权完全访问需本机确认。设置失败时检查 ready 并重新配置 |
| dsh_send | 提供 sessionId、每条指令唯一的 requestId 和 text；可选 mode 为 queue（追加后续回合）、steer（实时引导下一步）或 interrupt（打断当前回合后在新消息；保留已有排队，超时明确返回）。不传 mode 仍仅允许空闲会话。保存回执 afterSeq |
| dsh_wait | 传入 sessionId 和原始 afterSeq，seconds 可设 1 至 40 秒。timeout 时继续等，input-required 时回桌面处理；queued、steering 未归零或 pending 非零都不能视为完成 |

只返回最近一条助手消息的文本，最多末尾 24000 个字符。`idle` 只代表 agent 已空闲，不等于追加的指令已被消费，也不等于任务完成：还要核对 `queued`、`steering`、`pending` 为 0，并检查回答与实际改动。`accepted` 只表示已接收；重复的 `requestId` 不会自动重发。如果 accepted 为 false 或连接中断，先在桌面确认任务是否已收到，确认未收到后再用新 ID 派发。

## 命令行排查

CLI 与 MCP 共用同一个桌面进程。命令接收 JSON，传入 - 可从标准输入读取。下例仅创建或查看会话，不发送模型请求。

```sh
node cli.js catalog
node cli.js open '{"cwd":"/absolute/path/to/project","feature":"Search 01","permission":"read-only"}'
node cli.js list
node cli.js help
```

## 权限和本地数据

- 默认 workspace-write。可选 read-only、workspace-write、danger-full-access，实际权限由 DSH 本机预设定义。普通审批在 DSH 桌面完成。
- danger-full-access 允许访问工作区外的文件并关闭常规执行审批。仅在用户明确要求时使用。Windows 不提供插件原生权限确认：保存为默认后新会话直接使用，Codex/Claude 在 dsh_open 或 dsh_configure 中明确指定时直接应用到新会话或空闲已有会话。macOS 保留本机原生确认窗口（系统对话框），仅在当前权限仍为完全访问且本会话已确认时免弹窗，降权会撤销确认，再次提权须重新确认；确认期间会话开始工作则安全失败且不记录确认。所有平台都不会自动修改运行中的会话权限，完成后请用 dsh_configure 降回 workspace-write。面板和工具只使用 DSH 实际暴露的预设。
- Windows 使用命名管道，macOS 使用 Unix 套接字，均不开放 TCP 端口。默认目录 ~/.dsh/dsh-agent-bridge 在 Windows 上继承文件系统权限，在 macOS 上权限为 0700。features.json 记录项目路径、功能名、会话 ID、授权状态和请求摘要。不要提交该文件。同一系统账号下的其他进程也能访问本地桥接服务，仅在可信本机和可信客户端中使用。
- 模型请求、会话内容及工具执行由 DSH 和相关模型供应商处理。DSH 插件使用版本相关的 Host API，升级前请验证兼容性。支持单一桌面 Host。
- 其他客户端、其他执行端、多项目并发调度和自动性能统计均未纳入本版。

## 接入和排查

Windows 上如果旧版面板提示 `connect ENOENT` 且路径以 `.sock` 结尾，请更新至 0.2.5 或更高版本，完全退出并重开 DSH。无需手动创建该文件。插件优先检测 PATH 中的 codex.exe，也会查找 Microsoft Store 版 Codex 内置的 CLI。

- 安装只需 DSH 桌面端。也可把检出的仓库绝对路径粘贴进「添加插件」。无需运行安装脚本。若提示重新加载，等当前任务完成后再操作。
- 「检测连接」会查询当前 DSH 的模型目录，检测本地通信以及 Codex、Claude Code 的用户级 MCP 配置。已配置表示命令与当前插件路径一致。未检测到 CLI 时可复制 JSON 手动配置。已在 Claude Desktop 的 Code 模式验证目录查询，独立 CLI 尚未实测。
- 如果已存在同名但路径不同的配置，面板不会覆盖它。请先核对来源。更换安装路径或卸载前请先断开已配置的客户端，避免保留旧版本路径。DSH 必须保持运行才能派发任务。
- 默认跟随 DSH 模型。手动选择供应商后显示该供应商的模型和可用思考等级。权限选项按 DSH 实际预设显示；Windows 完全访问直接应用于目标空闲会话，macOS 提权需本机确认，降权后再提权须重新确认。使用模型可能产生费用。
- GitHub 版本和本地路径版本请只安装一种。命令行辅助工具需 Node.js 20+。开发测试可运行 npm test。

## 升级

打开设置面板会自动在后台检查官方 GitHub 主分支最新提交中 `package.json` 的版本，短时缓存并可点「重新检查更新」。只有明确点击「确认更新到 v…」才会更新；面板显示当前/最新版本、检查失败、更新失败以及成功后的完全重启提示。检查超时或离线不会阻塞接入、设置和桥接。

更新只接受服务端验证的官方仓库 `codez-yydd/dsh-plugin-agent-bridge`、包名 `dsh-plugin-agent-bridge`、比已安装版本更高的正式版本和完整 40 位提交 SHA，前端传入的其他 spec、地址或旧目标不会被采用。未锁定的官方 GitHub 源由插件管理器原地覆盖安装到固定提交，已锁定官方源走同源更新；不会卸载插件或改动其他来源。有运行中、排队或等待审批的 Bridge 会话时禁止更新。插件管理器不可用时桥接和设置不受影响。

等任务结束，先在客户端记下正在使用的会话 ID。更新成功后请完全退出并重开 DSH（完全重启；Windows 请确认托盘进程已退出，macOS 按 ⌘Q），设置面板版本应为 **0.2.6**。若无法使用面板更新，可从终端执行以下命令更新到主分支当前提交，无需删除会话：

```sh
dsh plugin --profile desktop add "github:codez-yydd/dsh-plugin-agent-bridge#$(git ls-remote https://github.com/codez-yydd/dsh-plugin-agent-bridge.git HEAD | cut -f1)"
```

重开 DSH 后核对插件详情和设置面板上的版本一致，点击「检测连接」。若路径未变，已有 MCP 注册可以继续使用。新开 Codex 或 Claude Code 会话刷新工具说明，原 DSH 会话不需要重建。

仅使用图形界面时，也可先断开客户端，卸载后从原仓库重装并启用，重启 DSH 再接入。请保留 ~/.dsh/dsh-agent-bridge 数据目录。

## 卸载

在插件面板依次断开已配置的客户端，再在 DSH 详情页点击「卸载」。若已经卸载插件，可用以下命令清理对应客户端。只有曾经接入过的客户端需要清理。

```sh
codex mcp remove dsh-agent-bridge
claude mcp remove --scope user dsh-agent-bridge
```

没有 CLI 且已卸载插件时，可先重新安装同版本并断开，或在备份 ~/.claude.json 后只删除 mcpServers 下的 dsh-agent-bridge 项。

卸载不删除 DSH 原有会话和本地功能映射。
