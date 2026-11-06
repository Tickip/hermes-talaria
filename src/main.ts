import { mount } from 'svelte'
import './ui/styles.css'
import App from './ui/App.svelte'

mount(App, { target: document.getElementById('app')! })
