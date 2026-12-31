import { describe, expect, test } from 'vitest'
import { applyEvent, fromHistory, keepTail, newTranscript, settle, type Msg, type ToolRun, type Transcript } from './transcript'
import { frames, history, names, recording, type Line } from './__fixtures__/recordings'
import { typedPrompt } from './typedPrompt'

// What tools/fakemodel streams.
const MARKDOWN =
  'Sure! Here is a quick summary.\n\n## What I would do\n\n' +
  '1. Read `main.go` to understand the startup.\n' +
  '2. Split the **transport** layer from the *presentation* layer.\n' +
  '3. Write tests for the parser.\n\n' +
  '```go\nfunc main() {\n\tfmt.Println("hello, omp")\n}\n```\n\n' +
  '| Step | Status |\n|---|---|\n| Parser | done |\n| UI | in progress |\n\n' +
  '> Tip: press `Ctrl+K` to open the command palette.'
const THINKING = 'The user wants a plan. I should look at the entry point first, then suggest splitting the layers.'

interface Block {
  type: string
  text?: string
  thinking?: string
  id?: string
  name?: string
  arguments?: Record<string, unknown>
  partialJson?: string
  mimeType?: string
  data?: string
}

const blocks = (m: Msg): Block[] => (Array.isArray(m.content) ? m.content : [])
const textOf = (m: Msg) =>
  typeof m.content === 'string'
    ? m.content
    : blocks(m)
        .filter((b) => b.type === 'text')
        .map((b) => b.text)
        .join('')
const roles = (t: Transcript) => t.messages.map((m) => m.role)
const tool = (t: Transcript, name: string): ToolRun => {
  const runs = Object.values(t.tools).filter((r) => r.name === name)
  expect(runs).toHaveLength(1)
  return runs[0]
}
const resultText = (r: ToolRun) => (r.result?.content ?? []).map((b: Block) => b.text).join('')

/**
 * Applies a recording's frames as TabState does, including its settle() after
 * the abort response.
 */
function replay(name: string): Transcript {
  const t = newTranscript()
  for (const l of recording(name)) {
    if (!l.pipa) applyEvent(t, l)
    else if (l.pipa === 'response' && l.command === 'abort_and_restore_queue') settle(t)
  }
  return t
}

