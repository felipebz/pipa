import { describe, expect, it } from 'vitest'
import { frames } from './__fixtures__/recordings'
import { closed, current, phasesFrom, progress, todoFrame, withContent, withStatus, type TodoPhase } from './todos'

const list = (): TodoPhase[] => [
  { name: 'Investigate', tasks: [{ content: 'Read the code', status: 'completed' }, { content: 'Find the bug', status: 'in_progress' }] },
  { name: 'Fix', tasks: [{ content: 'Patch the parser', status: 'pending' }, { content: 'Run the tests', status: 'abandoned' }] },
]

describe('todoFrame', () => {
  it('rebuilds the recorded list call by call', () => {
    let phases: TodoPhase[] = []
    const steps: string[] = []
    for (const f of frames('todos')) {
      const r = todoFrame(f)
      if (!Array.isArray(r)) continue
      phases = r
      steps.push(current(phases)?.task.content ?? (closed(phases) ? 'closed' : ''))
    }
    expect(steps).toEqual(['Read the code', 'Find the bug', 'Patch the parser', 'closed', 'closed'])
  })

  it('leaves the list alone after a failed call, and reloads after one without the list', () => {
    expect(todoFrame({ type: 'tool_execution_end', toolName: 'todo', isError: true, result: {} })).toBeUndefined()
    expect(todoFrame({ type: 'tool_execution_end', toolName: 'todo', result: {} })).toBe('reload')
    expect(todoFrame({ type: 'tool_execution_end', toolName: 'bash', result: {} })).toBeUndefined()
    expect(todoFrame({ type: 'todo_auto_clear' })).toBe('clear')
  })
})

describe('reading a list', () => {
  it('counts done tasks out of those not abandoned', () => {
    expect(progress(list())).toEqual({ done: 1, total: 3 })
    expect(current(list())).toEqual({ phase: 'Investigate', task: { content: 'Find the bug', status: 'in_progress' } })
    expect(closed(list())).toBe(false)
  })

  it('takes only well-formed phases and tasks', () => {
    expect(phasesFrom([{ name: 'A', tasks: [{ content: 'x', status: 'weird' }, { status: 'pending' }] }, 'junk'])).toEqual([
      { name: 'A', tasks: [{ content: 'x', status: 'pending' }] },
    ])
    expect(phasesFrom(undefined)).toEqual([])
  })
})

describe('editing a list', () => {
  it('closing the task in progress starts the next pending one, as omp does', () => {
    const next = withStatus(list(), 0, 1, 'completed')
    expect(next[0].tasks[1].status).toBe('completed')
    expect(next[1].tasks[0].status).toBe('in_progress')
  })

  it('reopening a task keeps the one in progress', () => {
    const next = withStatus(list(), 1, 1, 'pending')
    expect(next[1].tasks[1].status).toBe('pending')
    expect(current(next)?.task.content).toBe('Find the bug')
  })

  it('leaves the original untouched', () => {
    const original = list()
    withStatus(original, 0, 1, 'abandoned')
    expect(original).toEqual(list())
  })

  it('refuses empty text and text another task has', () => {
    expect(withContent(list(), 1, 0, '  ')).toBeUndefined()
    expect(withContent(list(), 1, 0, 'Read the code')).toBeUndefined()
    expect(withContent(list(), 1, 0, ' Patch the lexer ')?.[1].tasks[0].content).toBe('Patch the lexer')
  })
})
