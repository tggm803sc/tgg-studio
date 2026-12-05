import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'

// Android-first regression guard. These assert the contract that the beta pass
// fixed: controls a thumb must hit are 44px on coarse pointers, and the shell is
// declared as a full-screen mobile viewport. They read the real files, so a
// future restyle cannot quietly shrink the targets again.

const css = readFileSync(new URL('../src/touch.css', import.meta.url), 'utf8')
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
const entry = readFileSync(new URL('../src/main.jsx', import.meta.url), 'utf8')

function coarseBlock(source) {
  const start = source.indexOf('@media (pointer: coarse)')
  assert.notEqual(start, -1, 'touch.css must keep a pointer: coarse block')
  const open = source.indexOf('{', start)
  let depth = 0
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1
    if (source[i] === '}') {
      depth -= 1
      if (depth === 0) return source.slice(open + 1, i)
    }
  }
  return source.slice(open)
}

test('thumb-sized controls get 44px touch targets on coarse pointers', () => {
  const block = coarseBlock(css)
  assert.match(block, /\.icon-btn[^{]*\{[^}]*width:\s*44px/, 'top bar icon buttons')
  assert.match(block, /\.bin-add,[\s\S]*?\{[^}]*width:\s*44px/, 'media bin add button')
  assert.match(block, /\.bin-add,[\s\S]*?\{[^}]*height:\s*44px/, 'media bin buttons height')
  assert.match(block, /\.stage-tools[^{]*\{[^}]*min-height:\s*44px/, 'stage tool buttons')
  assert.match(block, /\.mini-btn[^{]*\{[^}]*min-width:\s*44px/, 'zoom buttons')
  assert.match(block, /\.clip \.trim[^{]*\{[^}]*width:\s*34px/, 'timeline trim handles')
  assert.match(block, /\.ghost-btn[^{]*\{[^}]*min-height:\s*44px/, 'text buttons')
  assert.match(block, /\.bin-tabs button[^{]*\{[^}]*min-height:\s*44px/, 'media bin tabs')
})

test('the touch sheet is imported after the base styles so it wins on ties', () => {
  const base = entry.indexOf("import './cut.css'")
  const touch = entry.indexOf("import './touch.css'")
  assert.notEqual(base, -1, 'main.jsx must import cut.css')
  assert.notEqual(touch, -1, 'main.jsx must import touch.css')
  assert.ok(touch > base, 'touch.css must come after cut.css')
})

test('the app declares an Android-friendly full-screen viewport', () => {
  assert.match(html, /viewport-fit=cover/)
  assert.match(html, /maximum-scale=1/)
  assert.match(html, /mobile-web-app-capable/)
})
