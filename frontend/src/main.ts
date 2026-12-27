import { mount } from 'svelte'
// Fonts from Fontsource (SIL OFL 1.1), bundled into dist by Vite.
import '@fontsource/ibm-plex-sans/latin-400.css'
import '@fontsource/ibm-plex-sans/latin-400-italic.css'
import '@fontsource/ibm-plex-sans/latin-500.css'
import '@fontsource/ibm-plex-sans/latin-600.css'
import '@fontsource-variable/jetbrains-mono/wght.css'
import './style.css'
import 'highlight.js/styles/github-dark.css'
import { System } from '@wailsio/runtime'
import App from './App.svelte'
import { svc } from './lib/bridge'
import { guardFocus } from './lib/focus'
import { typedAsIs } from './lib/mac'
import { guardNavigation } from './lib/navigation'
import { pageUndo } from './lib/undo'

guardNavigation(window, (url) => void svc.OpenURL(url))
pageUndo(window, System.IsLinux)
guardFocus(window)
typedAsIs(window)
mount(App, { target: document.getElementById('app')! })
