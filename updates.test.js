import test from 'node:test'
import assert from 'node:assert/strict'
import {
  bridgeSessionBusy,
  createUpdater,
  officialSourceKind,
  OFFICIAL_SOURCE,
  PACKAGE_NAME,
} from './updates.js'

const SHA = 'a'.repeat(40)
const COMMIT_URL =
  'https://api.github.com/repos/codez-yydd/dsh-plugin-agent-bridge/commits/main'
const RAW_URL =
  'https://raw.githubusercontent.com/codez-yydd/dsh-plugin-agent-bridge/' +
  SHA +
  '/package.json'

function response(body) {
  return {
    ok: true,
    status: 200,
    json: async () => body,
  }
}

function fakeFetch(options = {}) {
  const sha = options.sha ?? SHA
  const version = options.version ?? '0.2.7'
  const name = options.name ?? PACKAGE_NAME
  const repository = options.repository ?? {
    url: 'git+https://github.com/codez-yydd/dsh-plugin-agent-bridge.git',
  }
  const calls = []
  const impl = async (url, init) => {
    calls.push({ url, init })
    if (url === COMMIT_URL) return response({ sha })
    if (
      url ===
      'https://raw.githubusercontent.com/codez-yydd/dsh-plugin-agent-bridge/' +
        sha +
        '/package.json'
    )
      return response({ name, version, repository })
    throw Error('Unexpected URL ' + url)
  }
  return { impl, calls }
}

function fakeManager({
  source = OFFICIAL_SOURCE,
  version = '0.2.6',
  installResult,
  updateResult,
  installError,
  updateError,
} = {}) {
  const state = { version, source }
  const calls = { list: [], install: [], update: [], remove: [] }
  const manager = {
    listBundles: async (options) => {
      calls.list.push(options)
      return [
        {
          name: PACKAGE_NAME,
          version: state.version,
          source: state.source,
          installed: true,
          availability: 'profile',
        },
      ]
    },
    installBundle: async (...args) => {
      calls.install.push(args)
      if (installError) throw installError
      return (
        installResult ?? {
          changed: true,
          application: 'restart-required',
        }
      )
    },
    updateBundle: async (...args) => {
      calls.update.push(args)
      if (updateError) throw updateError
      return (
        updateResult ?? {
          from: state.version,
          to: '0.2.7',
          step: 'install',
          result: { changed: true, application: 'restart-required' },
        }
      )
    },
    removeBundle: async (...args) => {
      calls.remove.push(args)
    },
  }
  return { manager, calls, state }
}

function updater(manager, options = {}) {
  const fetch = options.fetch ?? fakeFetch()
  return createUpdater({
    getManager: () => manager,
    runningVersion: '0.2.6',
    hasActiveSessions: options.hasActiveSessions ?? (async () => false),
    fetch: fetch.impl,
    now: options.now ?? (() => 1000),
    timeoutMs: 100,
    cacheMs: options.cacheMs ?? 60000,
  })
}

test('Pinned official source updates with updateBundle and a fixed full-commit spec', async () => {
  const { manager, calls } = fakeManager({
    source: OFFICIAL_SOURCE + '#' + SHA,
  })
  const fetch = fakeFetch()
  const updates = updater(manager, { fetch })
  const check = await updates.check()
  assert.equal(check.currentVersion, '0.2.6')
  assert.equal(check.latestVersion, '0.2.7')
  assert.equal(check.available, true)
  assert.equal(check.canUpdate, true)
  assert.equal(check.source, 'pinned')
  assert.equal(check.sha, SHA)
  assert.equal(check.error, null)
  assert.equal(fetch.calls[0].url, COMMIT_URL)
  assert.equal(fetch.calls[0].init.headers['User-Agent'], PACKAGE_NAME)
  assert.equal(fetch.calls[1].url, RAW_URL)
  const result = await updates.install({
    version: '0.2.7',
    sha: SHA.toUpperCase(),
    spec: 'https://evil.example/not-the-plugin',
  })
  assert.equal(result.ok, true)
  assert.equal(result.to, '0.2.7')
  assert.equal(result.from, '0.2.6')
  assert.equal(result.restartRequired, true)
  assert.match(result.message, /更新成功/)
  assert.match(result.message, /完全退出并重开 DSH/)
  assert.deepEqual(calls.update, [
    [PACKAGE_NAME, '0.2.7', { spec: OFFICIAL_SOURCE + '#' + SHA }],
  ])
  assert.equal(calls.install.length, 0)
  assert.equal(calls.remove.length, 0)
  const after = await updates.check()
  assert.equal(after.cached, true)
  assert.equal(after.restartRequired, true)
  assert.equal(after.available, false)
  assert.equal(fetch.calls.length, 2)
})

