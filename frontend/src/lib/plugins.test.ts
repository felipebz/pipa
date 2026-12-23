import { describe, expect, test } from 'vitest'
import { installable, parseCatalog, parseInstalled, parseMarketplaces, pluginCommand, pluginWorked, searchCatalog } from './plugins'

describe('omp plugin list --json', () => {
  test('marketplace plugins first, one row per scope, then npm; a missing "enabled" is on', () => {
    const { plugins, other } = parseInstalled(
      JSON.stringify({
        npm: [{ name: '@me/tool', version: '2.1.0', enabled: false, manifest: { description: 'A tool' } }],
        marketplace: [
          { id: 'kit@market', scope: 'user', shadowedBy: 'project', entries: [{ version: '1.0.0', enabled: true }] },
          { id: 'kit@market', scope: 'project', entries: [{ version: '1.1.0', enabled: false }] },
          { id: 'bare@market', scope: 'user', entries: [{}] },
        ],
      }),
    )
    expect(other).toEqual([])
    expect(plugins.map((p) => [p.id, p.name, p.marketplace, p.scope, p.version, p.enabled, p.shadowed])).toEqual([
      ['bare@market', 'bare', 'market', 'user', '', true, false],
      ['kit@market', 'kit', 'market', 'project', '1.1.0', false, false],
      ['kit@market', 'kit', 'market', 'user', '1.0.0', true, true],
      ['@me/tool', '@me/tool', '', null, '2.1.0', false, false],
    ])
    expect(plugins[3].description).toBe('A tool')
  })

  test('nothing installed is an empty list, with nothing left over', () => {
    expect(parseInstalled('{"npm": [], "marketplace": []}\n')).toEqual({ plugins: [], other: [] })
  })

  test('what is not the list comes back whole; an odd item, beside the others', () => {
    for (const text of ['No plugins installed', '[]', '{"plugins": []}', '']) expect(parseInstalled(text)).toEqual({ plugins: [], other: [text] })
    const some = parseInstalled('{"npm": [{"name": "a"}, 7], "marketplace": [{"id": "x@m", "scope": "local"}, {"id": "noat", "scope": "user"}]}')
    expect(some.plugins.map((p) => p.id)).toEqual(['a'])
    expect(some.other).toEqual(['{"id":"x@m","scope":"local"}', '{"id":"noat","scope":"user"}', '7'])
  })
})

describe('/marketplace list', () => {
  test('names and where they come from, a folder with spaces included', () => {
    expect(parseMarketplaces('Marketplaces:\n  one  owner/repo\n  two  /home/me/my plugins')).toEqual({
      marketplaces: [
        { name: 'one', source: 'owner/repo' },
        { name: 'two', source: '/home/me/my plugins' },
      ],
      other: [],
    })
  })

  test('none configured is empty; anything else is shown', () => {
    expect(parseMarketplaces('No marketplaces configured.')).toEqual({ marketplaces: [], other: [] })
    expect(parseMarketplaces('Marketplace error: registry is broken')).toEqual({ marketplaces: [], other: ['Marketplace error: registry is broken'] })
    expect(parseMarketplaces('Marketplaces:\n  one  o/r\n(2 more)')).toEqual({ marketplaces: [{ name: 'one', source: 'o/r' }], other: ['(2 more)'] })
  })
})

describe('/marketplace discover', () => {
  test('a plugin may have no version, no description, or one of several lines', () => {
    const text = 'Available plugins:\n  - kit@1.0.0\n      A kit.\nA second line of it.\n\nAnd a last one.\n  - plain\n  - no-desc@0.2.0\n  - last\n      The last.'
    expect(parseCatalog(text)).toEqual({
      plugins: [
        { name: 'kit', version: '1.0.0', description: 'A kit.\nA second line of it.\n\nAnd a last one.' },
        { name: 'plain', version: '', description: '' },
        { name: 'no-desc', version: '0.2.0', description: '' },
        { name: 'last', version: '', description: 'The last.' },
      ],
      other: [],
    })
  })

  test('an empty marketplace, and an answer in another form', () => {
    expect(parseCatalog('No plugins available in configured marketplaces')).toEqual({ plugins: [], other: [] })
    for (const text of ['Marketplace error: Marketplace "x" not found', 'Available plugins:\n* kit 1.0.0', 'Available plugins:\n  - kit@1.0.0\nodd']) {
      expect(parseCatalog(text)).toEqual({ plugins: [], other: [text] })
    }
  })

  test('the search takes every word, in the name or the description', () => {
    const list = [
      { name: 'git-kit', version: '', description: 'Commits and reviews' },
      { name: 'lint', version: '', description: 'Reviews\nyour code' },
    ]
    const names = (q: string) => searchCatalog(list, q).map((p) => p.name)
    expect(names('  ')).toEqual(['git-kit', 'lint'])
    expect(names('REVIEWS')).toEqual(['git-kit', 'lint'])
    expect(names('review git')).toEqual(['git-kit'])
    expect(names('nothing')).toEqual([])
  })
})

test('an action names the scope of its row, and none for npm, which has none', () => {
  const p = { id: 'kit@market', scope: 'project' as const }
  expect(pluginCommand('enable', p)).toBe('/plugins enable --scope project kit@market')
  expect(pluginCommand('disable', { ...p, scope: 'user' })).toBe('/plugins disable --scope user kit@market')
  expect(pluginCommand('upgrade', p)).toBe('/marketplace upgrade --scope project kit@market')
  expect(pluginCommand('uninstall', p)).toBe('/marketplace uninstall --scope project kit@market')
  expect(pluginCommand('disable', { id: '@me/tool', scope: null })).toBe('/plugins disable @me/tool')
})

test('only the answer of the action itself says it worked', () => {
  expect(pluginWorked('install', 'Installed kit from market')).toBe(true)
  expect(pluginWorked('install', 'Marketplace error: Plugin "kit@market" is already installed. Use force option to reinstall.')).toBe(false)
  expect(pluginWorked('enable', 'Disabled kit@market')).toBe(false)
  expect(pluginWorked('remove', 'Usage: /marketplace remove <name>')).toBe(false)
})

test('a name omp would read as an option, or as two words, is not installable', () => {
  for (const ok of ['kit', 'my.kit-2']) expect(installable(ok)).toBe(true)
  for (const bad of ['--force', 'a b', 'kit\nx', '', 'kit-', 'x'.repeat(65)]) expect(installable(bad)).toBe(false)
})
