import { defaults, setup } from './setup.js'
import {
  readFileSync,
  writeFileSync,
  renameSync,
  realpathSync,
  statSync,
} from 'node:fs'
import { basename, isAbsolute, join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createHash } from 'node:crypto'
import { home, serve } from './socket.js'
import { validate } from './tools.js'
import { permissionOptions, permissionValues } from './permissions.js'

export const name = 'dsh-agent-bridge'
export const inject = [
  'sessionController',
  'workspaceRegistry',
  'modelController',
  'permissionPresets',
  'llm',
  'connection',
]
const full = 'danger-full-access'
const workspace = 'workspace-write'
const digest = (s) => createHash('sha256').update(s).digest('hex')
const execFileAsync = promisify(execFile)

const macConfirmScript =
  'on run argv\ndisplay dialog (item 1 of argv) with title "dsh-plugin-agent-bridge" buttons {"取消", "允许完全访问"} default button 1 cancel button 1 with icon caution giving up after 35\nif gave up of result then error number -128\nend run'

export async function confirmFull(
  row,
  { platform = process.platform, runFile = execFileAsync } = {},
) {
  if (platform !== 'darwin')
    throw Error('Full access confirmation is only used on macOS')
  try {
    await runFile(
      '/usr/bin/osascript',
      [
        '-e',
        macConfirmScript,
        '--',
        [
          '完全访问将关闭 DSH 的常规执行审批，允许访问工作区之外的文件，持续至切换权限。',
          row.sessionId,
          row.cwd,
          row.feature,
        ].join('\n'),
      ],
      { timeout: 38000 },
    )
  } catch {
    throw Error('Full access not confirmed')
  }
}

export function choose(catalog, args, current) {
  const provider = args.provider ?? current?.provider
  const model = args.model ?? current?.model
  const entry = catalog.groups
    .find((g) => g.id === provider)
    ?.models.find((m) => m.id === model)
  if (!entry) throw Error('Unknown provider/model. Check dsh_catalog.')
  const same = provider === current?.provider && model === current?.model
  const reasoningEffort =
    args.reasoningEffort ??
    (same ? current?.reasoningEffort : undefined) ??
    entry.reasoning?.defaultEffort
  if (
    reasoningEffort &&
    !entry.reasoning?.efforts.some((e) => e.id === reasoningEffort)
  )
    throw Error('Unsupported reasoning effort. Check dsh_catalog.')
  return reasoningEffort
    ? { provider, model, reasoningEffort }
    : { provider, model }
}

