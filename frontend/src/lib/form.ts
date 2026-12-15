import DOMPurify from 'dompurify'
import { t } from './i18n.svelte'

/** Sanitizes the `ask` form HTML and returns the markup inside its <form>. */
export function formMarkup(html: string): string {
  const clean = DOMPurify.sanitize(html, { ADD_TAGS: ['form', 'fieldset', 'legend'], FORBID_TAGS: ['style', 'script'] })
  const doc = new DOMParser().parseFromString(`<body>${clean}</body>`, 'text/html')
  const form = doc.querySelector('form')
  return form ? form.innerHTML : doc.body.innerHTML
}

function labelOf(input: HTMLInputElement): string {
  return (input.closest('label')?.textContent ?? input.value ?? '').trim().toLowerCase()
}

/** Adds an "Outro" free-text box to radio and checkbox groups of two or more options. */
export function addOtherInputs(root: HTMLElement) {
  const groups = new Map<string, HTMLInputElement[]>()
  root.querySelectorAll<HTMLInputElement>('input[type=radio], input[type=checkbox]').forEach((i) => {
    if (!i.name) return
    groups.set(i.name, [...(groups.get(i.name) ?? []), i])
  })
  for (const [name, inputs] of groups) {
    if (inputs.length < 2) continue
    if (inputs.some((i) => ['other', 'outro'].includes(labelOf(i)))) continue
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

/** Collects answers the way the protocol expects (see docs/rpc.md, form). */
export function collectForm(form: HTMLFormElement): Record<string, any> {
  const data: Record<string, any> = {}
  const others = new Map<string, string>()
  form.querySelectorAll<HTMLInputElement>('input[data-other-for]').forEach((o) => {
    if (o.value.trim()) others.set(o.dataset.otherFor!, o.value.trim())
  })
  const byName = new Map<string, Element[]>()
  for (const el of Array.from(form.elements)) {
    const name = (el as HTMLInputElement).name
    if (!name || (el as HTMLInputElement).dataset?.otherFor) continue
    byName.set(name, [...(byName.get(name) ?? []), el])
  }
  for (const [name, els] of byName) {
    const first = els[0] as HTMLInputElement
    if (first.type === 'radio') {
      const checked = (els as HTMLInputElement[]).find((e) => e.checked && !e.disabled)
      if (others.has(name)) data[name] = others.get(name)
      else if (checked) data[name] = checked.value
    } else if (first.type === 'checkbox') {
      const values = (els as HTMLInputElement[]).filter((e) => e.checked && !e.disabled).map((e) => e.value)
      if (els.length >= 2) {
        if (others.has(name)) values.push(others.get(name)!)
        data[name] = values
      } else if (values.length) {
        data[name] = values[0]
      }
    } else if (first instanceof HTMLSelectElement) {
      const opts = Array.from(first.selectedOptions).map((o) => o.value)
      if (first.multiple && first.options.length >= 2) data[name] = opts
      else if (opts.length) data[name] = opts[0]
    } else if (first.type === 'number' || first.type === 'range') {
      if (first.value !== '') data[name] = Number(first.value)
    } else {
      data[name] = (first as HTMLInputElement | HTMLTextAreaElement).value ?? ''
    }
  }
  return data
}
