export const PACKAGE_NAME = 'dsh-plugin-agent-bridge'
export const OFFICIAL_REPOSITORY = 'codez-yydd/dsh-plugin-agent-bridge'
export const OFFICIAL_SOURCE = 'github:' + OFFICIAL_REPOSITORY

const COMMIT_URL =
  'https://api.github.com/repos/' + OFFICIAL_REPOSITORY + '/commits/main'
const RAW_FILE_ROOT =
  'https://raw.githubusercontent.com/' + OFFICIAL_REPOSITORY + '/'
const FULL_SHA = /^[0-9a-f]{40}$/i
const RELEASE_VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
const CURRENT_VERSION =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/

function known(message) {
  return Object.assign(new Error(message), { updateMessage: true })
}

function checkFailure(error) {
  if (error?.name === 'TimeoutError' || error?.name === 'AbortError')
    return '更新检查超时，请稍后重试。'
  if (error?.updateMessage) return error.message
  return '无法检查更新，请检查网络后重试。'
}

function parseVersion(value) {
  if (typeof value !== 'string') return null
  const match = CURRENT_VERSION.exec(value)
  if (!match) return null
  return {
    parts: [Number(match[1]), Number(match[2]), Number(match[3])],
    prerelease: match[4] !== undefined,
  }
}

function isNewer(latest, installed) {
  if (typeof latest !== 'string' || !RELEASE_VERSION.test(latest)) return false
  const next = parseVersion(latest)
  const current = parseVersion(installed)
  if (!next || !current) return false
  for (let i = 0; i < 3; i++)
    if (next.parts[i] !== current.parts[i])
      return next.parts[i] > current.parts[i]
  return current.prerelease
}

export function officialSourceKind(source) {
  if (typeof source !== 'string') return null
  if (source.toLowerCase() === OFFICIAL_SOURCE) return 'unlocked'
  if (
    /^github:codez-yydd\/dsh-plugin-agent-bridge#[0-9a-f]{40}$/i.test(source)
  )
    return 'pinned'
  return null
}

export function bridgeSessionBusy(state) {
  return Boolean(
    state?.running ||
      state?.pendingInput?.length ||
      (Array.isArray(state?.queue) && state.queue.length),
  )
}

function officialRepository(repository) {
  let value =
    typeof repository === 'string' ? repository : repository?.url
  if (typeof value !== 'string') return false
  value = value.trim().replace(/^git\+/i, '')
  if (/^git@github\.com:/i.test(value))
    value = 'https://github.com/' + value.slice('git@github.com:'.length)
  value = value
    .replace(/\/$/, '')
    .replace(/\.git$/i, '')
    .replace(/\/$/, '')
    .toLowerCase()
  return value === 'https://github.com/' + OFFICIAL_REPOSITORY.toLowerCase()
}

async function fetchJson(fetchImpl, url, headers, signal) {
  const response = await fetchImpl(url, { headers, signal })
  if (!response?.ok) throw known('更新检查请求失败，请稍后重试。')
  try {
    return await response.json()
  } catch {
    throw known('更新信息校验失败，请稍后重试。')
  }
}

async function fetchLatest(fetchImpl, signal) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': PACKAGE_NAME,
  }
  const commit = await fetchJson(fetchImpl, COMMIT_URL, headers, signal)
  const sha = typeof commit?.sha === 'string' ? commit.sha.toLowerCase() : ''
  if (!FULL_SHA.test(sha))
    throw known('更新信息校验失败，请稍后重试。')
  const manifest = await fetchJson(
    fetchImpl,
    RAW_FILE_ROOT + sha + '/package.json',
    headers,
    signal,
  )
  if (
    manifest?.name !== PACKAGE_NAME ||
    (manifest?.repository !== undefined &&
      !officialRepository(manifest.repository)) ||
    typeof manifest?.version !== 'string' ||
    !RELEASE_VERSION.test(manifest.version)
  )
    throw known('更新信息校验失败，请稍后重试。')
  return { sha, version: manifest.version }
}

async function installedBundle(manager) {
  const bundles = await manager.listBundles({ names: [PACKAGE_NAME] })
  if (!Array.isArray(bundles))
    throw Error('plugin manager returned no bundle list')
  return bundles.find((bundle) => bundle?.name === PACKAGE_NAME) ?? null
}

function detailOf(error, application) {
  if (typeof error === 'string' && error.trim()) return error.trim().slice(0, 300)
  if (error && typeof error === 'object')
    for (const key of ['message', 'diagnostic', 'code'])
      if (typeof error[key] === 'string' && error[key].trim())
        return error[key].trim().slice(0, 300)
  if (application === 'cancelled') return '更新已取消。'
  return '原生插件管理器未能完成更新。'
}