test('Unlocked official source installs in place with installBundle and no uninstall', async () => {
  const { manager, calls } = fakeManager({
    source: OFFICIAL_SOURCE,
    installResult: { changed: true, application: 'applied' },
  })
  const fetch = fakeFetch()
  const updates = updater(manager, { fetch })
  const check = await updates.check()
  assert.equal(check.source, 'unlocked')
  assert.equal(check.canUpdate, true)
  const result = await updates.install({
    version: '0.2.7',
    sha: SHA,
    spec: 'github:other/repository#' + SHA,
  })
  assert.equal(result.ok, true)
  assert.equal(result.application, 'applied')
  assert.equal(result.restartRequired, true)
  assert.deepEqual(calls.install, [[OFFICIAL_SOURCE + '#' + SHA]])
  assert.equal(calls.update.length, 0)
  assert.equal(calls.remove.length, 0)
})

test('Forged, stale, downgraded and unsupported targets never reach the plugin manager', async () => {
  const { manager, calls, state } = fakeManager()
  const updates = updater(manager)
  await updates.check()
  await assert.rejects(
    updates.install({ version: '0.2.7', sha: 'b'.repeat(40) }),
    /更新目标已变化/,
  )
  await assert.rejects(
    updates.install({ version: '0.2.6', sha: SHA }),
    /更新目标已变化/,
  )
  state.version = '0.2.8'
  await assert.rejects(
    updates.install({ version: '0.2.7', sha: SHA }),
    /当前插件版本或来源已变化/,
  )
  assert.equal(calls.install.length, 0)
  assert.equal(calls.update.length, 0)

  const unsupported = fakeManager({ source: 'github:other/repository' })
  const unsupportedUpdates = updater(unsupported.manager)
  const checked = await unsupportedUpdates.check()
  assert.equal(checked.available, true)
  assert.equal(checked.canUpdate, false)
  assert.equal(checked.sha, null)
  assert.match(checked.reason, /来源不受支持/)
  await assert.rejects(
    unsupportedUpdates.install({ version: '0.2.7', sha: SHA }),
    /更新目标已变化/,
  )
  assert.equal(unsupported.calls.install.length, 0)
  assert.equal(unsupported.calls.update.length, 0)
})

test('Missing plugin manager or check failures do not throw or enable update', async () => {
  const fetch = fakeFetch()
  const noManager = updater(undefined, { fetch })
  const checked = await noManager.check()
  assert.equal(checked.currentVersion, '0.2.6')
  assert.equal(checked.latestVersion, '0.2.7')
  assert.equal(checked.available, true)
  assert.equal(checked.canUpdate, false)
  assert.equal(checked.sha, null)
  assert.equal(checked.error, null)
  assert.match(checked.reason, /插件管理器不可用/)
  await assert.rejects(
    noManager.install({ version: '0.2.7', sha: SHA }),
    /插件管理器不可用/,
  )

  const timeout = updater(fakeManager().manager, {
    fetch: {
      impl: async () => {
        const error = Error('slow')
        error.name = 'TimeoutError'
        throw error
      },
    },
  })
  const timedOut = await timeout.check()
  assert.equal(timedOut.available, false)
  assert.equal(timedOut.latestVersion, null)
  assert.match(timedOut.error, /更新检查超时/)
  assert.equal((await timeout.check()).cached, true)

  const offline = updater(fakeManager().manager, {
    fetch: {
      impl: async () => {
        throw TypeError('fetch failed')
      },
    },
  })
  assert.match((await offline.check()).error, /无法检查更新/)
})

