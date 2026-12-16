import { desktopClient, hasDesktop } from './claude-desktop.js'
import {
  accessSync,
  constants,
  readFileSync,
  writeFileSync,
  renameSync,
} from 'node:fs'
import { fileURLToPath } from 'node:url'
import { basename, delimiter, join, isAbsolute } from 'node:path'
import { homedir } from 'node:os'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { home, call } from './socket.js'
import { permissionValues } from './permissions.js'
import { bridgeSessionBusy, createUpdater } from './updates.js'

const run = promisify(execFile)
const id = 'dsh-agent-bridge'
const script = fileURLToPath(new URL('./mcp.js', import.meta.url))
const file = join(home, 'defaults.json')
const windows = process.platform === 'win32'
const bins = [
  ...(windows ? [] : ['/opt/homebrew/bin', '/usr/local/bin']),
  join(homedir(), '.local/bin'),
  ...(process.env.PATH ?? '').split(delimiter).filter(isAbsolute),
]
function find(binary, paths = []) {
  const exe = windows ? binary + '.exe' : binary
  return [...paths, ...bins.map((p) => join(p, exe))].find((p) => {
    try {
      accessSync(p, constants.X_OK)
      return true
    } catch {
      return false
    }
  })
}
const runtime = 'runtime/primary-runtime/dependencies/node/bin/node'
const node = find('node', [
  ...(process.resourcesPath
    ? [join(process.resourcesPath, runtime + (windows ? '.exe' : ''))]
    : []),
  ...(windows
    ? []
    : [join('/Applications/DeepSeek Harness.app/Contents/Resources', runtime)]),
  ...(basename(process.execPath).toLowerCase() ===
  (windows ? 'node.exe' : 'node')
    ? [process.execPath]
    : []),
])
const command = {
  command: node,
  args: [script],
  ...(process.env.DSH_HOME ? { env: { DSH_HOME: process.env.DSH_HOME } } : {}),
}
const config = { mcpServers: { [id]: command } }
const options = {
  timeout: 12000,
  cwd: homedir(),
  windowsHide: true,
  env: windows
    ? process.env
    : { ...process.env, PATH: [...bins, '/usr/bin', '/bin'].join(delimiter) },
}

async function clientBin(kind) {
  if (!windows)
    return find(
      kind,
      kind === 'codex'
        ? [
            '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex',
          ]
        : [],
    )
  const exe = find(kind)
  if (exe || kind !== 'codex' || !process.env.SystemRoot) return exe
  // The Store app bundles the CLI but does not always add it to DSH's PATH.
  try {
    const { stdout } = await run(
      join(
        process.env.SystemRoot,
        'System32/WindowsPowerShell/v1.0/powershell.exe',
      ),
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        '[Console]::OutputEncoding = [Text.Encoding]::UTF8; (Get-AppxPackage OpenAI.Codex).InstallLocation',
      ],
      options,
    )
    const root = stdout.trim()
    if (isAbsolute(root))
      return find(kind, [join(root, 'app/resources/codex.exe')])
  } catch {
    // The Appx module may be unavailable. Manual MCP setup remains available.
  }
}

export function defaults() {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch (e) {
    if (e.code === 'ENOENT') return { permission: 'workspace-write' }
    throw e
  }
}

// Saving defaults never elevates a session. Validate the permission against
// the presets DSH actually exposes on this host instead of a platform list.
export async function resolveDefaults(settings, ctx, choose) {
  const { provider, model, reasoningEffort, permission } = settings ?? {}
  if (!permissionValues(ctx.permissionPresets).includes(permission))
    throw Error('权限无效')
  const selected = { permission }
  if (provider || model) {
    const c = await ctx.modelController.catalog()
    Object.assign(
      selected,
      choose(c, { provider, model, reasoningEffort }, c.default),
    )
  }
  return selected
}

