import { createInterface } from 'node:readline'
import { tools } from './tools.js'
import { call } from './socket.js'

async function respond({ id, method, params }) {
  if (id === undefined) return
  const reply = (fields) =>
    console.log(JSON.stringify({ jsonrpc: '2.0', id, ...fields }))
  let result = {}
  if (method === 'initialize') {
    const supported = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']
    result = {
      protocolVersion: supported.includes(params?.protocolVersion)
        ? params.protocolVersion
        : supported[1],
      capabilities: { tools: {} },
      serverInfo: { name: 'dsh-plugin-agent-bridge', version: '0.2.7' },
    }
  } else if (method === 'tools/list') result = { tools }
  else if (method === 'tools/call') {
    try {
      const value = await call(params.name, params.arguments)
      result = { content: [{ type: 'text', text: JSON.stringify(value) }] }
    } catch (e) {
      result = { isError: true, content: [{ type: 'text', text: e.message }] }
    }
  } else if (method !== 'ping')
    return reply({ error: { code: -32601, message: 'Unsupported method' } })
  reply({ result })
}
createInterface({ input: process.stdin }).on('line', (line) => {
  try {
    void respond(JSON.parse(line))
  } catch {
    console.error('Invalid MCP input')
  }
})