describe('live replay', () => {
  test('markdown reply with reasoning', () => {
    const t = replay('markdown')
    expect(roles(t)).toEqual(['user', 'assistant'])
    expect(textOf(t.messages[0])).toBe('Think about how to organize the project')
    const reply = t.messages[1]
    expect(reply.streaming).toBe(false)
    expect(reply.stopReason).toBe('stop')
    expect(reply.model).toBe('fake-model')
    expect(blocks(reply).map((b) => b.type)).toEqual(['thinking', 'text'])
    expect(blocks(reply)[0].thinking).toBe(THINKING)
    expect(textOf(reply)).toBe(MARKDOWN)
    expect(t.tools).toEqual({})
  })

  test('bash tool with output', () => {
    const t = replay('bash')
    expect(roles(t)).toEqual(['user', 'assistant', 'toolResult', 'assistant'])
    const call = blocks(t.messages[1]).find((b) => b.type === 'toolCall')
    expect(call).toMatchObject({ name: 'bash', arguments: { command: 'echo hello world && ls' } })
    const run = tool(t, 'bash')
    expect(run.id).toBe(call?.id)
    expect(run.status).toBe('done')
    expect(run.args).toEqual({ command: 'echo hello world && ls' })
    expect(resultText(run)).toBe('hello world\nhello.go\n')
    expect(run.partial).toBeUndefined()
    expect(textOf(t.messages[3])).toBe('Done. The tool replied:\n\n```\nhello world\nhello.go\n```')
  })

  test('write then edit, with the diff', () => {
    const t = replay('write-edit')
    expect(roles(t)).toEqual(['user', 'assistant', 'toolResult', 'assistant', 'user', 'assistant', 'toolResult', 'assistant'])
    const write = tool(t, 'write')
    expect(write.status).toBe('done')
    expect(write.args).toMatchObject({ path: 'hello.go' })
    expect(write.result?.details?.resolvedPath).toBe('/work/proj/hello.go')
    const edit = tool(t, 'edit')
    expect(edit.status).toBe('done')
    expect(edit.result?.details?.diff).toBe(' 2|\n 3|func hello() string {\n-4|\treturn "hello"\n+4|\treturn "hello, world"\n 5|}')
    expect(edit.result?.details?.path).toBe('/work/proj/hello.go')
  })

  test('ask answered from the UI', () => {
    const t = replay('ask')
    const run = tool(t, 'ask')
    expect(run.status).toBe('done')
    expect(run.args?.questions?.[0]?.question).toBe('Which database should we use?')
    expect(run.result?.details?.answers).toBeDefined()
    expect(resultText(run)).toContain('"db": "Postgres"')
  })

  test('tool run after an approval', () => {
    const t = replay('approval')
    const run = tool(t, 'bash')
    expect(run.status).toBe('done')
    expect(resultText(run)).toBe('approved\n')
  })

  test('task tool with subagents', () => {
    const t = replay('subagents')
    expect(roles(t)).toEqual(['user', 'assistant', 'toolResult', 'assistant', 'custom', 'assistant'])
    const run = tool(t, 'task')
    expect(run.status).toBe('done')
    expect(run.args?.tasks?.map((x: { name: string }) => x.name)).toEqual(['MapRoutes', 'ReviewTests'])
    expect(t.messages[4].customType).toBe('async-result')
    expect(textOf(t.messages[5])).toBe(MARKDOWN)
  })

  test('abort while subagents run', () => {
    const t = replay('subagents-abort')
    expect(t.messages.every((m) => !m.streaming)).toBe(true)
    expect(Object.values(t.tools).every((r) => r.status === 'done')).toBe(true)
    // The background subagents finish after the abort and their result still arrives.
    expect(t.messages.at(-1)?.customType).toBe('async-result')
  })

  test('abort mid-reply with a queued follow-up', () => {
    const t = replay('queue-abort')
    expect(roles(t)).toEqual(['user', 'assistant'])
    const reply = t.messages[1]
    expect(reply.streaming).toBe(false)
    expect(reply.stopReason).toBe('aborted')
    const partial = textOf(reply)
    expect(partial.length).toBeGreaterThan(0)
    expect(MARKDOWN.startsWith(partial)).toBe(true)
    expect(partial).not.toBe(MARKDOWN)
    // The queued message went back to the editor, not into the conversation.
    expect(t.messages.some((m) => textOf(m).includes('then summarize'))).toBe(false)
  })

  test('user messages with images, with and without text', () => {
    const t = replay('image')
    expect(roles(t)).toEqual(['user', 'assistant', 'user', 'assistant'])
    const [withText, , alone] = t.messages
    expect(blocks(withText).map((b) => b.type)).toEqual(['text', 'image'])
    expect(textOf(withText)).toBe('what is this?')
    expect(textOf(alone)).toBe('')
    for (const m of [withText, alone]) {
      const img = blocks(m).find((b) => b.type === 'image')
      // omp normalizes what it gets (here to WebP) and echoes the result.
      expect(img?.mimeType).toBe('image/webp')
      expect(img?.data?.length).toBeGreaterThan(100)
    }
    expect(textOf(t.messages[1])).toBe('I got 1 image(s). what is this?')
    expect(textOf(t.messages[3])).toBe('I got 1 image(s).')
  })
})

describe('fromHistory', () => {
  test('reopened write/edit matches the live conversation', () => {
    const live = replay('write-edit')
    const t = fromHistory(history('reopen-edit'))
    expect(roles(t)).toEqual(roles(live))
    expect(t.messages.map(textOf)).toEqual(live.messages.map(textOf))
    expect(t.messages.every((m) => !m.streaming)).toBe(true)
    const edit = tool(t, 'edit')
    expect(edit.status).toBe('done')
    expect(edit.args).toEqual(tool(live, 'edit').args)
    expect(edit.result?.details?.diff).toBe(tool(live, 'edit').result?.details?.diff)
    expect(tool(t, 'write').status).toBe('done')
  })

  test('reopened subagent conversation', () => {
    const t = fromHistory(history('reopen-subagents'))
    expect(roles(t)).toEqual(['user', 'assistant', 'toolResult', 'assistant', 'custom', 'assistant'])
    expect(tool(t, 'task').status).toBe('done')
    expect(textOf(t.messages[5])).toBe(MARKDOWN)
  })

  test('reopened conversation with images shows the same images', () => {
    const live = replay('image')
    const t = fromHistory(history('reopen-image'))
    expect(roles(t)).toEqual(roles(live))
    const images = (tr: Transcript) => tr.messages.flatMap((m) => blocks(m).filter((b) => b.type === 'image'))
    expect(images(t)).toHaveLength(2)
    expect(images(t)).toEqual(images(live))
  })
})

test('subagent transcript built from full snapshots', () => {
  const byAgent = new Map<string, Transcript>()
  for (const f of frames('subagents')) {
    if (f.type !== 'subagent_event' || !f.payload) continue
    const t = byAgent.get(f.payload.id) ?? newTranscript()
    byAgent.set(f.payload.id, t)
    applyEvent(t, f.payload.event, true)
  }
  expect([...byAgent.keys()].sort()).toEqual(['MapRoutes', 'ReviewTests'])
  for (const [id, task] of [
    ['MapRoutes', "List the project's HTTP routes."],
    ['ReviewTests', 'Review the test coverage.'],
  ]) {
    const t = byAgent.get(id)!
    expect(roles(t)).toEqual(['user', 'assistant'])
    expect(textOf(t.messages[0])).toContain(task)
    expect(textOf(t.messages[1])).toBe(MARKDOWN)
    expect(t.messages.some((m) => m.streaming)).toBe(false)
  }
})

