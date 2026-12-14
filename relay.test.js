import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { relay } from './host.js'
import { validate } from './tools.js'

function setup(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'dsh-agent-bridge-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const stats = { creates: 0, prompts: 0, busy: false }
  let permission = 'workspace-write'
  let model = { provider: 'mock', model: 'example', reasoningEffort: 'high' }
  const ctx = {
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
        options: ['workspace-write', 'danger-full-access', 'read-only'].map(
          (name) => ({ name }),
        ),
      }),
      current: () => permission,
      setPreset: ({ preset }) => {
        permission = preset
      },
    },
    sessionController: {
      create: () => ({ sessionId: String(++stats.creates) }),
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
      state: () => ({ cursor: 5, running: stats.busy }),
      prompt: () => {
        stats.prompts++
      },
    },
  }
  function start(preset = {}) {
    const handle = relay(
      ctx,
      cwd,
      async () => {
        throw Error('Denied')
      },
      () => preset,
    )
    return async (method, args = {}) => handle({ name: 'dsh_' + method, args })
  }
  return { start, call: start(), feature: { cwd, feature: 'sample' }, stats }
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
  const { call, feature } = setup(t)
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
test('Full access in saved defaults still prompts for each new session', async (t) => {
  const { start, feature } = setup(t)
  const open = start({ permission: 'danger-full-access' })
  await assert.rejects(open('open', feature), /Denied/)
  assert.equal((await open('open', feature)).ready, false)
})
