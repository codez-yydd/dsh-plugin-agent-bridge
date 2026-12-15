import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'

test('settings and an external client reach the same profile over IPC', async (t) => {
  const dir = mkdtempSync(
    join(process.platform === 'darwin' ? '/tmp' : tmpdir(), 'bridge ipc-'),
  )
  const original = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  t.after(() => {
    if (original === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = original
    rmSync(dir, { recursive: true, force: true })
  })
  const { serve, call } = await import('./socket.js')
  const close = serve(({ name }) => {
    if (name === 'bad') throw Error('invalid request')
    return { name }
  })
  try {
    const cli = fileURLToPath(new URL('./cli.js', import.meta.url))
    const [catalog, list, child] = await Promise.all([
      call('dsh_catalog'),
      call('dsh_list'),
      promisify(execFile)(process.execPath, [cli, 'catalog']),
    ])
    assert.deepEqual(catalog, { name: 'dsh_catalog' })
    assert.deepEqual(list, { name: 'dsh_list' })
    assert.deepEqual(JSON.parse(child.stdout), catalog)
    await assert.rejects(call('bad'), /invalid request/)
  } finally {
    close()
  }
})
