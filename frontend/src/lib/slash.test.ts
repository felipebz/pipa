import { describe, expect, it } from 'vitest'
import { argumentHint, codeParts, completion, findCommand, matchCommands, slashList, type SlashCommand } from './slash'

const CATALOG: SlashCommand[] = [
  { name: 'session', source: 'builtin', description: 'Show session info', subcommands: [{ name: 'info', description: 'Show the session' }, { name: 'delete', description: 'Delete it' }] },
  { name: 'jobs', source: 'builtin', description: 'Show background jobs' },
  { name: 'changelog', source: 'builtin', description: 'Show what changed', aliases: ['news'] },
  { name: 'new', source: 'builtin', description: 'Start a new session' },
  { name: 'review-news', source: 'skill', description: 'Review a session' },
  { name: 'tools', source: 'builtin', description: 'List the tools' },
  { name: 'todo', source: 'builtin', description: 'Manage todos', input: { hint: '[edit|copy]' } },
]
const names = (q: string) => matchCommands(CATALOG, q).map((c) => c.name)

describe('the / list', () => {
  it('matches a name or alias by its start first, then by a part of it, then the description; an exact name leads, the catalog orders the rest', () => {
    // "new" itself, then the alias "news" of changelog, then a name holding it.
    expect(names('new')).toEqual(['new', 'changelog', 'review-news'])
    expect(names('NEW')).toEqual(['new', 'changelog', 'review-news'])
    // By the start: session; by a part: none; by the description, in the catalog's order: new, review-news.
    expect(names('sess')).toEqual(['session', 'new', 'review-news'])
    expect(names('o')).toEqual(['session', 'jobs', 'changelog', 'tools', 'todo', 'new', 'review-news'])
    expect(names('')).toEqual(CATALOG.map((c) => c.name))
    expect(names('zzz')).toEqual([])
  })

  it('finds a command by its name or alias, without case', () => {
    expect(findCommand(CATALOG, 'NEWS')?.name).toBe('changelog')
    expect(findCommand(CATALOG, 'new')?.name).toBe('new')
  })

  it('lists the commands while the name is typed, a command\'s subcommands after it and a space, nothing past that or with text before the /', () => {
    expect(slashList('/jo', CATALOG)).toMatchObject({ kind: 'commands', items: [{ name: 'jobs' }] })
    expect(slashList('/session ', CATALOG)).toMatchObject({ kind: 'subcommands', command: { name: 'session' }, items: [{ name: 'info' }, { name: 'delete' }] })
    expect(slashList('/session de', CATALOG)).toMatchObject({ kind: 'subcommands', items: [{ name: 'delete' }] })
    // A subcommand's description counts too.
    expect(slashList('/session show', CATALOG)).toMatchObject({ items: [{ name: 'info' }] })
    expect(slashList('/session info now', CATALOG)).toBeNull()
    expect(slashList('/jobs ', CATALOG)).toBeNull()
    expect(slashList('/nope ', CATALOG)).toBeNull()
    expect(slashList('/zzz', CATALOG)).toBeNull()
    expect(slashList('see /jobs', CATALOG)).toBeNull()
  })

  it('completes to the command or subcommand and a space', () => {
    expect(completion(slashList('/to', CATALOG)!, 1)).toBe('/todo ')
    expect(completion(slashList('/session d', CATALOG)!, 0)).toBe('/session delete ')
  })

  it('gives the input hint while the argument is empty, by name or alias', () => {
    expect(argumentHint('/todo ', CATALOG)).toBe('[edit|copy]')
    expect(argumentHint('/todo  ', CATALOG)).toBe('[edit|copy]')
    expect(argumentHint('/todo', CATALOG)).toBeNull()
    expect(argumentHint('/todo edit', CATALOG)).toBeNull()
    expect(argumentHint('/jobs ', CATALOG)).toBeNull()
  })
})

describe('a description in the / list', () => {
  it('shows its `code` spans as code, and nothing else as Markdown', () => {
    expect(codeParts('Reload (`keep` keeps the **cache**)')).toEqual([
      { text: 'Reload (', code: false },
      { text: 'keep', code: true },
      { text: ' keeps the **cache**)', code: false },
    ])
    expect(codeParts('a lone ` stays')).toEqual([{ text: 'a lone ` stays', code: false }])
  })
})
