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
    'Create one desktop session per absolute cwd + stable feature key. Reopening returns existing settings. If mismatch is true, explicitly configure before sending. By default pass ONLY cwd and feature. Omit provider, model, reasoningEffort and permission unless the user explicitly requests those overrides. The host applies saved panel defaults, with local confirmation for full access.',
    { ...identity, ...selection },
    ['cwd', 'feature'],
  ),
  tool(
    'configure',
    'Change an idle Bridge session only on explicit user request. Set useDefaults=true alone to apply the saved panel defaults. Never silently downgrade after a rejected full-access prompt.',
    { sessionId: string, useDefaults: { type: 'boolean' }, ...selection },
    ['sessionId'],
  ),
  tool(
    'send',
    'Submit once to an idle Bridge session. Use a unique stable requestId per task. Retain afterSeq for wait. Never resend on timeout.',
    { sessionId: string, requestId: string, text: string },
    ['sessionId', 'requestId', 'text'],
  ),
  tool(
    'wait',
    'Read status and latest assistant output. Repeat with original afterSeq on timeout. Approvals remain in DSH.',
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
