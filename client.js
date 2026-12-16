// DSH loads this prebuilt browser entry from the package's ./client export.
window.__ModuleLoader__.load({
  id: 'dsh-plugin-agent-bridge',
  factory: (require) => {
    const { createElement: h, useEffect, useRef, useState } = require('react')
    const uiVersion = '0.2.6'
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
    // Every dropdown surface uses DSH's own light/dark alias tokens. Avoid
    // system colors: the OS theme can disagree with the DSH theme.
    const theme = {
      bg: 'var(--dsw-alias-bg-base, transparent)',
      overlay:
        'var(--dsw-alias-bg-overlay, var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-base, transparent)))',
      text: 'var(--dsw-alias-label-primary, inherit)',
      border:
        'var(--dsw-alias-border-l2, color-mix(in srgb, var(--dsw-alias-label-primary, currentColor) 26%, transparent))',
      brand: 'var(--dsw-alias-brand-primary, #116b61)',
      hover:
        'color-mix(in srgb, var(--dsw-alias-label-primary, currentColor) 9%, var(--dsw-alias-bg-overlay, transparent))',
      selected:
        'color-mix(in srgb, var(--dsw-alias-brand-primary, #116b61) 18%, var(--dsw-alias-bg-overlay, transparent))',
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
      'danger-full-access': '完全访问',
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
    function Dropdown({
      id,
      labelId,
      ariaLabel,
      value,
      items,
      onChange,
      disabled = false,
      width = 270,
      rootStyle,
    }) {
      const [open, setOpen] = useState(false)
      const [active, setActive] = useState(0)
      const [focused, setFocused] = useState(false)
      const [placement, setPlacement] = useState('down')
      const [maxHeight, setMaxHeight] = useState(260)
      const rootRef = useRef(null)
      const triggerRef = useRef(null)
      const optionRefs = useRef([])
      const listId = id + '-list'
      const optionId = (index) => id + '-option-' + index
      const selectedIndex = items.findIndex(
        ([itemValue]) => itemValue === value,
      )
      const currentLabel =
        selectedIndex >= 0 ? items[selectedIndex][1] : String(value ?? '')
      const labelProps = labelId
        ? { 'aria-labelledby': labelId }
        : { 'aria-label': ariaLabel || '选择' }
      function placeMenu() {
        if (!triggerRef.current) return
        const rect = triggerRef.current.getBoundingClientRect()
        const viewportHeight =
          window.innerHeight || document.documentElement.clientHeight
        const below = Math.max(0, viewportHeight - rect.bottom - 12)
        const above = Math.max(0, rect.top - 12)
        const desired = Math.min(260, Math.max(48, items.length * 36 + 12))
        const up = below < desired && above > below
        setPlacement(up ? 'up' : 'down')
        setMaxHeight(Math.min(260, Math.floor(up ? above : below)))
      }
      useEffect(() => {
        if (!open) return
        function outside(event) {
          if (rootRef.current && rootRef.current.contains(event.target)) return
          setOpen(false)
        }
        document.addEventListener('mousedown', outside)
        document.addEventListener('pointerdown', outside)
        return () => {
          document.removeEventListener('mousedown', outside)
          document.removeEventListener('pointerdown', outside)
        }
      }, [open])
      useEffect(() => {
        if (disabled) setOpen(false)
      }, [disabled])
      useEffect(() => {
        if (!open) return
        placeMenu()
        window.addEventListener('resize', placeMenu)
        document.addEventListener('scroll', placeMenu, true)
        return () => {
          window.removeEventListener('resize', placeMenu)
          document.removeEventListener('scroll', placeMenu, true)
        }
      }, [open, items.length])
      useEffect(() => {
        if (!open) return
        const node = optionRefs.current[active]
        if (node && typeof node.scrollIntoView === 'function')
          node.scrollIntoView({ block: 'nearest' })
      }, [open, active])
      function openMenu() {
        if (disabled || items.length === 0) return
        placeMenu()
        setActive(selectedIndex >= 0 ? selectedIndex : 0)
        setOpen(true)
      }
      function choose(index) {
        if (disabled) return
        const item = items[index]
        if (!item) return
        onChange(item[0])
        setOpen(false)
        if (triggerRef.current) triggerRef.current.focus()
      }
      function move(delta) {
        if (!items.length) return
        setActive((index) => {
          const base =
            index < 0 || index >= items.length
              ? selectedIndex >= 0
                ? selectedIndex
                : 0
              : index
          if (delta === 'first') return 0
          if (delta === 'last') return items.length - 1
          return Math.max(0, Math.min(items.length - 1, base + delta))
        })
      }
      function onKeyDown(event) {
        if (disabled) return
        const { key } = event
        if (!open) {
          if (
            key === 'ArrowDown' ||
            key === 'ArrowUp' ||
            key === 'Enter' ||
            key === ' '
          ) {
            event.preventDefault()
            openMenu()
          }
          return
        }
        if (key === 'ArrowDown') {
          event.preventDefault()
          move(1)
        } else if (key === 'ArrowUp') {
          event.preventDefault()
          move(-1)
        } else if (key === 'Home') {
          event.preventDefault()
          move('first')
        } else if (key === 'End') {
          event.preventDefault()
          move('last')
        } else if (key === 'Enter' || key === ' ') {
          event.preventDefault()
          choose(active)
        } else if (key === 'Escape') {
          event.preventDefault()
          setOpen(false)
        } else if (key === 'Tab') {
          setOpen(false)
        }
      }
      return h(
        'div',
        {
          ref: rootRef,
          style: {
            position: 'relative',
            width,
            maxWidth: '100%',
            minWidth: 0,
            boxSizing: 'border-box',
            ...(rootStyle ?? {}),
          },
        },
        h(
          'button',
          {
            ref: triggerRef,
            id,
            type: 'button',
            role: 'combobox',
            'aria-haspopup': 'listbox',
            'aria-expanded': open,
            'aria-controls': open ? listId : undefined,
            'aria-activedescendant':
              open && active >= 0 ? optionId(active) : undefined,
            ...labelProps,
            title: currentLabel,
            disabled,
            onClick: () => {
              if (open) setOpen(false)
              else openMenu()
            },
            onKeyDown,
            onFocus: () => setFocused(true),
            onBlur: () => setFocused(false),
            style: {
              ...control,
              boxSizing: 'border-box',
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              width: '100%',
              minWidth: 0,
              maxWidth: '100%',
              padding: '7px 10px 7px 12px',
              textAlign: 'left',
              background: theme.bg,
              color: theme.text,
              border: '1px solid ' + theme.border,
              opacity: disabled ? 0.58 : 1,
              cursor: disabled ? 'not-allowed' : 'pointer',
              appearance: 'none',
              outline: 'none',
              boxShadow:
                open || focused
                  ? '0 0 0 2px color-mix(in srgb, ' +
                    theme.brand +
                    ' 42%, transparent)'
                  : 'none',
            },
          },
          h(
            'span',
            {
              style: {
                flex: 1,
                minWidth: 0,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              },
            },
            currentLabel,
          ),
          h(
            'span',
            {
              'aria-hidden': 'true',
              style: {
                flex: '0 0 auto',
                fontSize: 11,
                lineHeight: 1,
                opacity: 0.75,
              },
            },
            open ? '▴' : '▾',
          ),
        ),
        open &&
          h(
            'div',
            {
              id: listId,
              role: 'listbox',
              ...labelProps,
              style: {
                position: 'absolute',
                ...(placement === 'up'
                  ? { bottom: 'calc(100% + 4px)', top: 'auto' }
                  : { top: 'calc(100% + 4px)', bottom: 'auto' }),
                left: 0,
                right: 0,
                zIndex: 100,
                boxSizing: 'border-box',
                width: '100%',
                maxHeight,
                overflowY: 'auto',
                overscrollBehavior: 'contain',
                padding: 4,
                border: '1px solid ' + theme.border,
                borderRadius: 10,
                background: theme.overlay,
                color: theme.text,
                boxShadow: '0 12px 30px rgba(0,0,0,.26)',
                outline: 'none',
              },
            },
            items.map(([optionValue, optionLabel], index) =>
              h(
                'div',
                {
                  key: optionValue,
                  ref: (node) => {
                    optionRefs.current[index] = node
                  },
                  id: optionId(index),
                  role: 'option',
                  'aria-selected': optionValue === value,
                  title: optionLabel,
                  onMouseDown: (event) => event.preventDefault(),
                  onMouseEnter: () => setActive(index),
                  onClick: () => choose(index),
                  style: {
                    padding: '7px 10px',
                    borderRadius: 7,
                    cursor: 'pointer',
                    color: theme.text,
                    background:
                      optionValue === value
                        ? theme.selected
                        : index === active
                          ? theme.hover
                          : 'transparent',
                    fontWeight: optionValue === value ? 600 : 400,
                    lineHeight: 1.45,
                    overflowWrap: 'anywhere',
                    whiteSpace: 'normal',
                  },
                },
                optionLabel,
              ),
            ),
          ),
      )
    }
    function Panel() {
      const [data, setData] = useState(null),
        [prefs, setPrefs] = useState(null),
        [busy, setBusy] = useState(false),
        [info, setInfo] = useState(''),
        [manual, setManual] = useState(false),
        [session, setSession] = useState(''),
        [updateInfo, setUpdateInfo] = useState(null),
        [updateBusy, setUpdateBusy] = useState(false),
        [updateNotice, setUpdateNotice] = useState(null)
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
      async function checkUpdate(force = false) {
        setUpdateBusy(true)
        setUpdateNotice(null)
        try {
          setUpdateInfo(
            await request({
              action: 'updateCheck',
              force: force === true,
            }),
          )
        } catch (e) {
          setUpdateNotice({
            error: true,
            text: '更新检查失败：' + e.message,
          })
        } finally {
          setUpdateBusy(false)
        }
      }
      async function installUpdate() {
        if (updateBusy || !updateInfo?.canUpdate) return
        setUpdateBusy(true)
        setUpdateNotice(null)
        try {
          const result = await request({
            action: 'updateInstall',
            version: updateInfo.latestVersion,
            sha: updateInfo.sha,
          })
          setUpdateInfo({
            ...updateInfo,
            currentVersion: result.to || updateInfo.latestVersion,
            latestVersion: result.to || updateInfo.latestVersion,
            available: false,
            canUpdate: false,
            sha: null,
            reason: result.message,
            restartRequired: result.restartRequired === true,
          })
        } catch (e) {
          setUpdateNotice({
            error: true,
            text: '更新失败：' + e.message,
          })
        } finally {
          setUpdateBusy(false)
        }
      }
      useEffect(() => {
        void update()
        void checkUpdate()
      }, [])
      function button(label, click, primary = false, disabled = false) {
        return h(
          'button',
          {
            type: 'button',
            onClick: click,
            disabled: busy || disabled,
            style: {
              ...control,
              opacity: busy || disabled ? 0.55 : 1,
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
      const permissionOptions = data?.catalog.permissionOptions?.length
        ? data.catalog.permissionOptions
        : (data?.catalog.permissions || []).map((value) => ({
            value,
            label: value,
          }))
      const permissionItems = permissionOptions
        .filter((option) => Object.hasOwn(perms, option.value))
        .map((option) => [
          option.value,
          perms[option.value] || option.label || option.value,
        ])
      function select(label, key, items, change) {
        const id = 'bridge-' + key + '-select'
        const labelId = 'bridge-' + key + '-label'
        return h(
          'div',
          { style: row },
          h('label', { id: labelId, htmlFor: id }, label),
          h(
            Dropdown,
            {
              id,
              labelId,
              value: prefs[key] || '',
              items,
              disabled: busy,
              onChange: (value) => setPrefs(change(value)),
            },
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
              ' 不一致。请等任务结束后完全退出 DSH，再重新打开。',
          ),
        data &&
          data.version === uiVersion &&
          h(
            'div',
            {
              style: {
                margin: '14px 0',
                padding: '12px 14px',
                borderRadius: 10,
                border:
                  '1px solid ' +
                  (updateInfo?.available
                    ? 'rgba(224,145,35,.55)'
                    : 'color-mix(in srgb, currentColor 14%, transparent)'),
                background: updateInfo?.available
                  ? 'rgba(224,145,35,.1)'
                  : 'transparent',
              },
            },
            h(
              'div',
              { style: row },
              h('strong', null, '插件更新'),
              button(
                updateBusy ? '处理中…' : '重新检查更新',
                () => checkUpdate(true),
                false,
                updateBusy,
              ),
            ),
            h(
              'div',
              { style: muted },
              '当前 v' +
                (updateInfo?.currentVersion || data.version) +
                ' · 最新 ' +
                (updateInfo?.latestVersion
                  ? 'v' + updateInfo.latestVersion
                  : updateInfo?.error || updateNotice?.error
                    ? '检查失败'
                    : '检查中…'),
            ),
            updateInfo?.error &&
              h('div', { style: muted }, updateInfo.error),
            updateInfo?.available &&
              h(
                'div',
                {
                  role: 'alert',
                  style: {
                    padding: '9px 11px',
                    marginTop: 8,
                    borderRadius: 8,
                    background: 'rgba(224,145,35,.18)',
                    fontWeight: 600,
                  },
                },
                '发现新版本 v' +
                  updateInfo.latestVersion +
                  '。不会自动安装，需你明确点击确认。',
              ),
            updateInfo?.available &&
              updateInfo.canUpdate &&
              h(
                'div',
                { style: { ...row, marginBottom: 0 } },
                h(
                  'span',
                  { style: muted },
                  '更新目标已固定为官方仓库主分支的完整提交。',
                ),
                button(
                  '确认更新到 v' + updateInfo.latestVersion,
                  installUpdate,
                  true,
                  updateBusy,
                ),
              ),
            updateInfo?.available &&
              !updateInfo.canUpdate &&
              updateInfo.reason &&
              h('div', { style: muted }, updateInfo.reason),
            updateInfo?.restartRequired &&
              h(
                'div',
                {
                  role: 'alert',
                  style: {
                    padding: '9px 11px',
                    marginTop: 8,
                    borderRadius: 8,
                    background: 'rgba(17,107,97,.16)',
                  },
                },
                updateInfo.reason ||
                  '新版本已安装，请完全退出并重开 DSH（完全重启）。',
              ),
            updateNotice &&
              h(
                'div',
                {
                  role: updateNotice.error ? 'alert' : 'status',
                  style: {
                    marginTop: 8,
                    color: updateNotice.error
                      ? 'var(--dsw-alias-label-danger, #b42318)'
                      : 'inherit',
                  },
                },
                updateNotice.text,
              ),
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
              permissionItems,
              (permission) => ({ ...prefs, permission }),
            ),
            prefs.permission === 'danger-full-access' &&
              h(
                'p',
                { style: muted },
                '完全访问允许操作工作区外文件，并关闭常规执行审批。' +
                  (data.fullAccessConfirmation
                    ? '应用到会话时需本机确认。'
                    : '保存后新会话直接使用，空闲已有会话可直接切换。'),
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
                  data.fullAccessConfirmation
                    ? '只应用已保存的默认设置。任务运行时不会切换；仅当前权限仍为完全访问且本会话已确认时免弹窗，降权后再提权需重新确认。'
                    : '只应用已保存的默认设置。任务运行时不会切换；完全访问会在目标会话空闲时直接切换。',
                ),
                h(
                  'div',
                  { style: row },
                  h(Dropdown, {
                    id: 'bridge-session-select',
                    ariaLabel: '选择已有会话',
                    value: session,
                    items: [
                      ['', '选择会话…'],
                      ...data.sessions.map((r) => [
                        r.sessionId,
                        r.feature + ' · ' + r.cwd,
                      ]),
                    ],
                    disabled: busy,
                    width: '100%',
                    rootStyle: { flex: 1, minWidth: 0 },
                    onChange: setSession,
                  }),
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
