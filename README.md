# dsh-plugin-agent-bridge

从 Codex、Claude Desktop（Code 模式）等 MCP 客户端向 DeepSeek Harness 桌面会话派发任务。每个项目按功能保留会话，返工可沿用原上下文。

## 安装和接入

1. 打开 DSH「插件 → 添加插件」，在顶部的**插件输入框**粘贴 `https://github.com/codez-yydd/dsh-plugin-agent-bridge`。
2. 点击「安装」。如果默认源一直加载，可在「安装源 → 自定义地址」也填入上面的 GitHub 地址，保留顶部输入框的内容再试。此方法在 DSH 0.3.0-rc.2 验证过。自定义地址通常用于 npm 源，单独填写不能指定插件。
3. 在「已安装」中打开 **dsh-plugin-agent-bridge**，打开右上角开关。向下滚动到设置面板，点击 **接入 Codex** 或 **接入 Claude Desktop**，确认显示「已配置」。
4. 在 Codex 或 Claude Desktop 的 **Code 模式**下新开会话，直接发送下面这句话。

> 使用 dsh-agent-bridge 检测 DSH 桌面连接，查询当前可用模型、思考等级和执行权限，暂时不要创建开发任务。

Claude Desktop 无需另装 CLI。插件写入 ~/.claude.json，与默认 Claude Code CLI 共用这一项。普通聊天模式未验证。

能查到 DSH 的配置就说明连接成功。供应商、模型、思考等级和权限可在面板中调整，保存后只影响新会话。

适配 macOS、DSH 0.3.0-rc.2。接入会写入用户级 MCP 配置。卸载前请先在面板断开客户端。[使用说明与权限](https://github.com/codez-yydd/dsh-plugin-agent-bridge/blob/main/USAGE.md)
