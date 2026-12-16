import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { Script } from 'node:vm'

const read = (name) =>
  readFileSync(fileURLToPath(new URL('./' + name, import.meta.url)), 'utf8')

test('Package, client, host settings and MCP versions are synchronized', () => {
  const pkg = JSON.parse(read('package.json'))
  assert.equal(pkg.version, '0.2.6')
  assert.ok(pkg.files.includes('permissions.js'))
  assert.ok(pkg.files.includes('updates.js'))
  assert.match(
    read('client.js'),
    new RegExp("const uiVersion = '" + pkg.version + "'"),
  )
  assert.match(
    read('setup.js'),
    new RegExp("version: '" + pkg.version + "'"),
  )
  assert.match(read('mcp.js'), new RegExp("version: '" + pkg.version + "'"))
  assert.match(read('README.md'), new RegExp(pkg.version.replace(/\./g, '\\.')))
  assert.match(read('USAGE.md'), new RegExp(pkg.version.replace(/\./g, '\\.')))
})

test('The browser client bundle parses as plain JavaScript', () => {
  assert.doesNotThrow(() => new Script(read('client.js')))
})

test('All panel dropdowns use the theme-aware custom listbox', () => {
  const source = read('client.js')
  assert.doesNotMatch(source, /\bCanvas(?:Text)?\b/)
  assert.doesNotMatch(source, /h\('select'|h\('option'|<select\b/)
  for (const token of [
    '--dsw-alias-bg-base',
    '--dsw-alias-bg-overlay',
    '--dsw-alias-label-primary',
    '--dsw-alias-border-l2',
    '--dsw-alias-brand-primary',
  ])
    assert.ok(source.includes(token), 'missing theme token ' + token)
  assert.match(source, /role: 'combobox'/)
  assert.match(source, /role: 'listbox'/)
  assert.match(source, /role: 'option'/)
  assert.match(source, /htmlFor: id/)
  assert.match(source, /'aria-expanded'/)
  assert.match(source, /'aria-activedescendant'/)
  assert.match(source, /'aria-selected'/)
  assert.match(source, /'ArrowDown'/)
  assert.match(source, /'ArrowUp'/)
  assert.match(source, /'Home'/)
  assert.match(source, /'End'/)
  assert.match(source, /'Escape'/)
  assert.match(source, /'Tab'/)
  assert.match(source, /overflowY: 'auto'/)
  assert.match(source, /overflowWrap: 'anywhere'/)
  assert.match(source, /cursor: disabled \? 'not-allowed' : 'pointer'/)
  assert.match(source, /getBoundingClientRect\(\)/)
  assert.match(source, /window\.innerHeight/)
  assert.match(source, /placement === 'up'/)
  assert.match(source, /maxHeight/)
  assert.match(source, /addEventListener\('scroll', placeMenu, true\)/)
  assert.match(source, /theme\.selected/)
  assert.match(source, /theme\.hover/)
})

test('The settings panel checks updates in the background and requires confirmation', () => {
  const source = read('client.js')
  assert.match(source, /action: 'updateCheck'/)
  assert.match(source, /action: 'updateInstall'/)
  assert.match(source, /void checkUpdate\(\)/)
  assert.match(source, /force: force === true/)
  assert.match(source, /确认更新到 v/)
  assert.match(source, /发现新版本 v/)
  assert.match(source, /完全重启/)
  assert.match(source, /完全退出并重开 DSH/)
  assert.match(source, /更新失败：/)
  assert.match(source, /role: 'alert'/)
})
