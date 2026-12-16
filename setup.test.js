import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveDefaults, setup } from './setup.js'
import { OFFICIAL_SOURCE, PACKAGE_NAME } from './updates.js'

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

test('Settings update actions use the server-fixed source and honor confirmation fields', async () => {
  const sha = 'c'.repeat(40)
  const calls = { install: [], update: [] }
  const manager = {
    listBundles: async () => [
      {
        name: PACKAGE_NAME,
        version: '0.2.7',
        source: OFFICIAL_SOURCE,
        installed: true,
        availability: 'profile',
      },
    ],
    installBundle: async (...args) => {
      calls.install.push(args)
      return {
        changed: true,
        application: 'restart-required',
        version: '0.2.8',
      }
    },
    updateBundle: async (...args) => {
      calls.update.push(args)
      throw Error('should use installBundle for the unlocked official source')
    },
  }
  const fetch = async (url) => {
    if (url.endsWith('/commits/main'))
      return { ok: true, json: async () => ({ sha }) }
    if (url.includes('/' + sha + '/package.json'))
      return {
        ok: true,
        json: async () => ({
          name: PACKAGE_NAME,
          version: '0.2.8',
          repository: {
            url: 'git+https://github.com/codez-yydd/dsh-plugin-agent-bridge.git',
          },
        }),
      }
    throw Error('Unexpected URL ' + url)
  }
  let route
  const ctx = {
    effect(callback) {
      callback()
    },
    connection: {
      fetch: {
        register(spec) {
          route = spec
          return () => {}
        },
      },
    },
    get(name) {
      return name === 'pluginManager' ? manager : undefined
    },
  }
  setup(ctx, () => {
    throw Error('unused')
  }, {
    fetch,
    hasActiveSessions: async () => false,
    now: () => 1000,
  })
  const post = (body) =>
    route.fetch(
      new Request('http://bridge.test/api/agentBridge/settings', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
    )
  const checkResponse = await post({
    action: 'updateCheck',
    force: true,
  })
  assert.equal(checkResponse.status, 200)
  const checked = await checkResponse.json()
  assert.equal(checked.currentVersion, '0.2.7')
  assert.equal(checked.latestVersion, '0.2.8')
  assert.equal(checked.available, true)
  assert.equal(checked.canUpdate, true)
  assert.equal(checked.sha, sha)
  const installResponse = await post({
    action: 'updateInstall',
    version: '0.2.8',
    sha,
    spec: 'github:other/repository',
  })
  assert.equal(installResponse.status, 200)
  const result = await installResponse.json()
  assert.equal(result.ok, true)
  assert.equal(result.restartRequired, true)
  assert.deepEqual(calls.install, [[OFFICIAL_SOURCE + '#' + sha]])
  assert.equal(calls.update.length, 0)
})
