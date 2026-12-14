import { call } from './socket.js'
import { readFileSync } from 'node:fs'
import { tools } from './tools.js'
const [action, json] = process.argv.slice(2)
try {
  if (!action || action === 'help') console.log(JSON.stringify(tools, null, 2))
  else
    console.log(
      JSON.stringify(
        await call(
          'dsh_' + action,
          JSON.parse(json === '-' ? readFileSync(0, 'utf8') : (json ?? '{}')),
        ),
        null,
        2,
      ),
    )
} catch (e) {
  console.error(e.message)
  process.exitCode = 1
}
