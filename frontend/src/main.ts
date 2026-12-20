import { mount } from 'svelte'
// Fonts from Fontsource (SIL OFL 1.1), bundled into dist by Vite.
import '@fontsource/ibm-plex-sans/latin-400.css'
import '@fontsource/ibm-plex-sans/latin-400-italic.css'
import '@fontsource/ibm-plex-sans/latin-500.css'
import '@fontsource/ibm-plex-sans/latin-600.css'
import '@fontsource-variable/jetbrains-mono/wght.css'
import './style.css'
import 'highlight.js/styles/github-dark.css'
import App from './App.svelte'
import { svc } from './lib/bridge'
import { guardNavigation } from './lib/navigation'

guardNavigation(window, (url) => void svc.OpenURL(url))
mount(App, { target: document.getElementById('app')! })
