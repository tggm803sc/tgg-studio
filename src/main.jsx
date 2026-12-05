import React from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.jsx'
import './styles.css'
import './styles-extra.css'
import './cut.css'
import './touch.css'
import * as assets from './assets'
import * as render from './render'
import * as editor from './editor'

// Dev-only inspection hook: the editor keeps imported media in a module-level
// registry, so a debugger (or an automated browser test) needs a way to look at
// element state without reaching into React internals.
if (import.meta.env.DEV) {
  window.__tgg = { assets, render, editor }
}

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)
