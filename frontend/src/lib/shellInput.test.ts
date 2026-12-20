import { describe, expect, test } from 'vitest'
import { shellInput, shellMode } from './shellInput'

describe('shellInput', () => {
  test('! runs a command, !! runs it out of the context', () => {
    expect(shellInput('!git status')).toEqual({ command: 'git status', excluded: false })
    expect(shellInput('! git status ')).toEqual({ command: 'git status', excluded: false })
    expect(shellInput('!!ls -la')).toEqual({ command: 'ls -la', excluded: true })
  })

  test('a lone sigil, text without it, or one that starts with a paste is a message', () => {
    expect(shellInput('!')).toBeNull()
    expect(shellInput('!!')).toBeNull()
    expect(shellInput('!  ')).toBeNull()
    expect(shellInput('run !ls')).toBeNull()
    expect(shellInput('')).toBeNull()
    expect(shellInput('!ls', true)).toBeNull()
  })

  test('a command keeps its inner line breaks and sigils', () => {
    expect(shellInput('!echo a\necho "!b"')).toEqual({ command: 'echo a\necho "!b"', excluded: false })
    expect(shellInput('!!!ls')).toEqual({ command: '!ls', excluded: true })
  })
})

test('shellMode names what the leading ! makes of the draft', () => {
  expect(shellMode('!ls')).toBe('shell')
  expect(shellMode('  !ls')).toBe('shell')
  expect(shellMode('!')).toBe('shell')
  expect(shellMode('!!ls')).toBe('excluded')
  expect(shellMode('ls !')).toBeNull()
  expect(shellMode('')).toBeNull()
  expect(shellMode('!ls', true)).toBeNull()
})
