import test from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  statSync,
  rmSync,
  linkSync,
  symlinkSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { desktopClient } from './claude-desktop.js'

const command = {
  command: '/bin/node',
  args: ['/path with spaces/mcp.js'],
  env: { DSH_HOME: '/test' },
}
function config(t, initial) {
  const dir = mkdtempSync(join(tmpdir(), 'bridge-config-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, '.claude.json')
  if (initial) writeFileSync(path, initial)
  return {
    path,
    read: () => readFileSync(path, 'utf8'),
    run: (action) => desktopClient(command, action, path),
  }
}
test('Desktop can register without CLI and create a private config', (t) => {
  const { run, path, read } = config(t)
  assert.equal(run(), 'absent')
  assert.equal(run('connect'), 'configured')
  if (process.platform !== 'win32')
    assert.equal(statSync(path).mode & 0o777, 0o600)
  assert.deepEqual(JSON.parse(read()).mcpServers['dsh-agent-bridge'], {
    type: 'stdio',
    ...command,
  })
  assert.equal(run('disconnect'), 'absent')
})
test('Existing preferences, other servers and intervening edits survive', (t) => {
  const initial = {
    mcpServers: { other: { command: 'other' } },
    preferences: { language: 'zh' },
  }
  const { run, path, read } = config(t, JSON.stringify(initial))
  run('connect')
  const change = { ...JSON.parse(read()), newPreference: true }
  writeFileSync(path, JSON.stringify(change))
  run('disconnect')
  assert.deepEqual(JSON.parse(read()), { ...initial, newPreference: true })
})
test('Do not overwrite or delete a conflicting registration', (t) => {
  const raw = JSON.stringify({
    mcpServers: {
      'dsh-agent-bridge': {
        type: 'stdio',
        ...command,
        args: [...command.args, '--other'],
      },
    },
  })
  const { run, read } = config(t, raw)
  assert.equal(run(), 'conflict')
  for (const op of ['connect', 'disconnect']) assert.throws(() => run(op))
  assert.equal(read(), raw)
})
test('Invalid and linked files are left alone', (t) => {
  for (const raw of ['{', 'null', '{"mcpServers":[]}', '{"mcpServers":null}']) {
    const { run, read } = config(t, raw)
    assert.equal(run(), 'unknown')
    assert.throws(() => run('connect'))
    assert.equal(read(), raw)
  }
  const { run, path } = config(t)
  if (process.platform === 'win32') {
    writeFileSync(path + '.original', '{}')
    linkSync(path + '.original', path)
  } else symlinkSync('missing', path)
  assert.throws(() => run('connect'))
})
