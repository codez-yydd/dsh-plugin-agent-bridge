import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'
import net from 'node:net'
import { mkdirSync, chmodSync, unlinkSync } from 'node:fs'
export const home = join(
  process.env.DSH_HOME || join(homedir(), '.dsh'),
  'dsh-agent-bridge',
)
const windows = process.platform === 'win32'
// Node uses named pipes for IPC on Windows. Keep separate DSH profiles isolated.
const path = windows
  ? '\\\\.\\pipe\\dsh-agent-bridge-' +
    createHash('sha256').update(home.toLowerCase()).digest('hex')
  : join(home, 'dsh-agent-bridge.sock')
export function serve(handler) {
  mkdirSync(home, { recursive: true, mode: 0o700 })
  if (!windows) chmodSync(home, 0o700)
  const server = net.createServer((socket) => {
    socket.setTimeout(55000, () => socket.destroy())
    socket.on('error', () => socket.destroy())
    let input = ''
    socket.setEncoding('utf8')
    socket.on('data', function read(chunk) {
      input += chunk
      if (input.length > 500000) return socket.destroy()
      if (!input.includes('\n')) return
      socket.off('data', read)
      Promise.resolve()
        .then(() => handler(JSON.parse(input)))
        .then((result) => socket.end(JSON.stringify({ result })))
        .catch((e) => socket.end(JSON.stringify({ error: e.message })))
    })
  })
  server.on('error', (err) => {
    if (windows || err.code !== 'EADDRINUSE')
      return console.error('dsh-plugin-agent-bridge:', err.message)
    const probe = net.connect(path, () => probe.end())
    probe.on('error', (e) => {
      if (e.code === 'ECONNREFUSED') {
        try {
          unlinkSync(path)
        } catch {
          return
        }
        server.listen(path)
      }
    })
  })
  server.listen(path)
  return () => server.close()
}
export function call(name, args = {}) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(path, () =>
      socket.write(JSON.stringify({ name, args }) + '\n'),
    )
    let input = ''
    socket.setEncoding('utf8')
    socket.setTimeout(52000, () =>
      socket.destroy(Error('Timeout. Check status before retrying.')),
    )
    socket
      .on('error', reject)
      .on('data', (s) => (input += s))
      .on('end', () => {
        try {
          const r = JSON.parse(input)
          if (r.error) throw Error(r.error)
          resolve(r.result)
        } catch (e) {
          reject(e)
        }
      })
  })
}
