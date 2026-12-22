import { describe, expect, test } from 'vitest'
import { findModels, isRoleName, joinRole, roleNames, roleText, sharing, splitRole, startModel, switchRoles, withLevels, type ModelRow } from './modelRoles'

const OPUS = { selector: 'a/opus', name: 'Opus', thinking: ['low', 'high', 'max'] }
const NEW = { selector: 'a/opus-new', name: 'Opus New', thinking: ['low', 'high'] }
const BATCH = { selector: 'r/x/y:batch', name: 'Y (batch)', thinking: ['low'] }
const PLAIN = { selector: 'r/x/y', name: 'Y', thinking: null }
const MODELS = [OPUS, NEW, BATCH, PLAIN]

describe('the model and the level of a role', () => {
  const split = (value: unknown) => {
    const s = splitRole(value, MODELS)
    return s && [s.model.selector, s.level]
  }

  test('a selector alone, or with a level the model has', () => {
    expect(split('a/opus')).toEqual(['a/opus', ''])
    expect(split('a/opus:max')).toEqual(['a/opus', 'max'])
  })

  test('an id with ":" is the model, not a level; its own level comes after', () => {
    expect(split('r/x/y:batch')).toEqual(['r/x/y:batch', ''])
    expect(split('r/x/y:batch:low')).toEqual(['r/x/y:batch', 'low'])
    // The same id without it is another model.
    expect(split('r/x/y')).toEqual(['r/x/y', ''])
  })

  test('"auto" and "off" are levels only where the tab\'s omp shows them for the model', () => {
    expect([split('a/opus:off'), split('a/opus:auto')]).toEqual([null, null])
    const shown = withLevels(MODELS, [
      { provider: 'a', id: 'opus', thinking: ['auto', 'off', 'low', 'high'] },
      { provider: 'r', id: 'x/y:batch', thinking: ['auto', 'low'] },
      { provider: 'r', id: 'x/y' },
    ])
    const at = (value: string) => splitRole(value, shown)?.level
    expect([at('a/opus:off'), at('a/opus:auto'), at('r/x/y:batch:auto')]).toEqual(['off', 'auto', 'auto'])
    // Of the catalog's levels none is lost; a model omp shows without levels, or does not show, has the catalog's.
    expect(at('a/opus:max')).toBe('max')
    expect([at('r/x/y:batch:off'), at('r/x/y:off'), at('a/opus-new:off')]).toEqual([undefined, undefined, undefined])
  })

  test('a role of your own has a name omp takes', () => {
    expect(['review', 'my-role_2', 'A'].map(isRoleName)).toEqual([true, true, true])
    expect(['', '2x', '_x', 'a b', 'a:b', '@a', 'é', 'a.b'].some(isRoleName)).toBe(false)
  })

  test('what is not one model of the catalog is left as text', () => {
    // A level the model lacks, or any for one without levels; a model that is gone; a fallback list, a role, a pattern; nothing.
    for (const v of ['a/opus:turbo', 'a/opus-new:max', 'a/opus:', 'r/x/y:low', 'a/gone', 'a/gone:high', 'a/opus,a/opus-new', ['a/opus', 'a/opus-new'], ['a/opus'], '@slow', '*opus*', 'opus', '', null, undefined, 3]) {
      expect(split(v), JSON.stringify(v)).toBeNull()
    }
    expect(roleText(['a/opus', 'a/opus-new'])).toBe('a/opus, a/opus-new')
    expect(roleText('@slow')).toBe('@slow')
    // null is how omp unsets a role.
    expect(roleText(null)).toBe('')
  })

  test('put together again, it is the value omp takes', () => {
    expect(joinRole('r/x/y:batch', 'low')).toBe('r/x/y:batch:low')
    expect(joinRole('a/opus', '')).toBe('a/opus')
  })
})

