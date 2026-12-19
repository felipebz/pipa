// The settings dialog's sections, in the order its list shows them. A new
// section is a component and an entry here.
import type { Component } from 'svelte'
import type { AppInfo } from '../../lib/bridge'
import type { Key } from '../../lib/i18n.svelte'
import General from './General.svelte'
import Editor from './Editor.svelte'
import Notifications from './Notifications.svelte'
import Accounts from './Accounts.svelte'
import About from './About.svelte'

export interface SectionProps {
  info: Partial<AppInfo>
  /** the omp profile of the tab on show, "" for the default */
  profile: string
  /** shows a provider's usage in the tab on show; absent when no tab can */
  onUsage?: (provider: { id: string; name: string }) => void
  /** the omp executable changed: the app checks it again */
  onOmpChanged?: () => void
}

export interface SettingsSection {
  id: string
  label: Key
  component: Component<SectionProps>
}

export const SECTIONS: SettingsSection[] = [
  { id: 'general', label: 'settings.general', component: General },
  { id: 'editor', label: 'settings.editor', component: Editor },
  { id: 'notifications', label: 'settings.notifications', component: Notifications },
  { id: 'accounts', label: 'settings.accounts', component: Accounts },
  { id: 'about', label: 'settings.about', component: About },
]