async function client(kind, action = 'status') {
  if (kind === 'claude' && hasDesktop()) return desktopClient(command, action)
  const codex = kind === 'codex'
  const bin = await clientBin(kind)
  if (!bin) return 'missing'
  let state
  try {
    const { stdout } = await run(
      bin,
      ['mcp', 'get', id, ...(codex ? ['--json'] : [])],
      options,
    )
    if (codex) {
      const c = JSON.parse(stdout)
      state =
        c.transport?.args?.[0] === script &&
        c.transport.command === node &&
        c.enabled
          ? 'configured'
          : 'conflict'
    } else
      state =
        stdout.includes(script) && /user/i.test(stdout)
          ? 'configured'
          : 'conflict'
  } catch (e) {
    state = /no mcp server|not found|does not exist/i.test(
      e.stderr + ' ' + e.stdout,
    )
      ? 'absent'
      : 'unknown'
  }
  if (action === 'status') return state
  if (!node) throw Error('找不到 Node.js 运行环境')
  const add = action === 'connect'
  if (state !== (add ? 'absent' : 'configured'))
    throw Error('配置状态已变化，未覆盖已有设置。请重新检测。')
  const env = command.env ? ['--env', 'DSH_HOME=' + command.env.DSH_HOME] : []
  const args = codex
    ? add
      ? ['add', id, ...env, '--', node, script]
      : ['remove', id]
    : add
      ? [
          'add-json',
          '--scope',
          'user',
          id,
          JSON.stringify({ type: 'stdio', ...command }),
        ]
      : ['remove', '--scope', 'user', id]
  try {
    await run(bin, ['mcp', ...args], options)
  } catch {
    throw Error('客户端配置命令失败，请检查 CLI 或复制 MCP 配置。')
  }
  if ((await client(kind)) !== (add ? 'configured' : 'absent'))
    throw Error('执行后未通过配置核验，请重新检测。')
}
export function setup(ctx, choose, updateOptions = {}) {
  let busy = false
  async function activeBridgeSessions() {
    const rows = await call('dsh_list')
    for (const row of rows) {
      const state = await ctx.sessionController.state(
        { sessionId: row.sessionId },
        AbortSignal.timeout(5000),
      )
      if (bridgeSessionBusy(state)) return true
    }
    return false
  }
  const updates = createUpdater({
    getManager: () =>
      typeof ctx.get === 'function' ? ctx.get('pluginManager') : undefined,
    runningVersion: '0.2.6',
    hasActiveSessions: activeBridgeSessions,
    ...updateOptions,
  })
  ctx.effect(() =>
    ctx.connection.fetch.register({
      path: '/api/agentBridge/settings',
      methods: ['POST'],
      requestBody: 'buffered',
      async fetch(request) {
        if (
          request.headers.get('content-type')?.split(';')[0] !==
          'application/json'
        )
          return new Response(null, { status: 415 })
        try {
          const body = await request.json()
          const { action, kind, settings } = body
          if (action === 'status') {
            const [codex, claude, catalog, sessions] = await Promise.all([
              client('codex'),
              client('claude'),
              call('dsh_catalog'),
              call('dsh_list'),
            ])
            return Response.json({
              codex,
              claude,
              desktop: hasDesktop(),
              catalog,
              sessions,
              online: true,
              config,
              defaults: defaults(),
              fullAccessConfirmation: !windows,
              version: '0.2.6',
            })
          }
          if (action === 'updateCheck')
            return Response.json(await updates.check(body.force === true))
          if (action === 'updateInstall') {
            if (busy) throw Error('正在处理，请稍后重试')
            return Response.json(
              await updates.install({
                version: body.version,
                sha: body.sha,
              }),
            )
          }
          if (busy) throw Error('正在处理，请稍后重试')
          busy = true
          try {
            if (action === 'applyDefaults') {
              const applied = await call('dsh_configure', {
                sessionId: kind,
                useDefaults: true,
              })
              return Response.json({ ok: true, applied })
            }
            if (action === 'save') {
              const selected = await resolveDefaults(settings, ctx, choose)
              writeFileSync(file + '.tmp', JSON.stringify(selected), {
                mode: 0o600,
              })
              renameSync(file + '.tmp', file)
            } else if (
              ['connect', 'disconnect'].includes(action) &&
              ['codex', 'claude'].includes(kind)
            )
              await client(kind, action)
            else throw Error('操作无效')
            return Response.json({ ok: true })
          } finally {
            busy = false
          }
        } catch (e) {
          return Response.json({ error: e.message }, { status: 400 })
        }
      },
    }),
  )
}