export function relay(
  ctx,
  dir,
  confirm = confirmFull,
  readDefaults = defaults,
  { platform = process.platform, interruptTimeoutMs = 8000 } = {},
) {
  const sessions = ctx.sessionController,
    permissions = ctx.permissionPresets
  const skipFullConfirmation = platform === 'win32'
  const file = join(dir, 'features.json')
  let rows = []
  try {
    rows = JSON.parse(readFileSync(file, 'utf8'))
  } catch (e) {
    if (e.code !== 'ENOENT') throw e
  }
  function save() {
    writeFileSync(file + '.tmp', JSON.stringify(rows), { mode: 0o600 })
    renameSync(file + '.tmp', file)
  }
  const signal = () => AbortSignal.timeout(46000)
  async function resolve(sessionId) {
    const { agent, error } = await sessions.resolveAgent(sessionId)
    if (!agent)
      throw Error(error?.message || 'Session unavailable. Check DSH Desktop.')
    return agent
  }
  function settings(agent) {
    const { provider, model, reasoningEffort } = agent.model.current() ?? {}
    return {
      provider,
      model,
      reasoningEffort,
      permission: permissions.current(agent.session),
    }
  }
  async function idle(sessionId) {
    const state = await sessions.state({ sessionId }, signal())
    if (state.running || state.queue?.length || state.pendingInput?.length)
      throw Error('Session busy. 会话正在运行或等待输入，请在任务结束后重试。')
    return state.cursor
  }
  async function waitForInterruptIdle(sessionId) {
    const deadline = Date.now() + interruptTimeoutMs
    for (;;) {
      const state = await sessions.state({ sessionId }, signal())
      if (state.pendingInput?.length)
        return { state, reason: 'input-required' }
      if (!state.running) return { state, reason: 'idle' }
      const remaining = deadline - Date.now()
      if (remaining <= 0) return { state, reason: 'timeout' }
      await new Promise((resolve) =>
        setTimeout(resolve, Math.min(100, remaining)),
      )
    }
  }
  async function configure(row, args, selection) {
    const agent = await resolve(row.sessionId)
    await idle(row.sessionId)
    const target = args.permission
    if (target && !permissionValues(permissions).includes(target))
      throw Error('Preset unavailable')
    if (!skipFullConfirmation) {
      const currentPermission = settings(agent).permission
      // An observed downgrade withdraws the earlier authorization. The record
      // may only suppress a prompt while the live session is still full access.
      if (row.fullConfirmed && currentPermission !== full) {
        row.fullConfirmed = false
        save()
      }
      if (
        target === full &&
        !(row.fullConfirmed && currentPermission === full)
      ) {
        await confirm(row)
        // A modal confirmation can take long enough for work to start. Grant
        // only from a fresh idle state, and never persist confirmation early.
        await idle(row.sessionId)
      }
    }
    if (target || selection) {
      row.ready = false
      save()
    }
    if (selection) {
      await ctx.llm.resolveCallConfig(selection)
      agent.model.select(selection) // Keep the global desktop default untouched.
    }
    if (target) {
      permissions.setPreset({ sessionId: row.sessionId, preset: target })
    }
    const actual = settings(agent)
    if (
      (target && actual.permission !== target) ||
      Object.entries(selection ?? {}).some(([k, v]) => actual[k] !== v)
    )
      throw Error('DSH settings mismatch. Check desktop before sending.')
    const previousConfirmed = row.fullConfirmed
    if (skipFullConfirmation) delete row.fullConfirmed
    else if (target) row.fullConfirmed = target === full
    row.ready = true
    try {
      save()
    } catch (e) {
      if (skipFullConfirmation) {
        if (previousConfirmed !== undefined)
          row.fullConfirmed = previousConfirmed
      } else if (!target || target === full) {
        row.fullConfirmed = previousConfirmed
      }
      row.ready = false
      throw e
    }
    return { sessionId: row.sessionId, ...actual }
  }
  function effective(c, preset = readDefaults()) {
    const source = preset.model ? preset : c.default
    return { ...source, permission: preset.permission ?? workspace }
  }
  const registry = ctx.workspaceRegistry
  const workspaceJobs = new Map()
  async function ensureWorkspace(path) {
    const known = await registry.resolveByPath(path)
    if (known) return known
    const running = workspaceJobs.get(path)
    if (running) return running
    const job = (async () => {
      const raced = await registry.resolveByPath(path)
      if (raced) return raced
      try {
        return await registry.create(path, basename(path) || path)
      } catch (e) {
        const created = await registry.resolveByPath(path)
        if (created) return created
        throw e
      }
    })()
    workspaceJobs.set(path, job)
    try {
      return await job
    } finally {
      if (workspaceJobs.get(path) === job) workspaceJobs.delete(path)
    }
  }
  function directoryExists(path) {
    try {
      return statSync(path).isDirectory()
    } catch {
      return false
    }
  }
  async function joinProject(row) {
    if (registry.archivedSessionIds.includes(row.sessionId)) return
    const owner = registry
      .list()
      .find((w) => w.sessionIds.includes(row.sessionId))
    if (owner) return owner.id
    if (!directoryExists(row.cwd)) return
    const target = await ensureWorkspace(row.cwd)
    await target.attachSession(row.sessionId)
    return target.id
  }
  // Repair only Bridge mappings. Leave archived or already-filed sessions and
  // missing project directories alone.
  async function restoreProjects() {
    for (const row of rows) {
      try {
        await joinProject(row)
      } catch (e) {
        console.warn(
          'dsh-plugin-agent-bridge: workspace repair skipped',
          row.sessionId,
          e.message,
        )
      }
    }
  }
  async function dispatch(name, a) {
    if (name === 'dsh_catalog') {
      const c = await ctx.modelController.catalog()
      const options = permissionOptions(permissions)
      return {
        default: effective(c),
        desktopDefault: c.default,
        permissions: options.map((option) => option.value),
        permissionOptions: options,
        groups: c.groups
          .filter((g) => !a.provider || g.id === a.provider)
          .map((g) => ({
            provider: g.id,
            models: g.models.map((m) => ({
              id: m.id,
              efforts: m.reasoning?.efforts.map((e) => e.id),
            })),
          })),
      }
    }
    if (a.cwd && !isAbsolute(a.cwd)) throw Error('Absolute directory required')
    const cwd = a.cwd && realpathSync(a.cwd)
    if (name === 'dsh_list')
      return rows
        .filter((r) => !cwd || r.cwd === cwd)
        .map(({ sessionId, cwd, feature, ready }) => ({
          sessionId,
          cwd,
          feature,
          ready,
        }))
    if (name === 'dsh_open') {
      if (
        !statSync(cwd).isDirectory() ||
        a.feature.length > 100 ||
        /[\x00-\x1f]/.test(a.feature)
      )
        throw Error('Invalid directory or feature')
      const existing = rows.find(
        (r) => r.cwd === cwd && r.feature === a.feature,
      )
      if (existing) {
        const actual = settings(await resolve(existing.sessionId))
        const workspaceId = await joinProject(existing)
        const mismatch = Object.keys(actual).some(
          (k) => a[k] !== undefined && a[k] !== actual[k],
        )
        return {
          sessionId: existing.sessionId,
          workspaceId: workspaceId ?? null,
          reused: true,
          ready: existing.ready,
          ...actual,
          mismatch,
        }
      }
      const c = await ctx.modelController.catalog()
      const preset = readDefaults()
      const selection = choose(c, a, preset.model ? preset : c.default)
      const target = await ensureWorkspace(cwd)
      const { sessionId } = await sessions.create({ workspaceId: target.id })
      const row = {
        sessionId,
        cwd,
        feature: a.feature,
        ready: false,
        requests: {},
      }
      rows.push(row)
      save()
      try {
        await sessions.rename({ sessionId, title: a.feature })
        return {
          ...(await configure(
            row,
            { permission: a.permission ?? preset.permission ?? workspace },
            selection,
          )),
          workspaceId: target.id,
          ready: row.ready,
          reused: false,
        }
      } catch (e) {
        throw Error(sessionId + ' created, use dsh_configure. ' + e.message)
      }
    }
    const row = rows.find((r) => r.sessionId === a.sessionId)
    if (!row) throw Error('Unknown Bridge session')
    const { sessionId } = row
    if (name === 'dsh_wait') {
      const { state, reason, output } = await sessions.wait(
        {
          sessionId,
          timeoutMs: (a.seconds ?? 10) * 1000,
          afterSeq: a.afterSeq,
          maxMessages: 4,
        },
        signal(),
      )
      const event = output.records[0]?.event
      const text =
        event?.data?.message?.content
          ?.filter((p) => p.type === 'text')
          .map((p) => p.text)
          .join('\n') ?? ''
      const queue = Array.isArray(state.queue) ? state.queue : []
      return {
        sessionId,
        reason,
        cursor: state.cursor,
        running: state.running,
        pending: state.pendingInput?.length ?? 0,
        queued: queue.filter((item) => item.placement === 'queued').length,
        steering: queue.filter((item) => item.placement === 'steering').length,
        text: text.slice(-24000),
        truncated: text.length > 24000,
        lastEvent: event?.type,
      }
    }
    const agent = await resolve(sessionId)
    if (name === 'dsh_configure') {
      if (a.useDefaults || !row.ready) {
        if (
          a.useDefaults &&
          ['provider', 'model', 'reasoningEffort', 'permission'].some(
            (k) => a[k] !== undefined,
          )
        )
          throw Error('Use saved defaults or explicit settings, not both.')
        const c = await ctx.modelController.catalog()
        const preset = effective(c)
        const selected = choose(c, a, preset)
        await joinProject(row)
        return configure(
          row,
          { permission: a.permission ?? preset.permission },
          selected,
        )
      }
      const selection =
        a.model || a.provider || a.reasoningEffort
          ? choose(
              await ctx.modelController.catalog(),
              a,
              agent.model.current(),
            )
          : undefined
      return configure(row, { permission: a.permission }, selection)
    }
    const mode = a.mode ?? 'queue'
    const legacyMode = !Object.hasOwn(a, 'mode')
    const key = digest(a.requestId)
    row.requests ??= {}
    const receipt = row.requests[key]
    if (receipt) {
      const receiptMode = receipt.mode ?? 'queue'
      if (receipt.hash !== digest(a.text) || receiptMode !== mode)
        throw Error('requestId already used for another task or delivery mode')
      return {
        sessionId,
        duplicate: true,
        afterSeq: receipt.afterSeq,
        accepted: receipt.accepted,
        mode: receiptMode,
        ...(receiptMode === 'interrupt'
          ? {
              cancelled: receipt.cancelled === true,
              timedOut: receipt.timedOut === true,
              ...(receipt.reason ? { reason: receipt.reason } : {}),
            }
          : {}),
      }
    }
    if (!row.ready) throw Error('Configure this session first')
    const actual = settings(agent)
    const fullAllowed =
      actual.permission === full && (skipFullConfirmation || row.fullConfirmed)
    if (
      actual.permission !== 'read-only' &&
      actual.permission !== workspace &&
      !fullAllowed
    )
      throw Error('Confirm permissions via dsh_configure')
    const state = await sessions.state({ sessionId }, signal())
    const pending = state.pendingInput?.length ?? 0
    if (legacyMode) {
      if (state.running || state.queue?.length || pending)
        throw Error('Session busy. 会话正在运行或等待输入，请在任务结束后重试。')
    } else {
      if (pending)
        throw Error(
          'Session waiting for input. 会话正在等待审批或回答，请先在 DSH 桌面处理。',
        )
      if (mode === 'steer' && !state.running)
        throw Error(
          'Session not running. 实时引导需要会话正在运行；空闲时请使用 mode="queue"。',
        )
    }
    const afterSeq = state.cursor
    const interrupt = mode === 'interrupt'
    row.requests[key] = {
      hash: digest(a.text),
      mode,
      afterSeq,
      accepted: false,
      ...(interrupt ? { cancelled: false } : {}),
    }
    save()
    if (interrupt && state.running) {
      const cancelled = await sessions.cancel({ sessionId })
      if (!cancelled?.accepted)
        throw Error('Cancel not accepted; the new message was not sent.')
      row.requests[key].cancelled = true
      save()
    }
    if (interrupt) {
      const stopped = await waitForInterruptIdle(sessionId)
      if (stopped.reason !== 'idle') {
        row.requests[key].reason = stopped.reason
        row.requests[key].timedOut = stopped.reason === 'timeout'
        save()
        return {
          sessionId,
          accepted: false,
          mode,
          afterSeq,
          cancelled: row.requests[key].cancelled === true,
          timedOut: stopped.reason === 'timeout',
          reason: stopped.reason,
          pending: stopped.state.pendingInput?.length ?? 0,
          ...actual,
        }
      }
    }
    await sessions.prompt(
      {
        sessionId,
        requestId: key,
        mode: interrupt ? 'queue' : mode,
        content: [{ type: 'text', text: a.text }],
      },
      signal(),
    )
    row.requests[key].accepted = true
    save()
    return {
      sessionId,
      accepted: true,
      mode,
      afterSeq,
      ...(interrupt
        ? { cancelled: row.requests[key].cancelled === true }
        : {}),
      ...actual,
    }
  }
  let tail = restoreProjects()
  return ({ name, args }) => {
    validate(name, args)
    if (name === 'dsh_wait' || name === 'dsh_catalog')
      return dispatch(name, args)
    const job = tail.then(() => dispatch(name, args))
    tail = job.catch(() => {})
    return job
  }
}
export function apply(ctx) {
  ctx.effect(() => serve(relay(ctx, home)))
  setup(ctx, choose)
}
