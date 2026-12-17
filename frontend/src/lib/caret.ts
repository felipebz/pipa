// Where the caret of a textarea is drawn, measured on a hidden copy that wraps its
// text the same way.

const COPIED = [
  'boxSizing', 'width', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
  'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth',
  'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'letterSpacing', 'lineHeight',
  'textTransform', 'wordSpacing', 'tabSize',
] as const

/** The caret's position at index, relative to the textarea's top-left corner. */
export function caretOffset(ta: HTMLTextAreaElement, index: number): { left: number; top: number } {
  const style = getComputedStyle(ta)
  const copy = document.createElement('div')
  for (const p of COPIED) copy.style[p] = style[p]
  copy.style.position = 'absolute'
  copy.style.visibility = 'hidden'
  copy.style.whiteSpace = 'pre-wrap'
  copy.style.overflowWrap = 'break-word'
  copy.textContent = ta.value.slice(0, index)
  const mark = document.createElement('span')
  mark.textContent = '\u200b'
  copy.appendChild(mark)
  document.body.appendChild(copy)
  const at = { left: mark.offsetLeft - ta.scrollLeft, top: mark.offsetTop - ta.scrollTop }
  copy.remove()
  return at
}
