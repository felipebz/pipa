import { mount } from 'svelte'
import './style.css'
import 'highlight.js/styles/github-dark-dimmed.css'
import App from './App.svelte'

mount(App, { target: document.getElementById('app')! })
