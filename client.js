// DSH loads this prebuilt browser entry from the package's ./client export.
window.__ModuleLoader__.load({
  id: 'dsh-plugin-agent-bridge',
  factory: (require) => {
    const { createElement: h, useEffect, useState } = require('react')
    const uiVersion = '0.2.3'
    const checkPrompt =
      '使用 dsh-agent-bridge 检测 DSH 桌面连接，查询当前可用模型、思考等级和执行权限，暂时不要创建开发任务。'
    const muted = { fontSize: 12, opacity: 0.72, lineHeight: 1.6 }
    const row = {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      flexWrap: 'wrap',
      margin: '12px 0',
    }
    const control = {
      font: 'inherit',
      border: '1px solid color-mix(in srgb,currentColor 20%,transparent)',
      background: 'transparent',
      color: 'inherit',
      borderRadius: 9,
      padding: '7px 12px',
      cursor: 'pointer',
      maxWidth: '100%',
    }
    const status = {
      configured: '已配置',
      absent: '尚未配置',
      missing: '未检测到 CLI',
      unknown: '无法读取配置',
      conflict: '已有同名配置，请手动核对',
    }
    const perms = {
      'read-only': '只读',
      'workspace-write': '工作区写入',
      'danger-full-access': '完全访问 · 每个新会话需确认',
    }
    async function request(body) {
      const r = await fetch(
        new URL('api/agentBridge/settings', document.baseURI),
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
      )
      if (!r.headers.get('content-type')?.includes('json'))
        throw Error('设置服务不可用，请重新加载插件。')
      const data = await r.json()
      if (!r.ok || data.error) throw Error(data.error || '请求失败')
      return data
    }
    function Panel() {
      const [data, setData] = useState(null),
        [prefs, setPrefs] = useState(null),
        [busy, setBusy] = useState(false),
        [info, setInfo] = useState(''),
        [manual, setManual] = useState(false),
        [session, setSession] = useState('')
      async function update(action = 'status', kind) {
        setBusy(true)
        setInfo('')
        try {
          const result =
            action === 'status'
              ? null
              : await request({ action, kind, settings: prefs })
          const d = await request({ action: 'status' })
          setData(d)
          if (!prefs || action === 'save') setPrefs(d.defaults)
          setInfo(
            {
              applyDefaults:
                result?.applied &&
                '已应用到原会话 · ' +
                  [
                    result.applied.model,
                    result.applied.reasoningEffort,
                    perms[result.applied.permission],
                  ]
                    .filter(Boolean)
                    .join(' · '),
              connect: '已写入用户级配置，请在客户端开启新会话。',
              disconnect: '已移除该客户端的配置。',
              save: '已保存，仅影响新会话。',
              status: prefs ? '检测完成。' : '',
            }[action],
          )
        } catch (e) {
          setInfo(e.message)
        } finally {
          setBusy(false)
        }
      }
      useEffect(() => {
        void update()
      }, [])
      function button(label, click, primary = false) {
        return h(
          'button',
          {
            type: 'button',
            onClick: click,
            disabled: busy,
            style: {
              ...control,
              opacity: busy ? 0.55 : 1,
              ...(primary
                ? {
                    background: '#116b61',
                    color: 'white',
                    borderColor: 'transparent',
                  }
                : {}),
            },
          },
          label,
        )
      }
      const groups = data?.catalog.groups || []
      const models =
        groups.find((g) => g.provider === prefs?.provider)?.models ?? []
      const efforts = models.find((m) => m.id === prefs?.model)?.efforts ?? []
      function select(label, key, items, change) {
        return h(
          'label',
          { style: row },
          label,
          h(
            'select',
            {
              style: {
                ...control,
                width: 270,
                background: 'var(--dsw-alias-bg-base,Canvas)',
                color: 'CanvasText',
              },
              value: prefs[key] || '',
              disabled: busy,
              onChange: (e) => setPrefs(change(e.target.value)),
            },
            items.map(([value, title]) =>
              h('option', { key: value, value }, title),
            ),
          ),
        )
      }
      function client(kind, title) {
        const state = data[kind],
          linked = state === 'configured'
        return h(
          'div',
          { style: row },
          h(
            'div',
            null,
            h('strong', null, title),
            h('div', { style: muted }, status[state]),
          ),
          linked || state === 'absent'
            ? button(
                linked ? '断开 ' + title : '接入 ' + title,
                () => update(linked ? 'disconnect' : 'connect', kind),
                !linked,
              )
            : null,
        )
      }
      const xml = data ? JSON.stringify(data.config, null, 2) : ''
      return h(
        'section',
        {
          style: {
            padding: '16px 20px',
            borderRadius: 16,
            background: 'color-mix(in srgb,currentColor 4%,transparent)',
            fontSize: 14,
            margin: '14px 0',
          },
        },
        h(
          'div',
          { style: row },
          h(
            'div',
            null,
            h('strong', { style: { fontSize: 17 } }, 'dsh-plugin-agent-bridge'),
            h(
              'div',
              { style: muted },
              data
                ? 'v' +
                    data.version +
                    '  ·  ' +
                    (data.online ? '● 服务正常' : '服务不可用')
                : '等待服务响应',
            ),
          ),
          button('检测连接', () => update()),
        ),
        h(
          'div',
          { role: 'status', style: { fontSize: 13, overflowWrap: 'anywhere' } },
          busy ? '处理中…' : info,
        ),
        data &&
          data.version !== uiVersion &&
          h(
            'div',
            {
              role: 'alert',
              style: {
                padding: 12,
                background: 'rgba(224,145,35,.14)',
                borderRadius: 8,
              },
            },
            '界面 v' +
              uiVersion +
              ' 与后台 v' +
              data.version +
              ' 不一致。请等任务结束后按 ⌘Q 完全退出 DSH，再重新打开。',
          ),
        data &&
          data.version === uiVersion &&
          prefs &&
          h(
            'div',
            null,
            client('codex', 'Codex'),
            client(
              'claude',
              data.desktop ? 'Claude Desktop' : 'Claude Code CLI',
            ),
            data.desktop &&
              h(
                'div',
                { style: muted },
                '仅适用于 Claude 桌面版的 Code 模式。接入和断开会同步影响共用 ~/.claude.json 的 Claude Code CLI。',
              ),
            (data.codex === 'configured' || data.claude === 'configured') &&
              h(
                'div',
                { style: { marginBottom: 18 } },
                h(
                  'div',
                  { style: row },
                  '在 ' +
                    [
                      data.codex === 'configured' && 'Codex',
                      data.claude === 'configured' &&
                        (data.desktop
                          ? 'Claude Desktop 的 Code 模式'
                          : 'Claude Code CLI'),
                    ]
                      .filter(Boolean)
                      .join(' 或 ') +
                    ' 新开会话，发送下方内容。',
                  button('复制检测提示词', async () => {
                    try {
                      await navigator.clipboard.writeText(checkPrompt)
                      setInfo('检测提示词已复制。')
                    } catch {
                      setInfo('请手动复制下方提示词。')
                    }
                  }),
                ),
                h(
                  'div',
                  {
                    style: {
                      ...muted,
                      userSelect: 'text',
                      overflowWrap: 'anywhere',
                    },
                  },
                  checkPrompt,
                ),
              ),

            h(
              'div',
              { style: muted },
              '接入会修改本机用户级 MCP 配置。「已配置」表示启动命令匹配。请在客户端新会话中验证调用。',
            ),
            h(
              'div',
              { style: row },
              button('复制 MCP 配置', async () => {
                try {
                  await navigator.clipboard.writeText(xml)
                  setInfo('配置已复制。')
                } catch {
                  setManual(true)
                  setInfo('请手动复制下方配置。')
                }
              }),
              button(manual ? '收起配置' : '查看配置', () =>
                setManual(!manual),
              ),
            ),
            manual &&
              h('textarea', {
                readOnly: true,
                value: xml,
                onFocus: (e) => e.target.select(),
                style: {
                  width: '100%',
                  height: 155,
                  fontSize: 12,
                  background: 'transparent',
                  color: 'inherit',
                },
              }),
            h(
              'div',
              {
                style: {
                  borderTop:
                    '1px solid color-mix(in srgb,currentColor 12%,transparent)',
                  paddingTop: 18,
                  marginTop: 18,
                },
              },
              h('strong', null, '新会话默认设置'),
            ),
            h(
              'div',
              { style: muted },
              '跟随 DSH 时使用桌面默认模型。已创建的会话保持原设置。',
            ),
            select(
              '供应商',
              'provider',
              [
                ['', '跟随 DSH'],
                ...groups.map((g) => [g.provider, g.provider]),
              ],
              (provider) => ({
                provider,
                model: groups.find((g) => g.provider === provider)?.models[0]
                  ?.id,
                permission: prefs.permission,
              }),
            ),
            prefs.provider &&
              select(
                '模型',
                'model',
                models.map((m) => [m.id, m.id]),
                (model) => ({ ...prefs, model, reasoningEffort: undefined }),
              ),
            prefs.provider &&
              select(
                '思考等级',
                'reasoningEffort',
                [['', '模型默认'], ...efforts.map((e) => [e, e])],
                (v) => ({ ...prefs, reasoningEffort: v || undefined }),
              ),
            select(
              '执行权限',
              'permission',
              Object.entries(perms).filter(([key]) =>
                data.catalog.permissions.includes(key),
              ),
              (permission) => ({ ...prefs, permission }),
            ),
            prefs.permission === 'danger-full-access' &&
              h(
                'p',
                { style: muted },
                '完全访问允许操作工作区外文件，并关闭常规执行审批。',
              ),
            h(
              'div',
              { style: row },
              h(
                'span',
                { style: muted },
                !prefs.provider
                  ? [
                      data.catalog.desktopDefault.provider,
                      data.catalog.desktopDefault.model,
                      data.catalog.desktopDefault.reasoningEffort,
                    ]
                      .filter(Boolean)
                      .join(' · ')
                  : '',
              ),
              button('保存设置', () => update('save'), true),
            ),
            data.sessions?.length > 0 &&
              h(
                'div',
                { style: { borderTop: '1px solid #8884', paddingTop: 14 } },
                h('strong', null, '已有会话'),
                h(
                  'div',
                  { style: muted },
                  '只应用已保存的默认设置。任务运行时不会切换，完全访问仍需确认。',
                ),
                h(
                  'div',
                  { style: row },
                  h(
                    'select',
                    {
                      style: { ...control, flex: 1, minWidth: 0 },
                      value: session,
                      disabled: busy,
                      onChange: (e) => setSession(e.target.value),
                    },
                    h('option', { value: '' }, '选择会话…'),
                    data.sessions.map((r) =>
                      h(
                        'option',
                        { key: r.sessionId, value: r.sessionId },
                        r.feature + ' · ' + r.cwd,
                      ),
                    ),
                  ),
                  session &&
                    button('应用已保存设置', () =>
                      update('applyDefaults', session),
                    ),
                ),
                h('div', { style: muted }, busy ? '处理中…' : info),
              ),
          ),
      )
    }
    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('plugins.bundle.config', () =>
          ctx.slots.register(
            { name: 'plugins.bundle.config', key: 'dsh-plugin-agent-bridge' },
            Panel,
          ),
        )
      },
    }
  },
  meta: () => ({ stylesheets: {} }),
})
