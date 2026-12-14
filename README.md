# Agent Bridge

从 Codex 等 MCP 客户端向 DeepSeek Harness 桌面会话派发任务。每个项目按功能保留会话，返工可沿用原上下文。

1. 在 DSH 的「插件 → 添加插件」粘贴 `https://github.com/codez-yydd/dsh-plugin-agent-bridge`，安装并启用。
2. 打开「已安装 → dsh-plugin-agent-bridge」，在下方 **Agent Bridge** 面板点击 **接入 Codex**。这会写入用户级 MCP 配置。
3. 可选供应商、模型、思考等级和权限。保存后只影响新会话。新开 Codex 会话，先让它「用 dsh-agent-bridge 查询 DSH 模型目录」。

适配 macOS、DSH 0.3.0-rc.2。插件在本机运行。卸载前请先在面板断开客户端。[使用说明与权限](https://github.com/codez-yydd/dsh-plugin-agent-bridge/blob/main/USAGE.md)
