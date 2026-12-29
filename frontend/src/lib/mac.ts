// What a Mac has different: Command is its shortcut key, Ctrl moves the caret in a
// text field (Ctrl+F, Ctrl+B…), and the keys go by their symbols.

export const isMac = navigator.platform.startsWith('Mac')

/** Whether a shortcut's key is held: Command on a Mac, Ctrl (or the other) elsewhere. */
export const mod = (e: KeyboardEvent, mac = isMac): boolean => (mac ? e.metaKey : e.ctrlKey || e.metaKey)

/** A text with its shortcuts ("Ctrl+Shift+T", "Ctrl O", "Alt+M") as a Mac writes them ("⇧⌘T", "⌘O", "⌥M"). */
export function keyNames(s: string, mac = isMac): string {
  if (!mac) return s
  return s
    .replace(/Ctrl(?:\+(Shift)\+|\+| )/g, (_, shift) => (shift ? '⇧⌘' : '⌘'))
    .replaceAll('Alt+', '⌥')
    .replace(/⌘(?=cli)/g, '⌘-')
}

/**
 * macOS corrects and capitalizes what is typed in any web field, unless the field
 * says otherwise: commands, names, code and searches are not to be changed.
 */
export function typedAsIs(win: Window, mac = isMac) {
  if (!mac) return
  win.addEventListener(
    'focusin',
    (e) => {
      const el = e.target as Element
      if (!el.matches('input, textarea')) return
      el.setAttribute('autocorrect', 'off')
      el.setAttribute('autocapitalize', 'off')
    },
    true,
  )
}
