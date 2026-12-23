/**
 * Undo and redo by the page, where the webview leaves them to it. WebKitGTK
 * binds no key to them: Wails ran them in the page for Ctrl+Z and
 * Ctrl+Shift+Z, once each time GTK showed it the key, and WebKitGTK shows a
 * key the page did not take twice. One press undid two steps: after an Esc
 * that cleared the composer, Ctrl+Z brought the draft back and took it away
 * again. There the Go side keeps Wails out of both keys (keys_linux.go) and
 * the page takes them, one step a press. `own` says whether this is such a
 * webview; elsewhere the keys are the webview's.
 */
export function pageUndo(win: Window, own: () => boolean) {
  win.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.isComposing || !e.ctrlKey || e.altKey || e.metaKey || e.key.toLowerCase() !== 'z' || !own()) return
    e.preventDefault()
    win.document.execCommand(e.shiftKey ? 'redo' : 'undo')
  })
}
