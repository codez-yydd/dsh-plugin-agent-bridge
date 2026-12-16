const string = { type: 'string', minLength: 1 }
const number = (minimum, maximum) => ({ type: 'integer', minimum, maximum })
const selection = {
  provider: string,
  model: string,
  reasoningEffort: string,
  permission: {
    enum: ['read-only', 'workspace-write', 'danger-full-access'],
    type: 'string',
  },
}
const identity = { cwd: string, feature: string }
const tool = (name, description, properties, required = []) => ({
  name: 'dsh_' + name,
  description,
  inputSchema: {
    type: 'object',
    properties,
    required,
    additionalProperties: false,
  },
})
export const tools = [
  tool(
    'catalog',
    'Read default (effective Bridge settings including permission), desktopDefault (DSH only), and available models, efforts and permissions.',
    {
      provider: string,
    },
  ),
  tool(
    'list',
    'List Bridge features and their session IDs. Optional absolute project directory.',
    { cwd: string },
  ),
  tool(
    'open',
    'Create one desktop session per absolute cwd + stable feature key. If the directory is not a registered workspace, the host creates a same-name workspace first and resumes an ungrouped Bridge session there instead of creating a duplicate workspace. Reopening returns existing settings. If mismatch is true, explicitly configure before sending. By default pass ONLY cwd and feature. Omit provider, model, reasoningEffort and permission unless the user explicitly requests those overrides. The host applies saved panel defaults. On Windows, saved defaults or an explicit permission (read-only, workspace-write, danger-full-access) apply directly to the new session; on macOS, elevation to full access requires local confirmation. Permissions must be among the presets DSH actually exposes.',
    { ...identity, ...selection },
    ['cwd', 'feature'],
  ),
  tool(
    'configure',
    'Change an idle Bridge session only on explicit user request. Set useDefaults=true alone to apply the saved panel defaults. On Windows, an explicit permission including full access switches the idle session directly. On macOS, elevation to full access requires local confirmation and a successful downgrade revokes that confirmation. Never changes a running session and never silently downgrades after a failed confirmation.',
    { sessionId: string, useDefaults: { type: 'boolean' }, ...selection },
    ['sessionId'],
  ),
  tool(
    'send',
    'Send one instruction to a ready Bridge session. Omit mode only to keep the legacy idle-only queue behavior. Explicit mode="queue" appends a follow-up turn without cancelling current work. Explicit mode="steer" gives real-time guidance at the next step of a running turn and requires a running session. Explicit mode="interrupt" is only for an explicit user request to stop current work and send a new message in the same session: it cancels the active turn without clearing DSH preserved pending work, refuses when approval or a question is pending, waits until the session stops (already idle sends directly without cancelling), then appends the new message as queue work. It never clears queued work; if stopping times out or needs input it returns accepted=false with cancelled, timedOut and reason and sends nothing. The ordinary queue and steer modes never cancel. accepted=true means DSH admitted the input, not that it was read, applied or completed. Use a unique stable requestId per instruction and retain afterSeq for dsh_wait. Retries with the same text and mode return the original receipt, including after an interrupt timeout, and never cancel or send again; a new instruction needs a new ID. A rejected or timed-out call may still have been admitted: check dsh_wait/desktop before using a new ID.',
    {
      sessionId: string,
      requestId: string,
      text: string,
      mode: { type: 'string', enum: ['queue', 'steer', 'interrupt'] },
    },
    ['sessionId', 'requestId', 'text'],
  ),
  tool(
    'wait',
    'Wait without cancelling work and read the newest assistant output after afterSeq. Repeat with the original afterSeq on timeout. input-required means an approval or question must be handled in DSH. idle means the agent is quiescent, not that a queued/steering input was consumed or that the requested work is verified; check queued and steering are 0 and inspect the answer and changes before reporting completion.',
    {
      sessionId: string,
      afterSeq: number(0, Number.MAX_SAFE_INTEGER),
      seconds: number(1, 40),
    },
    ['sessionId'],
  ),
]
export function validate(name, args) {
  const schema = tools.find((t) => t.name === name)?.inputSchema
  if (!schema || !args || typeof args !== 'object' || Array.isArray(args))
    throw Error('Invalid call')
  for (const k of schema.required)
    if (!Object.hasOwn(args, k)) throw Error('Missing ' + k)
  for (const [k, v] of Object.entries(args)) {
    const p = schema.properties[k]
    if (
      !Object.hasOwn(schema.properties, k) ||
      (p.type === 'boolean'
        ? typeof v !== 'boolean'
        : p.type === 'string'
          ? typeof v !== 'string' || !v.trim()
          : !Number.isSafeInteger(v) || v < p.minimum || v > p.maximum) ||
      (p.enum && !p.enum.includes(v))
    )
      throw Error('Invalid ' + k)
  }
}
