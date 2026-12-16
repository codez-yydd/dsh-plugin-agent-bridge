import test from 'node:test'
import assert from 'node:assert/strict'
import {
  realpathSync,
  mkdtempSync,
  rmSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { relay, confirmFull } from './host.js'
import { validate } from './tools.js'

function setup(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'dsh-agent-bridge-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const stats = {
    creates: 0,
    prompts: 0,
    cancels: 0,
    busy: false,
    promptArgs: [],
    failSetPreset: false,
    verifyAs: null,
    archivedSessionIds: [],
    workspaceCreates: 0,
    workspaceTitles: [],
  }
  let permission = 'workspace-write'
  let model = { provider: 'mock', model: 'example', reasoningEffort: 'high' }
  const ctx = {
    workspaceRegistry: {
      get archivedSessionIds() {
        return stats.archivedSessionIds
      },
      list: () => stats.projects ?? [],
      resolveByPath: async (path) =>
        (stats.projects ?? []).find((w) => w.path === path),
      create: async (path, title) => {
        stats.workspaceCreates++
        stats.workspaceTitles.push(title)
        const workspace = {
          id: 'workspace-' + stats.workspaceCreates,
          path,
          title,
          sessionIds: [],
          attachSession(sessionId) {
            if (!this.sessionIds.includes(sessionId))
              this.sessionIds.push(sessionId)
          },
        }
        const projects = (stats.projects ??= [])
        projects.push(workspace)
        return workspace
      },
    },
    llm: { resolveCallConfig() {} },
    modelController: {
      catalog: () => ({
        default: model,
        groups: [
          {
            id: 'mock',
            models: [
              {
                id: 'example',
                reasoning: { efforts: [{ id: 'high' }, { id: 'low' }] },
              },
            ],
          },
        ],
      }),
    },
    permissionPresets: {
      catalog: () => ({
        options: [
          { name: '工作区写入', value: 'workspace-write' },
          { name: '完全访问', value: 'danger-full-access' },
          { name: '只读', value: 'read-only' },
        ],
      }),
      current: () => stats.verifyAs ?? permission,
      setPreset: ({ preset }) => {
        if (stats.failSetPreset) {
          stats.failSetPreset = false
          throw Error('Set failed')
        }
        permission = preset
      },
    },
    sessionController: {
      create: (args) => {
        stats.createdWith = args
        return { sessionId: String(++stats.creates) }
      },
      rename() {},
      resolveAgent: () => ({
        agent: {
          session: {},
          model: {
            current: () => model,
            select: (m) => {
              model = m
            },
          },
        },
      }),
      state: () => ({
        cursor: 5,
        running: stats.busy,
        queue: stats.queue ?? [],
        pendingInput: stats.pendingInput ?? [],
      }),
      prompt: (request) => {
        stats.prompts++
        stats.promptArgs.push(request)
      },
      cancel: (request) => {
        stats.cancels++
        stats.cancelArgs = request
        if (stats.onCancel) stats.onCancel()
        if (stats.cancelKeepsRunning) return { accepted: true }
        stats.busy = false
        return { accepted: true }
      },
      wait: async (request) => {
        stats.waitArgs = request
        return (
          stats.waitResult ?? {
            reason: 'idle',
            state: {
              cursor: 5,
              running: false,
              queue: [],
              pendingInput: [],
            },
            output: { records: [], truncated: false },
          }
        )
      },
    },
  }
  function start(
    preset = {},
    confirm = async () => {
      throw Error('Denied')
    },
    options = {},
  ) {
    const handle = relay(ctx, cwd, confirm, () => preset, options)
    return async (method, args = {}) => handle({ name: 'dsh_' + method, args })
  }
  return { start, call: start(), feature: { cwd, feature: 'sample' }, stats }
}
function savedRow(feature, sessionId) {
  return JSON.parse(
    readFileSync(join(feature.cwd, 'features.json'), 'utf8'),
  ).find((row) => row.sessionId === sessionId)
}
test('Concurrent opens, restart and separate features', async (t) => {
  const { call, start, feature, stats } = setup(t)
  const [a, b] = await Promise.all([
    call('open', feature),
    call('open', feature),
  ])
  assert.equal(a.sessionId, b.sessionId)
  assert.equal((await start()('open', feature)).reused, true)
  await call('open', { ...feature, feature: 'another' })
  assert.equal(stats.creates, 2)
  assert.equal(stats.workspaceCreates, 1)
})
test('Unsupported effort fails before creating a session', async (t) => {
  const { call, feature, stats } = setup(t)
  await assert.rejects(
    call('open', { ...feature, reasoningEffort: 'max' }),
    /Unsupported/,
  )
  assert.equal(stats.creates, 0)
})
test('Full access denial, read-only and model selection', async (t) => {
  const { start, feature } = setup(t)
  const call = start({}, undefined, { platform: 'darwin' })
  const { sessionId } = await call('open', feature)
  await assert.rejects(
    call('configure', { sessionId, permission: 'danger-full-access' }),
    /Denied/,
  )
  assert.equal((await call('open', feature)).permission, 'workspace-write')
  const r = await call('configure', {
    sessionId,
    permission: 'read-only',
    reasoningEffort: 'low',
  })
  assert.equal(r.permission, 'read-only')
  assert.equal(r.reasoningEffort, 'low')
})
test('No duplicate sends across restart, reject conflicts and busy sessions', async (t) => {
  const { call, start, feature, stats } = setup(t)
  const { sessionId } = await call('open', feature)
  const args = { sessionId, text: 'hello', requestId: 'r1' }
  await call('send', args)
  assert.equal((await start()('send', args)).duplicate, true)
  await assert.rejects(call('send', { ...args, text: 'other' }), /already used/)
  stats.busy = true
  await assert.rejects(call('send', { ...args, requestId: 'r2' }), /busy/)
  assert.equal(stats.prompts, 1)
})
test('Reject extra settings and unknown sessions', async (t) => {
  assert.throws(() => validate('dsh_list', { approval: 'never' }))
  assert.throws(
    () =>
      validate('dsh_send', {
        sessionId: 's',
        requestId: 'r',
        text: 't',
        mode: 'cancel',
      }),
    /Invalid mode/,
  )
  const { call } = setup(t)
  await assert.rejects(call('wait', { sessionId: 'foreign' }), /Unknown/)
})
test('Saved settings apply to new features only. Explicit settings win.', async (t) => {
  const { start, feature } = setup(t)
  const low = start({
    permission: 'read-only',
    provider: 'mock',
    model: 'example',
    reasoningEffort: 'low',
  })
  const a = await low('open', feature)
  assert.equal(a.permission, 'read-only')
  assert.equal(a.reasoningEffort, 'low')
  const b = await start({ permission: 'workspace-write' })('open', feature)
  assert.equal(b.permission, 'read-only')
  const c = await low('open', {
    ...feature,
    feature: 'second',
    permission: 'workspace-write',
    reasoningEffort: 'high',
  })
  assert.equal(c.permission, 'workspace-write')
  assert.equal(c.reasoningEffort, 'high')
})
test('macOS full access in saved defaults still prompts for each new session', async (t) => {
  const { start, feature } = setup(t)
  const open = start(
    { permission: 'danger-full-access' },
    undefined,
    { platform: 'darwin' },
  )
  await assert.rejects(open('open', feature), /Denied/)
  assert.equal((await open('open', feature)).ready, false)
})
test('Windows applies all three presets directly, including full access without fullConfirmed', async (t) => {
  const { start, feature, stats } = setup(t)
  let confirmations = 0
  const win = start(
    { permission: 'danger-full-access' },
    async () => {
      confirmations++
      throw Error('must not ask on Windows')
    },
    { platform: 'win32' },
  )
  const created = await win('open', feature)
  assert.equal(created.permission, 'danger-full-access')
  assert.equal(created.ready, true)
  assert.equal(confirmations, 0)
  const { sessionId } = created
  assert.equal(savedRow(feature, sessionId).fullConfirmed, undefined)
  assert.equal(
    (await win('configure', { sessionId, permission: 'read-only' })).permission,
    'read-only',
  )
  assert.equal(
    (
      await win('configure', {
        sessionId,
        permission: 'workspace-write',
      })
    ).permission,
    'workspace-write',
  )
  assert.equal(
    (await win('configure', { sessionId, useDefaults: true })).permission,
    'danger-full-access',
  )
  const explicit = await win('open', {
    ...feature,
    feature: 'explicit',
    permission: 'read-only',
  })
  assert.equal(explicit.permission, 'read-only')
  assert.equal(
    (
      await win('configure', {
        sessionId: explicit.sessionId,
        permission: 'danger-full-access',
      })
    ).permission,
    'danger-full-access',
  )
  const explicitFull = await win('open', {
    ...feature,
    feature: 'explicit-full',
    permission: 'danger-full-access',
  })
  assert.equal(explicitFull.permission, 'danger-full-access')
  assert.equal(
    (await win('send', { sessionId, requestId: 'win-full', text: 'hello' }))
      .accepted,
    true,
  )
  assert.equal(stats.prompts, 1)
  assert.equal(confirmations, 0)
})
test('Unregistered project creates one named workspace before creating sessions', async (t) => {
  const { call, feature, stats } = setup(t)
  const cwd = realpathSync(feature.cwd)
  const first = await call('open', feature)
  assert.equal(stats.workspaceCreates, 1)
  assert.equal(stats.workspaceTitles[0], basename(cwd))
  assert.equal(first.workspaceId, 'workspace-1')
  assert.deepEqual(stats.createdWith, { workspaceId: 'workspace-1' })
  const second = await call('open', { ...feature, feature: 'second' })
  assert.equal(second.workspaceId, first.workspaceId)
  assert.equal(stats.workspaceCreates, 1)
})
test('Existing matching workspace is reused without another create', async (t) => {
  const { call, feature, stats } = setup(t)
  const cwd = realpathSync(feature.cwd)
  const existing = { id: 'exact', path: cwd, sessionIds: [] }
  stats.projects = [
    { id: 'other', path: cwd + '-other', sessionIds: [] },
    existing,
  ]
  const created = await call('open', { ...feature, feature: 'new' })
  assert.equal(created.workspaceId, 'exact')
  assert.equal(stats.workspaceCreates, 0)
  assert.deepEqual(stats.createdWith, { workspaceId: 'exact' })
})
test('Restore an ungrouped legacy session without affecting already assigned sessions', async (t) => {
  const { start, call, feature, stats } = setup(t)
  const { sessionId } = await call('open', feature)
  let count = 0
  const project = {
    id: 'project',
    path: realpathSync(feature.cwd),
    sessionIds: [],
    attachSession(id) {
      count++
      this.sessionIds.push(id)
    },
  }
  stats.projects = [project]
  const next = start()
  await next('list')
  assert.deepEqual(project.sessionIds, [sessionId])
  const reopened = await next('open', feature)
  assert.equal(reopened.sessionId, sessionId)
  assert.equal(count, 1)
  assert.equal(stats.creates, 1)
})
test('Restore creates a named workspace for an ungrouped Bridge session', async (t) => {
  const { start, call, feature, stats } = setup(t)
  const { sessionId } = await call('open', feature)
  const cwd = realpathSync(feature.cwd)
  stats.projects = []
  stats.workspaceCreates = 0
  stats.workspaceTitles = []
  await start()('list')
  assert.equal(stats.workspaceCreates, 1)
  assert.equal(stats.workspaceTitles[0], basename(cwd))
  const workspace = stats.projects.find((project) => project.path === cwd)
  assert.equal(workspace.title, basename(cwd))
  assert.deepEqual(workspace.sessionIds, [sessionId])
})
test('Restore skips archived, already grouped and missing-directory Bridge rows', async (t) => {
  const { start, call, feature, stats } = setup(t)
  const archived = await call('open', feature)
  const grouped = await call('open', { ...feature, feature: 'grouped' })
  const missing = await call('open', { ...feature, feature: 'missing' })
  const owner = {
    id: 'owner',
    path: realpathSync(feature.cwd) + '-elsewhere',
    sessionIds: [grouped.sessionId],
  }
  stats.projects = [owner]
  stats.workspaceCreates = 0
  stats.archivedSessionIds = [archived.sessionId]
  const file = join(feature.cwd, 'features.json')
  const rows = JSON.parse(readFileSync(file, 'utf8'))
  rows.find((row) => row.sessionId === missing.sessionId).cwd = join(
    feature.cwd,
    'removed-directory',
  )
  writeFileSync(file, JSON.stringify(rows))
  await start()('list')
  assert.equal(stats.workspaceCreates, 0)
  assert.deepEqual(owner.sessionIds, [grouped.sessionId])
})
test('Catalog and explicit apply use saved defaults without changing a busy session', async (t) => {
  const { start, call, feature, stats } = setup(t)
  const { sessionId } = await call('open', feature)
  const preset = {
    provider: 'mock',
    model: 'example',
    reasoningEffort: 'low',
    permission: 'read-only',
  }
  const next = start(preset)
  const catalog = await next('catalog')
  assert.deepEqual(catalog.default, preset)
  assert.equal(catalog.desktopDefault.reasoningEffort, 'high')
  stats.busy = true
  await assert.rejects(
    next('configure', { sessionId, useDefaults: true }),
    /busy/,
  )
  stats.busy = false
  assert.equal((await next('open', feature)).permission, 'workspace-write')
  assert.deepEqual(await next('configure', { sessionId, useDefaults: true }), {
    sessionId,
    ...preset,
  })
  await assert.rejects(
    next('configure', {
      sessionId,
      useDefaults: true,
      permission: 'workspace-write',
    }),
    /explicit/,
  )
})
test('Retrying incomplete setup does not bypass full access confirmation', async (t) => {
  const { start, feature } = setup(t)
  const call = start(
    { permission: 'danger-full-access' },
    undefined,
    { platform: 'darwin' },
  )
  await assert.rejects(call('open', feature), /Denied/)
  const [{ sessionId }] = await call('list')
  await assert.rejects(call('configure', { sessionId }), /Denied/)
  assert.equal((await call('open', feature)).ready, false)
})
test('Catalog exposes DSH preset values, not platform guesses or display names', async (t) => {
  const { call } = setup(t)
  const catalog = await call('catalog')
  assert.deepEqual(catalog.permissions, [
    'workspace-write',
    'danger-full-access',
    'read-only',
  ])
  assert.deepEqual(
    catalog.permissionOptions.map((option) => option.value),
    catalog.permissions,
  )
  assert.equal(catalog.permissionOptions[1].label, '完全访问')
})
test('Full access applies to new and existing sessions, while downgrade revokes confirmation', async (t) => {
  const { start, call, feature } = setup(t)
  const { sessionId } = await call('open', feature)
  const confirmed = []
  const openFull = start(
    { permission: 'danger-full-access' },
    async (row) => {
      confirmed.push(row)
    },
    { platform: 'darwin' },
  )
  const applied = await openFull('configure', {
    sessionId,
    useDefaults: true,
  })
  assert.equal(applied.permission, 'danger-full-access')
  assert.equal(confirmed.length, 1)
  assert.equal(confirmed[0].sessionId, sessionId)
  assert.equal(confirmed[0].cwd, realpathSync(feature.cwd))
  assert.equal(confirmed[0].feature, feature.feature)
  await openFull('configure', { sessionId, useDefaults: true })
  assert.equal(confirmed.length, 1)
  const created = await openFull('open', { ...feature, feature: 'second' })
  assert.equal(created.permission, 'danger-full-access')
  assert.equal(confirmed.length, 2)
  const downgraded = await openFull('configure', {
    sessionId,
    permission: 'workspace-write',
  })
  assert.equal(downgraded.permission, 'workspace-write')
  assert.equal(savedRow(feature, sessionId).fullConfirmed, false)
  const again = await openFull('configure', {
    sessionId,
    permission: 'danger-full-access',
  })
  assert.equal(again.permission, 'danger-full-access')
  assert.equal(confirmed.length, 3)
  assert.equal(savedRow(feature, sessionId).fullConfirmed, true)
})
test('A denied full-access confirmation is not remembered', async (t) => {
  const { start, feature } = setup(t)
  let attempts = 0
  const confirm = async () => {
    attempts++
    if (attempts === 1) throw Error('Denied')
  }
  const call = start(
    { permission: 'danger-full-access' },
    confirm,
    { platform: 'darwin' },
  )
  await assert.rejects(call('open', feature), /Denied/)
  const [{ sessionId }] = await call('list')
  const result = await call('configure', {
    sessionId,
    permission: 'danger-full-access',
  })
  assert.equal(result.permission, 'danger-full-access')
  assert.equal(attempts, 2)
})
test('A saved confirmation does not skip the prompt after an observed downgrade', async (t) => {
  const { start, call, feature } = setup(t)
  const { sessionId } = await call('open', feature)
  const file = join(feature.cwd, 'features.json')
  const rows = JSON.parse(readFileSync(file, 'utf8'))
  rows.find((row) => row.sessionId === sessionId).fullConfirmed = true
  writeFileSync(file, JSON.stringify(rows))
  let attempts = 0
  const openFull = start(
    {},
    async () => {
      attempts++
    },
    { platform: 'darwin' },
  )
  const result = await openFull('configure', {
    sessionId,
    permission: 'danger-full-access',
  })
  assert.equal(result.permission, 'danger-full-access')
  assert.equal(attempts, 1)
})
test('Work starting during confirmation fails closed and requires a fresh confirmation', async (t) => {
  const { start, call, feature, stats } = setup(t)
  const { sessionId } = await call('open', feature)
  let attempts = 0
  const openFull = start(
    {},
    async () => {
      attempts++
      if (attempts === 1) stats.busy = true
    },
    { platform: 'darwin' },
  )
  await assert.rejects(
    openFull('configure', {
      sessionId,
      permission: 'danger-full-access',
    }),
    /busy/,
  )
  assert.equal(attempts, 1)
  assert.equal(savedRow(feature, sessionId).fullConfirmed ?? false, false)
  stats.busy = false
  const result = await openFull('configure', {
    sessionId,
    permission: 'danger-full-access',
  })
  assert.equal(result.permission, 'danger-full-access')
  assert.equal(attempts, 2)
  assert.equal(savedRow(feature, sessionId).fullConfirmed, true)
})
test('Full access confirmation is recorded only after setting and verification succeed', async (t) => {
  const { start, call, feature, stats } = setup(t)
  const { sessionId } = await call('open', feature)
  let attempts = 0
  const openFull = start(
    {},
    async () => {
      attempts++
    },
    { platform: 'darwin' },
  )
  stats.failSetPreset = true
  await assert.rejects(
    openFull('configure', {
      sessionId,
      permission: 'danger-full-access',
    }),
    /Set failed/,
  )
  assert.equal(attempts, 1)
  assert.equal(savedRow(feature, sessionId).fullConfirmed ?? false, false)
  stats.verifyAs = 'workspace-write'
  await assert.rejects(
    openFull('configure', {
      sessionId,
      permission: 'danger-full-access',
    }),
    /settings mismatch/,
  )
  assert.equal(attempts, 2)
  assert.equal(savedRow(feature, sessionId).fullConfirmed ?? false, false)
  stats.verifyAs = null
  const result = await openFull('configure', {
    sessionId,
    permission: 'danger-full-access',
  })
  assert.equal(result.permission, 'danger-full-access')
  assert.equal(attempts, 3)
  assert.equal(savedRow(feature, sessionId).fullConfirmed, true)
})
test('Steer, queue and duplicate receipts keep their distinct delivery meaning', async (t) => {
  const { call, feature, stats } = setup(t)
  const { sessionId } = await call('open', feature)
  stats.busy = true
  stats.queue = [{ placement: 'queued' }]
  const steer = await call('send', {
    sessionId,
    requestId: 'steer-1',
    text: 'focus on the failing test',
    mode: 'steer',
  })
  assert.equal(steer.accepted, true)
  assert.equal(steer.mode, 'steer')
  assert.equal(steer.completed, undefined)
  assert.equal(stats.promptArgs.at(-1).mode, 'steer')
  const queued = await call('send', {
    sessionId,
    requestId: 'queue-1',
    text: 'after this turn, update the docs',
    mode: 'queue',
  })
  assert.equal(queued.accepted, true)
  assert.equal(queued.mode, 'queue')
  assert.equal(queued.completed, undefined)
  assert.equal(stats.promptArgs.at(-1).mode, 'queue')
  const duplicate = await call('send', {
    sessionId,
    requestId: 'steer-1',
    text: 'focus on the failing test',
    mode: 'steer',
  })
  assert.equal(duplicate.duplicate, true)
  assert.equal(duplicate.mode, 'steer')
  assert.equal(duplicate.afterSeq, steer.afterSeq)
  assert.equal(stats.promptArgs.length, 2)
  await assert.rejects(
    call('send', {
      sessionId,
      requestId: 'steer-1',
      text: 'focus on the failing test',
      mode: 'queue',
    }),
    /delivery mode/,
  )
  assert.equal(stats.cancels, 0)
  stats.busy = false
  stats.queue = []
  await assert.rejects(
    call('send', {
      sessionId,
      requestId: 'steer-idle',
      text: 'too late',
      mode: 'steer',
    }),
    /not running/,
  )
  assert.equal(stats.promptArgs.length, 2)
})
test('Pending approval blocks all explicit live modes while legacy sends stay idle-only', async (t) => {
  const { call, feature, stats } = setup(t)
  const { sessionId } = await call('open', feature)
  stats.busy = true
  stats.pendingInput = ['approval']
  await assert.rejects(
    call('send', {
      sessionId,
      requestId: 'pending-steer',
      text: 'change direction',
      mode: 'steer',
    }),
    /waiting for input/,
  )
  await assert.rejects(
    call('send', {
      sessionId,
      requestId: 'pending-queue',
      text: 'later',
      mode: 'queue',
    }),
    /waiting for input/,
  )
  await assert.rejects(
    call('send', {
      sessionId,
      requestId: 'pending-interrupt',
      text: 'stop now',
      mode: 'interrupt',
    }),
    /waiting for input/,
  )
  await assert.rejects(
    call('send', {
      sessionId,
      requestId: 'pending-legacy',
      text: 'legacy call',
    }),
    /busy/,
  )
  assert.equal(stats.prompts, 0)
  assert.equal(stats.cancels, 0)
})
test('Interrupt cancels active work, preserves queued work and persists requestId before cancel', async (t) => {
  const { call, feature, stats } = setup(t)
  const { sessionId } = await call('open', feature)
  stats.busy = true
  stats.queue = [{ placement: 'queued', id: 'older' }]
  let receiptAtCancel
  stats.onCancel = () => {
    receiptAtCancel = Object.values(
      savedRow(feature, sessionId).requests,
    )[0]
  }
  const result = await call('send', {
    sessionId,
    requestId: 'int-1',
    text: 'new direction',
    mode: 'interrupt',
  })
  assert.equal(receiptAtCancel?.accepted, false)
  assert.equal(receiptAtCancel?.mode, 'interrupt')
  assert.equal(result.accepted, true)
  assert.equal(result.mode, 'interrupt')
  assert.equal(result.cancelled, true)
  assert.equal(stats.cancels, 1)
  assert.deepEqual(stats.cancelArgs, { sessionId })
  assert.equal(stats.promptArgs[0].mode, 'queue')
  assert.deepEqual(stats.queue, [{ placement: 'queued', id: 'older' }])
  assert.equal(stats.cancels, 1)
})
test('Interrupt timeout is explicit and a duplicate ID never cancels or sends again', async (t) => {
  const { start, feature, stats } = setup(t)
  const call = start(
    {},
    undefined,
    { platform: 'win32', interruptTimeoutMs: 15 },
  )
  const { sessionId } = await call('open', feature)
  stats.busy = true
  stats.cancelKeepsRunning = true
  const args = {
    sessionId,
    requestId: 'int-timeout',
    text: 'new direction',
    mode: 'interrupt',
  }
  const result = await call('send', args)
  assert.equal(result.accepted, false)
  assert.equal(result.mode, 'interrupt')
  assert.equal(result.cancelled, true)
  assert.equal(result.timedOut, true)
  assert.equal(result.reason, 'timeout')
  assert.equal(stats.cancels, 1)
  assert.equal(stats.prompts, 0)
  const duplicate = await call('send', args)
  assert.equal(duplicate.duplicate, true)
  assert.equal(duplicate.accepted, false)
  assert.equal(duplicate.cancelled, true)
  assert.equal(duplicate.timedOut, true)
  assert.equal(duplicate.reason, 'timeout')
  assert.equal(stats.cancels, 1)
  assert.equal(stats.prompts, 0)
})
test('Interrupt sends directly when idle and refuses input-required while settling', async (t) => {
  const { call, feature, stats } = setup(t)
  const { sessionId } = await call('open', feature)
  const idle = await call('send', {
    sessionId,
    requestId: 'int-idle',
    text: 'start now',
    mode: 'interrupt',
  })
  assert.equal(idle.accepted, true)
  assert.equal(idle.cancelled, false)
  assert.equal(stats.cancels, 0)
  assert.equal(stats.promptArgs[0].mode, 'queue')
  stats.busy = true
  stats.onCancel = () => {
    stats.pendingInput = ['question']
  }
  const waiting = await call('send', {
    sessionId,
    requestId: 'int-input',
    text: 'new direction',
    mode: 'interrupt',
  })
  assert.equal(waiting.accepted, false)
  assert.equal(waiting.cancelled, true)
  assert.equal(waiting.reason, 'input-required')
  assert.equal(waiting.timedOut, false)
  assert.equal(stats.cancels, 1)
  assert.equal(stats.prompts, 1)
})
test('Legacy receipts without a stored mode stay idempotent for old clients', async (t) => {
  const { call, start, feature, stats } = setup(t)
  const { sessionId } = await call('open', feature)
  const args = { sessionId, requestId: 'legacy', text: 'old client input' }
  await call('send', args)
  const file = join(feature.cwd, 'features.json')
  const rows = JSON.parse(readFileSync(file, 'utf8'))
  delete Object.values(rows[0].requests)[0].mode
  writeFileSync(file, JSON.stringify(rows))
  const duplicate = await start()('send', args)
  assert.equal(duplicate.duplicate, true)
  assert.equal(duplicate.mode, 'queue')
  assert.equal(stats.prompts, 1)
})
test('Wait reports queued and steering work instead of implying completion', async (t) => {
  const { call, feature, stats } = setup(t)
  const { sessionId } = await call('open', feature)
  stats.waitResult = {
    reason: 'idle',
    state: {
      cursor: 9,
      running: false,
      queue: [{ placement: 'queued' }, { placement: 'steering' }],
      pendingInput: [],
    },
    output: {
      records: [
        {
          event: {
            type: 'assistant/message',
            data: {
              message: {
                content: [{ type: 'text', text: 'latest' }],
              },
            },
          },
        },
      ],
      truncated: false,
    },
  }
  const result = await call('wait', {
    sessionId,
    afterSeq: 5,
    seconds: 12,
  })
  assert.equal(stats.waitArgs.timeoutMs, 12000)
  assert.equal(stats.waitArgs.afterSeq, 5)
  assert.equal(stats.waitArgs.maxMessages, 4)
  assert.equal(result.reason, 'idle')
  assert.equal(result.running, false)
  assert.equal(result.pending, 0)
  assert.equal(result.queued, 1)
  assert.equal(result.steering, 1)
  assert.equal(result.text, 'latest')
  assert.equal(result.lastEvent, 'assistant/message')
  assert.equal(result.completed, undefined)
})
test('Native confirmation remains macOS-only with default cancel', async () => {
  const row = { sessionId: 'session-1', cwd: '/tmp/project', feature: 'demo' }
  let windowsCalled = false
  await assert.rejects(
    confirmFull(row, {
      platform: 'win32',
      runFile: async () => {
        windowsCalled = true
      },
    }),
    /only used on macOS/,
  )
  assert.equal(windowsCalled, false)
  let mac
  await confirmFull(row, {
    platform: 'darwin',
    runFile: async (file, args) => {
      mac = { file, args }
    },
  })
  assert.equal(mac.file, '/usr/bin/osascript')
  assert.match(mac.args[1], /default button 1 cancel button 1/)
  assert.match(mac.args[1], /giving up after 35/)
})
