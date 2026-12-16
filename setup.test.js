import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveDefaults } from './setup.js'

function context(options) {
  return {
    permissionPresets: {
      catalog: () => ({ options }),
    },
    modelController: {
      catalog: () => ({
        default: { provider: 'mock', model: 'example' },
        groups: [],
      }),
    },
  }
}

test('Saved full access follows the presets DSH actually exposes', async () => {
  const ctx = context([
    { name: '工作区写入', value: 'workspace-write' },
    { name: '完全访问', value: 'danger-full-access' },
  ])
  assert.deepEqual(
    await resolveDefaults({ permission: 'danger-full-access' }, ctx, () => {
      throw Error('model selection should not run')
    }),
    { permission: 'danger-full-access' },
  )
})

test('Saved permissions reject a preset DSH does not offer', async () => {
  const ctx = context([
    { name: 'Workspace write', value: 'workspace-write' },
  ])
  await assert.rejects(
    resolveDefaults({ permission: 'danger-full-access' }, ctx, () => {}),
    /权限无效/,
  )
})

test('Saved model defaults are normalized through the DSH catalog', async () => {
  const ctx = context([{ name: 'Full access', value: 'danger-full-access' }])
  const result = await resolveDefaults(
    {
      permission: 'danger-full-access',
      provider: 'mock',
      model: 'example',
      reasoningEffort: 'low',
    },
    ctx,
    (catalog, args, current) => ({
      provider: args.provider,
      model: args.model,
      reasoningEffort: args.reasoningEffort,
      current: current.model,
    }),
  )
  assert.deepEqual(result, {
    permission: 'danger-full-access',
    provider: 'mock',
    model: 'example',
    reasoningEffort: 'low',
    current: 'example',
  })
  assert.deepEqual(ctx.modelController.catalog().default, {
    provider: 'mock',
    model: 'example',
  })
})
