# dsh-plugin-agent-bridge

从 Codex、Claude Desktop（Code 模式）等 MCP 客户端向 DeepSeek Harness 桌面会话派发任务。每个项目按功能保留会话，返工可沿用原上下文。

## 安装和接入

1. 打开 DSH「插件 → 添加插件」，在顶部的**插件输入框**粘贴 `https://github.com/codez-yydd/dsh-plugin-agent-bridge`。
2. 点击「安装」。如果默认源一直加载，可在「安装源 → 自定义地址」也填入上面的 GitHub 地址，保留顶部输入框的内容再试。此方法在 DSH 0.3.0-rc.2 验证过。自定义地址通常用于 npm 源，单独填写不能指定插件。
3. 在「已安装」中打开 **dsh-plugin-agent-bridge**，打开右上角开关。向下滚动到设置面板，点击 **接入 Codex** 或 **接入 Claude Desktop**，确认显示「已配置」。
4. 在 Codex 或 Claude Desktop 的 **Code 模式**下新开会话，直接发送下面这句话。

> 使用 dsh-agent-bridge 检测 DSH 桌面连接，查询当前可用模型、思考等级和执行权限，暂时不要创建开发任务。

Claude Desktop 无需另装 CLI。插件写入 ~/.claude.json，与默认 Claude Code CLI 共用这一项。普通聊天模式未验证。

新会话按项目真实目录归入已注册的 DSH 工作区；未注册目录会自动创建同名工作区，已有未分组 Bridge 会话也会补归属。默认使用面板保存的配置。旧会话可在空闲后从「已有会话」中选中并点击「应用已保存设置」。面板权限按 DSH 实际预设列出。Windows 上保存的完全访问默认用于新会话，Codex/Claude 明确指定的权限直接应用到新会话或空闲已有会话，不弹插件确认。macOS 保留本机原生确认：仅当前权限仍为完全访问且本会话已确认时免弹窗，降权后再提权须重新确认。工具不会自动修改正在运行的会话权限。

审查者可在任务运行中用 `dsh_send` 追加指令：`mode:"steer"` 实时引导下一步，`mode:"queue"` 追加后续回合，都不会中止当前任务。仅当用户明确要求立即停止当前工作时用 `mode:"interrupt"`：它会打断当前回合但保留 DSH 已有排队任务，待停止后再发送新消息，超时明确返回。`accepted` 只表示 DSH 已接收，不代表已完成；用返回的 `afterSeq` 调用 `dsh_wait`，并按 `queued`、`steering` 和最终回答核对结果。

**更新**　设置面板打开时会在后台检查官方 GitHub 主分支最新提交的版本，只提示，确认后才更新。更新使用 DSH 插件管理器并锁定官方仓库、包名、正式版本和完整提交 SHA；有运行中、排队或待审批的 Bridge 会话时不会更新。成功后请完全退出并重开 DSH（完全重启；Windows 从托盘退出，macOS 按 ⌘Q），核对设置面板版本应为 **0.2.6**，再新开客户端会话刷新工具说明。更新状态、失败原因和重启提示显示在面板内。[升级步骤](https://github.com/codez-yydd/dsh-plugin-agent-bridge/blob/main/USAGE.md#升级)

适配 macOS 和 Windows。macOS 使用 DSH 0.3.0-rc.2 验证。Windows 已实现命名管道、完全访问预设直接应用、工作区自动修复与配置读写，并有 Node 回归测试；Windows 的桌面端完整交互仍需在交互式桌面实机确认。接入会写入用户级 MCP 配置。卸载前请先在面板断开客户端。[使用说明与权限](https://github.com/codez-yydd/dsh-plugin-agent-bridge/blob/main/USAGE.md)