describe('keepTail', () => {
  const msg = (role: string, text: string, timestamp: number) => ({ role, content: [{ type: 'text', text }], timestamp })
  const old = [msg('user', 'one', 1), msg('assistant', 'first', 2), msg('user', 'two', 3), msg('assistant', 'half', 4)]
  const texts = (t: Transcript) => t.messages.map((m) => (m.content as { text: string }[])[0].text)

  test.each([
    ['the reply left out', old.slice(0, 3), ['one', 'first', 'two', 'half']],
    ['the whole last turn left out', old.slice(0, 2), ['one', 'first', 'two', 'half']],
    ['all of it there', old, ['one', 'first', 'two', 'half']],
    ['a new, empty session', [], ['two', 'half']],
    ['nothing in common', [msg('user', 'summary', 9)], ['summary', 'two', 'half']],
  ])('%s', (_, saved, want) => {
    const t = fromHistory(saved)
    keepTail(t, fromHistory(old))
    expect(texts(t)).toEqual(want)
    expect(t.messages.map((m) => t.index[m.key])).toEqual(want.map((_, i) => i))
  })
})

describe('incremental streaming stays consistent', () => {
  function check(msg: Msg, finalContent: unknown, ended: Set<number>, where: string) {
    const final: Block[] = Array.isArray(finalContent) ? finalContent : []
    const cur = blocks(msg)
    expect(cur.length, where).toBeLessThanOrEqual(final.length)
    cur.forEach((b, i) => {
      if (!b) return
      const f = final[i]
      if (b.type === 'text') expect(f.text?.startsWith(b.text ?? ''), `${where}: text ${i} is not a prefix`).toBe(true)
      if (b.type === 'thinking') expect(f.thinking?.startsWith(b.thinking ?? ''), `${where}: thinking ${i} is not a prefix`).toBe(true)
      if (b.type === 'toolCall' && ended.has(i)) expect(b.arguments, `${where}: tool call ${i} lost its arguments`).toEqual(f.arguments)
    })
  }

  test.each(names)('%s', (name) => {
    const events = frames(name)
    const end = new Map<string, unknown>()
    // A prompt shows as it was typed, not as omp made it of a command.
    const shown = (m: Line['message']) => (m?.role === 'user' && Array.isArray(m.content) ? m.content.map((b: Block) => (b.type === 'text' ? { ...b, text: typedPrompt(b.text ?? '') } : b)) : m?.content)
    for (const e of events) if (e.type === 'message_end' && e.messageId) end.set(e.messageId, shown(e.message))
    const t = newTranscript()
    const ended = new Map<string, Set<number>>()
    events.forEach((e, n) => {
      applyEvent(t, e)
      const id = e.messageId
      if (!id || !end.has(id) || (e.type !== 'message_update' && e.type !== 'message_end')) return
      const ev = e.assistantMessageEvent
      const done = ended.get(id) ?? new Set<number>()
      if (ev?.type === 'toolcall_end') done.add(ev.contentIndex ?? 0)
      ended.set(id, done)
      const msg = t.messages[t.index[id]]
      check(msg, end.get(id), done, `${name} frame ${n} (${ev?.type ?? e.type})`)
      if (e.type === 'message_end') {
        expect(msg.streaming).toBe(false)
        // A message without content (fileMention) has an empty one.
        expect(msg.content).toEqual(end.get(id) ?? [])
      }
    })
  })

  test.each(names.filter((n) => frames(n).some((f) => f.type === 'subagent_event')))('%s subagents', (name) => {
    const per = new Map<string, Line[]>()
    for (const f of frames(name)) {
      if (f.type !== 'subagent_event' || !f.payload?.event) continue
      per.set(f.payload.id, [...(per.get(f.payload.id) ?? []), f.payload.event])
    }
    for (const [id, events] of per) {
      const t = newTranscript()
      let final: unknown
      events.forEach((e, n) => {
        // Subagent events carry no messageId: pair each message with its own message_end.
        if (e.type === 'message_start') final = events.slice(n).find((x) => x.type === 'message_end')?.message?.content
        const key = e.type === 'message_end' ? t.current : null
        applyEvent(t, e, true)
        const at = key ?? t.current
        if ((e.type === 'message_update' || e.type === 'message_end') && at !== null) {
          check(t.messages[t.index[at]], final, new Set(), `${name}/${id} event ${n} (${e.type})`)
        }
      })
      expect(t.messages.every((m) => !m.streaming), `${name}/${id}`).toBe(true)
    }
  })
})
