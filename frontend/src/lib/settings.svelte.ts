// Which section of the settings dialog shows, null while it is closed. Other
// parts of the UI open it at a section (the model picker at Accounts).
export const settingsDialog = $state<{ section: string | null }>({ section: null })

export function openSettings(section = 'general') {
  settingsDialog.section = section
}

export function closeSettings() {
  settingsDialog.section = null
}
