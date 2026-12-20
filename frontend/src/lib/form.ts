import DOMPurify from 'dompurify'
import { t } from './i18n.svelte'

const CHOICE = 'input[type=radio], input[type=checkbox]'
const CONTROLS = 'input, select, textarea'

/**
 * Sanitizes the `ask` form HTML and returns the markup inside its <form>, made safe to answer:
 * - every control's `name` moves to `data-name`, the name its answer goes under. DOMPurify drops
 *   a `name` that is also a document or form property (`append`, `submit`), and one kept on a
 *   control would shadow that property on pipa's own <form>;
 * - choices get a `name` of pipa's own, one per question: radios of one block (a fieldset, else
 *   the controls beside each other) with no names, or each with a name of its own, are one
 *   question, as the model meant them;
 * - a choice's label text sits in one span, so `<code>` or `<strong>` in it wraps as one text;
 * - the form looks as pipa's dialog shows it, with nothing of its own that could cover the window
 *   or pass for pipa (style, class, id), no buttons, nowhere to send or go to, and no masked or
 *   hidden fields: a password field is a text field, so what the model asks for is seen as typed.
 */
export function formMarkup(html: string): string {
  const raw = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html')
  raw.body.querySelectorAll('[name]').forEach((el) => {
    el.setAttribute('data-name', el.getAttribute('name')!)
    el.removeAttribute('name')
  })
  const clean = DOMPurify.sanitize(raw.body.innerHTML, {
    ADD_TAGS: ['form', 'fieldset', 'legend'],
    FORBID_TAGS: ['style', 'script', 'button'],
    FORBID_ATTR: ['style', 'class', 'id', 'action', 'formaction', 'target'],
  })
  const doc = new DOMParser().parseFromString(`<body>${clean}</body>`, 'text/html')
  const root = doc.querySelector('form') ?? doc.body
  root.querySelectorAll('input').forEach((i) => {
    if (NO_INPUT.has(i.type)) i.remove()
    else if (i.type === 'password') i.type = 'text'
  })
  root.querySelectorAll<HTMLInputElement>(CHOICE).forEach((i) => i.dataset.name ?? (i.dataset.name = ''))
  nameChoices(root)
  wrapLabels(root)
  return root.innerHTML
}

/** Inputs that are no question: they send, reset, pick files or hide what they hold. */
const NO_INPUT = new Set(['submit', 'reset', 'button', 'image', 'file', 'hidden'])

/** Gives every radio and checkbox the `name` of its question; see formMarkup. */
function nameChoices(root: HTMLElement) {
  const blocks = new Map<Element, HTMLInputElement[]>()
  root.querySelectorAll<HTMLInputElement>('input[type=radio]').forEach((r) => {
    const block = r.closest('fieldset') ?? (r.closest('label') ?? r).parentElement ?? root
    blocks.set(block, [...(blocks.get(block) ?? []), r])
  })
  const byName = new Map<string, string>()
  const named = (key: string) => byName.get(key) ?? byName.set(key, `pipa-q${byName.size}`).get(key)!
  let loose = 0
  for (const radios of blocks.values()) {
    const counts = new Map<string, number>()
    for (const r of radios) counts.set(r.dataset.name!, (counts.get(r.dataset.name!) ?? 0) + 1)
    const oneQuestion = radios.length > 1 && radios.every((r) => r.dataset.name === '' || counts.get(r.dataset.name!) === 1)
    const own = oneQuestion ? `pipa-r${loose++}` : ''
    for (const r of radios) r.name = own || named(`radio\0${r.dataset.name}`)
  }
  root.querySelectorAll<HTMLInputElement>('input[type=checkbox]').forEach((c) => (c.name = named(`checkbox\0${c.dataset.name}`)))
}

function wrapLabels(root: HTMLElement) {
  root.querySelectorAll('label').forEach((label) => {
    const controls = label.querySelectorAll(CONTROLS)
    if (controls.length !== 1 || !controls[0].matches(CHOICE)) return
    const control = controls[0]
    if (control.parentElement !== label) return
    const text = label.ownerDocument.createElement('span')
    text.className = 'opt'
    for (const node of Array.from(label.childNodes)) if (node !== control) text.append(node)
    label.classList.add('choice')
    label.append(text)
  })
}