test('Update checks are cached, forced rechecks bypass cache, and concurrent checks share one job', async () => {
  let clock = 1000
  const { manager } = fakeManager()
  const fetch = fakeFetch()
  let started
  let release
  const startedPromise = new Promise((resolve) => {
    started = resolve
  })
  const gate = new Promise((resolve) => {
    release = resolve
  })
  let calls = 0
  const gatedFetch = async (url, init) => {
    calls++
    if (calls === 1) {
      started()
      await gate
    }
    return fetch.impl(url, init)
  }
  const updates = updater(manager, {
    fetch: { impl: gatedFetch },
    now: () => clock,
  })
  const first = updates.check()
  await startedPromise
  const second = updates.check(true)
  assert.equal(calls, 1)
  release()
  const [a, b] = await Promise.all([first, second])
  assert.equal(a.cached, false)
  assert.equal(b.cached, false)
  assert.equal(calls, 2)
  const cached = await updates.check()
  assert.equal(cached.cached, true)
  assert.equal(calls, 2)
  const forced = await updates.check(true)
  assert.equal(forced.cached, false)
  assert.equal(calls, 4)
  clock += 60000
  const refreshed = await updates.check()
  assert.equal(refreshed.cached, false)
  assert.equal(calls, 6)
})

test('Running, queued or input-waiting Bridge sessions block update before native calls', async () => {
  let busy = true
  const { manager, calls } = fakeManager()
  const updates = updater(manager, {
    hasActiveSessions: async () => busy,
  })
  await updates.check()
  await assert.rejects(
    updates.install({ version: '0.2.7', sha: SHA }),
    /正在运行、排队或等待输入/,
  )
  assert.equal(calls.install.length, 0)
  assert.equal(calls.update.length, 0)
  busy = false
  const result = await updates.install({ version: '0.2.7', sha: SHA })
  assert.equal(result.ok, true)
  assert.equal(calls.install.length, 1)
})

test('Busy state detection covers idle, running, queued and pending input', () => {
  assert.equal(bridgeSessionBusy({}), false)
  assert.equal(
    bridgeSessionBusy({ running: false, queue: [], pendingInput: [] }),
    false,
  )
  assert.equal(bridgeSessionBusy({ running: true }), true)
  assert.equal(
    bridgeSessionBusy({ running: false, queue: [{ placement: 'queued' }] }),
    true,
  )
  assert.equal(
    bridgeSessionBusy({ running: false, pendingInput: ['approval'] }),
    true,
  )
})

test('Official source, package name, stable version and full SHA are verified', async () => {
  assert.equal(officialSourceKind(OFFICIAL_SOURCE), 'unlocked')
  assert.equal(officialSourceKind(OFFICIAL_SOURCE + '#' + SHA), 'pinned')
  assert.equal(officialSourceKind('github:other/repo#' + SHA), null)
  assert.equal(officialSourceKind(OFFICIAL_SOURCE + '#short'), null)

  for (const options of [
    { name: 'other-package' },
    { repository: { url: 'https://github.com/other/repository' } },
    { version: '0.2.7-rc.1' },
  ]) {
    const { manager, calls } = fakeManager()
    const fetch = fakeFetch(options)
    const updates = updater(manager, { fetch })
    const checked = await updates.check()
    assert.equal(checked.available, false)
    assert.equal(checked.canUpdate, false)
    assert.equal(checked.sha, null)
    assert.match(checked.error, /更新信息校验失败/)
    await assert.rejects(
      updates.install({ version: '0.2.7', sha: SHA }),
      /更新目标已变化/,
    )
    assert.equal(calls.install.length, 0)
    assert.equal(calls.update.length, 0)
  }

  const badSha = fakeFetch({ sha: 'a'.repeat(39) })
  const bad = await updater(fakeManager().manager, { fetch: badSha }).check()
  assert.match(bad.error, /更新信息校验失败/)

  const old = await updater(fakeManager().manager, {
    fetch: fakeFetch({ version: '0.2.5' }),
  }).check()
  assert.equal(old.latestVersion, '0.2.5')
  assert.equal(old.available, false)
  assert.equal(old.canUpdate, false)
  assert.equal(old.sha, null)
})

test('Native update failures are reported and never treated as success', async () => {
  const { manager, calls } = fakeManager({
    source: OFFICIAL_SOURCE + '#' + SHA,
    updateResult: {
      from: '0.2.6',
      to: '0.2.7',
      step: 'install',
      result: {
        changed: false,
        application: 'failed',
        error: { code: 'operation-error', diagnostic: 'native failed' },
      },
    },
  })
  const updates = updater(manager)
  await updates.check()
  await assert.rejects(
    updates.install({ version: '0.2.7', sha: SHA }),
    /native failed/,
  )
  assert.equal(calls.update.length, 1)
  assert.equal(calls.remove.length, 0)
})