export function createUpdater({
  getManager,
  runningVersion,
  hasActiveSessions,
  fetch: fetchImpl = globalThis.fetch,
  timeoutMs = 6000,
  cacheMs = 60000,
  now = Date.now,
}) {
  let cache = null
  let cachedAt = 0
  let verified = null
  let inFlight = null
  let installing = false

  function emptyState() {
    return {
      currentVersion: runningVersion,
      latestVersion: null,
      sha: null,
      available: false,
      canUpdate: false,
      source: null,
      reason: null,
      error: null,
      restartRequired: false,
      checkedAt: new Date(now()).toISOString(),
      cached: false,
    }
  }

  async function inspect() {
    const manager = getManager()
    let currentVersion = runningVersion
    let installedVersion = null
    let source = null
    let problem = null
    if (!manager) problem = '插件管理器不可用，无法自动更新。'
    else {
      try {
        const bundle = await installedBundle(manager)
        if (!bundle) problem = '未找到已安装的插件记录，无法自动更新。'
        else {
          if (parseVersion(bundle.version)) {
            currentVersion = bundle.version
            installedVersion = bundle.version
          } else problem = '无法读取当前插件版本，暂不能更新。'
          source = officialSourceKind(bundle.source)
          if (!problem && !source)
            problem = '当前插件来源不受支持，未启用自动更新。'
        }
      } catch {
        problem = '无法读取当前插件信息，暂不能更新。'
      }
    }
    return { manager, currentVersion, installedVersion, source, problem }
  }

  async function runCheck() {
    const info = await inspect()
    const restartRequired =
      info.installedVersion !== null &&
      info.installedVersion !== runningVersion
    let latest
    try {
      latest = await fetchLatest(
        fetchImpl,
        AbortSignal.timeout(timeoutMs),
      )
    } catch (error) {
      verified = null
      return {
        ...emptyState(),
        currentVersion: info.currentVersion,
        source: info.source,
        reason: info.problem,
        error: checkFailure(error),
        restartRequired,
        checkedAt: new Date(now()).toISOString(),
      }
    }
    const available = isNewer(latest.version, info.currentVersion)
    const canUpdate =
      available &&
      Boolean(info.manager) &&
      !info.problem &&
      Boolean(info.source)
    let reason = info.problem
    if (!reason && restartRequired)
      reason =
        '已安装 v' +
        info.installedVersion +
        '，请完全退出并重开 DSH。'
    const result = {
      ...emptyState(),
      currentVersion: info.currentVersion,
      latestVersion: latest.version,
      sha: canUpdate ? latest.sha : null,
      available,
      canUpdate,
      source: info.source,
      reason,
      error: null,
      restartRequired,
      checkedAt: new Date(now()).toISOString(),
    }
    verified = canUpdate
      ? {
          version: latest.version,
          sha: latest.sha,
          currentVersion: info.currentVersion,
          source: info.source,
        }
      : null
    return result
  }

  async function check(force = false) {
    if (installing)
      return {
        ...(cache ?? emptyState()),
        cached: true,
        busy: true,
      }
    if (!force && cache && now() - cachedAt < cacheMs)
      return { ...cache, cached: true }
    if (inFlight) return inFlight
    inFlight = runCheck()
      .then((result) => {
        cache = result
        cachedAt = now()
        return { ...result, cached: false }
      })
      .finally(() => {
        inFlight = null
      })
    return inFlight
  }

  async function install(expected) {
    if (installing) throw Error('更新正在进行，请稍候。')
    if (inFlight) throw Error('正在检查更新，请稍候。')
    const manager = getManager()
    if (!manager) throw Error('插件管理器不可用，无法更新。')
    const sha =
      typeof expected?.sha === 'string'
        ? expected.sha.toLowerCase()
        : ''
    const target = verified
    if (
      typeof expected?.version !== 'string' ||
      !FULL_SHA.test(sha) ||
      !target ||
      expected.version !== target.version ||
      sha !== target.sha
    )
      throw Error('更新目标已变化，请重新检查更新。')
    if (!cache || now() - cachedAt >= cacheMs)
      throw Error('更新信息已过期，请重新检查更新。')
    installing = true
    try {
      let bundle
      try {
        bundle = await installedBundle(manager)
      } catch {
        throw Error('无法读取当前插件信息，已取消更新。')
      }
      if (!bundle) throw Error('未找到已安装的插件记录，已取消更新。')
      if (parseVersion(bundle.version) === null)
        throw Error('无法读取当前插件版本，已取消更新。')
      if (
        bundle.version !== target.currentVersion ||
        officialSourceKind(bundle.source) !== target.source
      )
        throw Error('当前插件版本或来源已变化，请重新检查更新。')
      if (!isNewer(target.version, bundle.version))
        throw Error('目标版本不再高于当前已安装版本，请重新检查更新。')
      let active
      try {
        active = await hasActiveSessions()
      } catch {
        throw Error('无法确认 Bridge 会话状态，已取消更新。')
      }
      if (active)
        throw Error(
          '有 Bridge 会话正在运行、排队或等待输入，请结束后再更新。',
        )
      const spec = OFFICIAL_SOURCE + '#' + target.sha
      let raw
      try {
        raw =
          target.source === 'pinned'
            ? await manager.updateBundle(PACKAGE_NAME, target.version, {
                spec,
              })
            : await manager.installBundle(spec)
      } catch (error) {
        throw Error(detailOf(error))
      }
      const inner =
        raw && typeof raw === 'object' && raw.result && typeof raw.result === 'object'
          ? raw.result
          : raw
      if (
        !inner ||
        inner.error ||
        inner.changed === false ||
        !['applied', 'restart-required'].includes(inner.application)
      )
        throw Error(detailOf(inner?.error ?? raw?.error, inner?.application))
      const message =
        '更新成功：已更新至 v' +
        target.version +
        '，请完全退出并重开 DSH（完全重启）。'
      cache = {
        currentVersion: target.version,
        latestVersion: target.version,
        sha: null,
        available: false,
        canUpdate: false,
        source: target.source,
        reason: message,
        error: null,
        restartRequired: true,
        checkedAt: new Date(now()).toISOString(),
        cached: false,
      }
      cachedAt = now()
      verified = null
      return {
        ok: true,
        from: typeof raw?.from === 'string' ? raw.from : target.currentVersion,
        to: target.version,
        sha: target.sha,
        application: inner.application,
        changed: inner.changed !== false,
        restartRequired: true,
        message,
      }
    } finally {
      installing = false
    }
  }

  return { check, install }
}
