// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from 'vitest'

vi.mock('./i18n.svelte', () => ({ t: (key: string) => key }))

import { addOtherInputs, collectForm, formMarkup } from './form'

afterEach(() => {
  document.body.innerHTML = ''
})

/** The form as Dialogs shows it. The <hr> first: DOMPurify under happy-dom drops the tag of the
 * first element it sees, which WebKit does not. */
function show(html: string) {
  const form = document.createElement('form')
  form.innerHTML = formMarkup(`<hr>${html}`)
  document.body.append(form)
  addOtherInputs(form)
  return form
}
const radios = (form: HTMLElement) => Array.from(form.querySelectorAll<HTMLInputElement>('input[type=radio]'))
function choose(input: HTMLInputElement) {
  input.checked = true
  input.dispatchEvent(new Event('change', { bubbles: true }))
}

// An ask the agent sent, its text replaced: one question of three radios named `append`, a
// name WebKit's DOMPurify dropped because `document.append` exists, so none of the three was
// tied to the others and no "Other" box came; the option with <code> broke into columns.
const ASKED =
  '<form>\n<p>What the survey found:</p>\n<ul>\n<li>No <code>flag</code> turns it on.</li>\n</ul>\n' +
  '<fieldset>\n<legend>How to handle the file?</legend>\n' +
  '<label><input type="radio" name="append" value="skip_if_file" checked> Turn it on only when there is no file.</label>\n' +
  '<label><input type="radio" name="append" value="merge"> Pass a temporary file with <code>@&lt;the file&gt;</code> and the text, keeping its imports.</label>\n' +
  '<label><input type="radio" name="append" value="stop"> Stop here, no code.</label>\n' +
  '</fieldset>\n</form>'

describe('the choices of a question are one group, whatever names the model gave them', () => {
  test('the ask that broke: one question, the last pick wins, with "Other"', () => {
    const form = show(ASKED)
    const [skip, merge, stop] = radios(form)
    expect(new Set([skip.name, merge.name, stop.name]).size).toBe(1)
    choose(merge)
    expect([skip.checked, merge.checked, stop.checked]).toEqual([false, true, false])
    expect(collectForm(form)).toEqual({ append: 'merge' })
    const other = form.querySelector<HTMLInputElement>('input.other')!
    other.value = 'something else'
    other.dispatchEvent(new Event('input'))
    expect(radios(form).some((r) => r.checked)).toBe(false)
    expect(collectForm(form)).toEqual({ append: 'something else' })
  })

  test('a name that is also a form property never shadows the form it lands in', () => {
    const form = show('<fieldset><label><input type="radio" name="submit" value="a"> A</label><label><input type="radio" name="submit" value="b"> B</label></fieldset>')
    expect(typeof form.submit).toBe('function')
    choose(radios(form)[1])
    expect(collectForm(form)).toEqual({ submit: 'b' })
  })

  test('radios without a name are one question, answered under the empty name omp gives them', () => {
    const form = show('<p>Pick one</p><label><input type="radio" value="a"> A</label><label><input type="radio" value="b"> B</label>')
    const [a, b] = radios(form)
    choose(a)
    choose(b)
    expect(a.checked).toBe(false)
    expect(form.querySelector('input.other')).not.toBeNull()
    expect(collectForm(form)).toEqual({ '': 'b' })
  })

  test('radios of one block each with a name of their own are one question; the pick answers its own name', () => {
    const form = show(
      '<fieldset><legend>Store</legend><label><input type="radio" name="sqlite" value="yes"> SQLite</label>' +
        '<label><input type="radio" name="redis" value="yes"> Redis</label></fieldset>',
    )
    const [sqlite, redis] = radios(form)
    choose(sqlite)
    choose(redis)
    expect(sqlite.checked).toBe(false)
    // Each name is a field of one option to omp, which takes no "Other" for it.
    expect(form.querySelector('input.other')).toBeNull()
    expect(collectForm(form)).toEqual({ redis: 'yes' })
  })

  test('two fieldsets stay two questions, named or not', () => {
    const form = show(
      '<fieldset><legend>Database</legend><label><input type="radio" name="db" value="sqlite"> SQLite</label>' +
        '<label><input type="radio" name="db" value="pg"> Postgres</label></fieldset>' +
        '<fieldset><legend>Cache</legend><label><input type="radio" name="cache" value="none"> None</label>' +
        '<label><input type="radio" name="cache" value="redis"> Redis</label></fieldset>' +
        '<fieldset><legend>Region</legend><label><input type="radio" name="eu" value="1"> EU</label>' +
        '<label><input type="radio" name="us" value="1"> US</label></fieldset>',
    )
    const [sqlite, pg, none, redis, eu, us] = radios(form)
    choose(pg)
    choose(none)
    choose(us)
    expect([sqlite.checked, pg.checked, none.checked, redis.checked, eu.checked, us.checked]).toEqual([false, true, true, false, false, true])
    expect(form.querySelectorAll('input.other')).toHaveLength(2)
    expect(collectForm(form)).toEqual({ db: 'pg', cache: 'none', us: '1' })
  })
})

describe('a choice without a value', () => {
  test('answers with its label, which omp takes as the question\'s "Other" answer', () => {
    const form = show('<fieldset><label><input type="radio" name="mode"> Fast <b>and</b> loose</label><label><input type="radio" name="mode"> Careful</label></fieldset>')
    choose(radios(form)[0])
    expect(collectForm(form)).toEqual({ mode: 'Fast and loose' })
  })

  test('answers "on" where omp takes no other answer: a lone checkbox, or a typed "Other" already', () => {
    const lone = show('<label><input type="checkbox" name="agree"> I agree</label>')
    choose(lone.querySelector('input')!)
    expect(collectForm(lone)).toEqual({ agree: 'on' })
    document.body.innerHTML = ''
    const boxes = show('<label><input type="checkbox" name="pick"> One</label><label><input type="checkbox" name="pick"> Two</label>')
    boxes.querySelectorAll<HTMLInputElement>('input[type=checkbox]').forEach(choose)
    expect(collectForm(boxes)).toEqual({ pick: ['One', 'on'] })
    boxes.querySelector<HTMLInputElement>('input.other')!.value = 'Three'
    expect(collectForm(boxes)).toEqual({ pick: ['on', 'Three'] })
  })
})

test('the text of an option with <code> in it is one block beside its control', () => {
  const form = show(ASKED)
  const label = radios(form)[1].closest('label')!
  expect(Array.from(label.children, (c) => c.tagName)).toEqual(['INPUT', 'SPAN'])
  const text = label.querySelector('.opt')!
  expect(text.querySelector('code')?.textContent).toBe('@<the file>')
  expect(text.textContent?.trim()).toBe('Pass a temporary file with @<the file> and the text, keeping its imports.')
})
