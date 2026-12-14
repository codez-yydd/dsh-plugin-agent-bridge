import {
  existsSync,
  lstatSync,
  readFileSync,
  writeFileSync,
  renameSync,
  rmSync,
  linkSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'

const key = 'dsh-agent-bridge'
const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
export function hasDesktop() {
  return ['/Applications', join(homedir(), 'Applications')].some((dir) =>
    existsSync(join(dir, 'Claude.app', 'Contents', 'MacOS', 'Claude')),
  )
}

function read(file) {
  const stat = lstatSync(file, { throwIfNoEntry: false })
  if (!stat) return null
  if (!stat.isFile() || stat.nlink !== 1) throw Error('Unsupported config file')
  return readFileSync(file, 'utf8')
}

// Desktop Code mode and the default CLI share one user-level registration.
// Never send the rest of this file, or a parser error containing it, to the UI.
export function desktopClient(
  command,
  action = 'status',
  file = join(homedir(), '.claude.json'),
) {
  let raw, config
  try {
    raw = read(file)
    config = JSON.parse(raw ?? '{}')
    if (
      !object(config) ||
      ('mcpServers' in config && !object(config.mcpServers))
    )
      throw Error()
  } catch {
    if (action === 'status') return 'unknown'
    throw Error('无法安全读取 ~/.claude.json，未更改配置。')
  }
  const servers = (config.mcpServers ??= {})
  const entry = { type: 'stdio', ...command }
  const state = !Object.hasOwn(servers, key)
    ? 'absent'
    : isDeepStrictEqual(servers[key], entry)
      ? 'configured'
      : 'conflict'
  if (action === 'status') return state
  if (!command.command) throw Error('找不到 Node.js 运行环境')
  if (action === 'connect' && state === 'absent') servers[key] = entry
  else if (action === 'disconnect' && state === 'configured')
    delete servers[key]
  else throw Error('同名配置或状态已变化，请重新检测。')
  const tmp = file + '.' + randomUUID() + '.tmp'
  try {
    writeFileSync(tmp, JSON.stringify(config, null, 2) + '\n', {
      flag: 'wx',
      mode: 0o600,
    })
    if (read(file) !== raw) throw Error()
    if (raw === null) linkSync(tmp, file)
    else renameSync(tmp, file)
  } catch {
    throw Error('Claude 配置已变化或不可写，请重新检测后再试。')
  } finally {
    rmSync(tmp, { force: true })
  }
  const result = desktopClient(command, 'status', file)
  if (result !== (action === 'connect' ? 'configured' : 'absent'))
    throw Error('Claude 配置核验失败，请重新检测。')
  return result
}