function labelOf(input: HTMLInputElement): string {
  const label =
    input.closest('label') ??
    Array.from(input.ownerDocument.querySelectorAll<HTMLLabelElement>('label[for]')).find((l) => input.id && l.htmlFor === input.id)
  return (label?.textContent ?? '').replace(/\s+/g, ' ').trim()
}

/**
 * Whether omp takes a free-text "Other" answer for these choices: they are one field of its
 * (one name), of two or more options, none labelled Other (docs/rpc.md, form).
 */
function takesOther(root: ParentNode, inputs: HTMLInputElement[]): boolean {
  const first = inputs[0]
  if (inputs.some((i) => i.dataset.name !== first.dataset.name)) return false
  const field = Array.from(root.querySelectorAll<HTMLInputElement>(CHOICE)).filter(
    (i) => i.type === first.type && i.dataset.name === first.dataset.name,
  )
  return field.length >= 2 && !field.some((i) => ['other', 'outro'].includes(labelOf(i).toLowerCase()))
}

function choiceGroups(root: ParentNode): Map<string, HTMLInputElement[]> {
  const groups = new Map<string, HTMLInputElement[]>()
  root.querySelectorAll<HTMLInputElement>(CHOICE).forEach((i) => {
    if (i.name) groups.set(i.name, [...(groups.get(i.name) ?? []), i])
  })
  return groups
}

/** Adds an "Outro" free-text box to radio and checkbox groups that take one. */
export function addOtherInputs(root: HTMLElement) {
  for (const [name, inputs] of choiceGroups(root)) {
    if (inputs.length < 2 || !takesOther(root, inputs)) continue
    const last = inputs[inputs.length - 1]
    const anchor = last.closest('label') ?? last
    const box = document.createElement('input')
    box.type = 'text'
    box.className = 'other'
    box.placeholder = t('form.other')
    box.dataset.otherFor = name
    box.addEventListener('input', () => {
      if (box.value && inputs[0].type === 'radio') inputs.forEach((i) => (i.checked = false))
    })
    inputs.forEach((i) =>
      i.addEventListener('change', () => {
        if (i.type === 'radio' && i.checked) box.value = ''
      }),
    )
    anchor.after(box)
  }
}

/**
 * Collects answers the way the protocol expects (see docs/rpc.md, form), under each control's
 * own name (`data-name`). A radio answers under the name it was written with, so a question
 * whose options each had a name of their own answers the one field omp knows for the choice.
 */
export function collectForm(form: HTMLFormElement): Record<string, any> {
  const data: Record<string, any> = {}
  const others = new Map<string, string>()
  form.querySelectorAll<HTMLInputElement>('input[data-other-for]').forEach((o) => {
    if (o.value.trim()) others.set(o.dataset.otherFor!, o.value.trim())
  })
  const seen = new Set<string>()
  for (const el of Array.from(form.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(CONTROLS))) {
    const name = el.dataset.name
    if (name === undefined || el.dataset.otherFor || el.matches(CHOICE) || seen.has(name)) continue
    seen.add(name)
    if (el instanceof HTMLSelectElement) {
      const opts = Array.from(el.selectedOptions).map((o) => o.value)
      if (el.multiple && el.options.length >= 2) data[name] = opts
      else if (opts.length) data[name] = opts[0]
    } else if (el.type === 'number' || el.type === 'range') {
      if (el.value !== '') data[name] = Number(el.value)
    } else {
      data[name] = el.value ?? ''
    }
  }
  for (const [group, els] of choiceGroups(form)) {
    const other = others.get(group)
    // A choice written without a value is "on" to omp; its label says more, and omp takes that
    // as the field's "Other" answer where the field has one and it is still free.
    let spare = !other && takesOther(form, els)
    const valueOf = (e: HTMLInputElement) => {
      if (e.hasAttribute('value')) return e.value
      const label = labelOf(e)
      if (!spare || !label) return 'on'
      spare = false
      return label
    }
    const checked = els.filter((e) => e.checked && !e.disabled)
    if (els[0].type === 'radio') {
      const key = (checked[0] ?? els[0]).dataset.name!
      if (other) data[key] = other
      else if (checked[0]) data[key] = valueOf(checked[0])
    } else {
      const key = els[0].dataset.name!
      const values = [...new Set([...checked.map(valueOf), ...(other ? [other] : [])])]
      if (els.length >= 2) data[key] = values
      else if (values.length) data[key] = values[0]
    }
  }
  return data
}