describe('changing the model of several roles', () => {
  const ROLES = { default: 'a/opus', plan: 'a/opus:high', slow: 'a/opus:max', smol: 'r/x/y', review: ['a/opus', 'r/x/y'], vision: '@slow', task: null }

  test('those that share it are the ones on the same model, whatever the level; not a list or a role that leads to it', () => {
    expect(sharing(ROLES, 'default', MODELS)).toEqual(['plan', 'slow'])
    expect(sharing(ROLES, 'plan', MODELS)).toEqual(['default', 'slow'])
    expect(sharing(ROLES, 'smol', MODELS)).toEqual([])
    // It had no model of its own to share.
    expect(sharing(ROLES, 'vision', MODELS)).toEqual([])
    expect(sharing(ROLES, 'task', MODELS)).toEqual([])
    expect(sharing(ROLES, 'none', MODELS)).toEqual([])
  })

  test('each keeps its level; one the new model lacks goes to its default, and is told', () => {
    expect(switchRoles(ROLES, ['default', 'plan', 'slow'], NEW, MODELS)).toEqual({
      values: { default: 'a/opus-new', plan: 'a/opus-new:high', slow: 'a/opus-new' },
      lost: [{ role: 'slow', level: 'max' }],
    })
    expect(switchRoles(ROLES, ['plan'], PLAIN, MODELS)).toEqual({ values: { plan: 'r/x/y' }, lost: [{ role: 'plan', level: 'high' }] })
  })

  test('a value that was only text gives way to the model alone', () => {
    expect(switchRoles(ROLES, ['review', 'vision', 'task'], NEW, MODELS)).toEqual({ values: { review: 'a/opus-new', vision: 'a/opus-new', task: 'a/opus-new' }, lost: [] })
  })
})

test('the default comes first, there even when nothing sets it; each role once', () => {
  expect(roleNames(['slow', 'default', 'plan'], ['smol', 'plan'])).toEqual(['default', 'plan', 'slow', 'smol'])
  expect(roleNames([])).toEqual(['default'])
})

test('the search takes every word, in the name or the selector', () => {
  const found = (q: string) => findModels(MODELS, q).map((m) => m.selector)
  expect(found('opus new')).toEqual(['a/opus-new'])
  expect(found('R/ batch')).toEqual(['r/x/y:batch'])
  expect(found(' ')).toHaveLength(4)
  expect(found('nope')).toEqual([])
})

describe('the model new conversations start with', () => {
  const row = (id: string, over: Partial<ModelRow> = {}): ModelRow => ({ provider: 'a', id, name: id.toUpperCase(), thinking: ['auto', 'low', 'high'], ...over })
  const ROWS = [row('one', { roles: [{ role: 'default' }] }), row('two')]
  const from = (profile: Record<string, unknown>, project: Record<string, unknown> = {}, rows = ROWS) => startModel({ profile, project } as never, rows)

  test('is the one configured, by its name, with or without a level', () => {
    expect(from({ default: 'a/two:high' })).toEqual({ selector: 'a/two', name: 'TWO', project: false, auto: false })
  })

  test('is the project\'s where it sets one; a null there leaves it to the profile', () => {
    expect(from({ default: 'a/one' }, { default: 'a/two' })).toMatchObject({ selector: 'a/two', project: true })
    expect(from({ default: 'a/one' }, { default: null, smol: 'a/two' })).toMatchObject({ selector: 'a/one', project: false })
  })

  test('is what omp shows for the default when the value alone does not say: a list to fall back on, or none', () => {
    expect(from({ default: 'x/gone,a/one' })).toMatchObject({ selector: 'a/one', auto: false })
    expect(from({})).toMatchObject({ selector: 'a/one', auto: true })
  })

  test('is the text itself when omp shows none, and not known before it starts when nothing is set', () => {
    expect(from({ default: 'x/gone' }, {}, [row('two')])).toEqual({ selector: 'x/gone', name: 'x/gone', project: false, auto: false })
    expect(from({}, {}, [row('two')])).toEqual({ selector: '', name: '', project: false, auto: true })
  })
})
