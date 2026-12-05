#!/usr/bin/env node
// Compare an incoming engine archive against this editor before any file is
// copied in. The editor has exactly one tempo module, one compositor and one
// export pipeline; a second copy of any of them silently forks behaviour
// (markers and cuts on different grids, preview and export on different
// frames), so this gate refuses that shape instead of merging it.
//
//   node tools/integration-check.mjs <extracted-archive-dir> [--json]
//
// Exit 1 when a violation is found, so it can sit in front of `npm test`.

import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { join, relative, resolve, sep, basename } from 'node:path'
import { execFileSync } from 'node:child_process'

const root = process.cwd()
const args = process.argv.slice(2)
const json = args.includes('--json')
const target = args.find((a) => !a.startsWith('--'))

if (!target) {
  console.error('usage: node tools/integration-check.mjs <extracted-archive-dir> [--json]')
  process.exit(2)
}
if (!existsSync(target)) {
  console.error(`no such directory: ${target}`)
  process.exit(2)
}

const CODE = /\.(js|jsx|mjs|cjs)$/i
const SKIP = new Set(['node_modules', '.git', 'dist', 'release', 'artifacts'])

/** Files the editor owns; an archive may port their internals, not replace them. */
const PROTECTED = new Map([
  ['src/beats.js', 'tempo detection and beat grid'],
  ['src/export.js', 'recording pipeline (MP4-first, audio mux, fallback)'],
  ['src/exportFile.js', 'container/filename/zero-byte guard'],
  ['src/render.js', 'single frame compositor'],
  ['src/quickEdit.js', 'beat-synced montage planner'],
  ['src/editor.js', 'project model and time mapping'],
  ['src/mediaStore.js', 'IndexedDB media store with the open timeout'],
  ['src/projects.js', 'project library and pagehide flush'],
  ['src/App.jsx', 'editor shell wiring'],
  ['src/analyze.js', 'audio decode wrapper'],
])

/** Exports each owned module must keep, whatever its internals become. */
const REQUIRED_EXPORTS = {
  'src/beats.js': [
    'toMono',
    'onsetEnvelope',
    'estimateTempo',
    'bestPhase',
    'detectBeats',
    'beatGrid',
    'relativeBeats',
    'beatInterval',
    'nextBeatAtOrAfter',
    'snapToBeat',
    'suggestMusic',
  ],
  'src/export.js': ['pickMimeType', 'canExport', 'exportProject', 'downloadBlob', 'grabFrame', 'safeFilename'],
  'src/render.js': ['FILTERS', 'setAssetLookup', 'drawProjectFrame', 'drawThumb'],
  'src/quickEdit.js': [
    'QUICK_STYLES',
    'quickStyle',
    'shotLength',
    'montageTempo',
    'beatShotPlan',
    'suggestMusicFor',
    'planMontage',
    'montageSummary',
  ],
  'src/exportFile.js': ['containerOf', 'safeFilename', 'finalizeRecording'],
}

/** A module that behaves like one the editor already owns. */
const CAPABILITY = [
  { name: 'tempo detection', owner: 'src/beats.js', exports: ['detectBeats', 'estimateTempo', 'onsetEnvelope'] },
  { name: 'export pipeline', owner: 'src/export.js', exports: ['exportProject'] },
  { name: 'frame compositor', owner: 'src/render.js', exports: ['drawProjectFrame'] },
  { name: 'montage planner', owner: 'src/quickEdit.js', exports: ['planMontage'] },
]

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (SKIP.has(entry)) continue
    const full = join(dir, entry)
    const stat = statSync(full)
    if (stat.isDirectory()) walk(full, out)
    else out.push(full)
  }
  return out
}

function exportedNames(source) {
  const names = new Set()
  const patterns = [
    /export\s+(?:async\s+)?function\s+([A-Za-z0-9_$]+)/g,
    /export\s+const\s+([A-Za-z0-9_$]+)/g,
    /export\s+class\s+([A-Za-z0-9_$]+)/g,
  ]
  for (const re of patterns) {
    for (const m of source.matchAll(re)) names.add(m[1])
  }
  for (const m of source.matchAll(/export\s*\{([^}]+)\}/g)) {
    for (const part of m[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/).pop()
      if (name) names.add(name.trim())
    }
  }
  return names
}

const header = (file) => {
  try {
    return readFileSync(join(root, file), 'utf8')
  } catch {
    return ''
  }
}

// `node tools/integration-check.mjs src` is a legitimate way to audit this tree,
// but its files then lose the `src/` prefix they have in the repository.
const targetBase = basename(resolve(target))
const rootPrefix = targetBase === 'src' || targetBase === 'test' ? `${targetBase}/` : ''

const incoming = walk(target)
  .filter((f) => CODE.test(f))
  .map((full) => {
    const rel = rootPrefix + relative(target, full).split(sep).join('/')
    return { rel, text: readFileSync(full, 'utf8') }
  })

const repoFiles = new Set(
  execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' })
    .split('\n')
    .filter(Boolean),
)

const violations = []
const notes = []
const rows = []

for (const file of incoming) {
  const names = exportedNames(file.text)
  const repo = header(file.rel)
  const exists = repoFiles.has(file.rel)
  const identical = exists && repo.trim() === file.text.trim()
  const protectedRole = PROTECTED.get(file.rel)
  rows.push({ path: file.rel, exists, identical, protected: !!protectedRole, exports: [...names].length })

  if (protectedRole && exists && !identical) {
    violations.push(
      `${file.rel} is the editor's ${protectedRole}; the archive carries a different copy. ` +
        'Port the behaviour behind the existing module instead of replacing it.',
    )
  } else if (protectedRole && !exists) {
    notes.push(`${file.rel} does not exist here yet (${protectedRole}) — treat as new, not a replacement.`)
  }

  if (exists) {
    const required = REQUIRED_EXPORTS[file.rel] || []
    const missing = required.filter((name) => !names.has(name))
    if (missing.length) {
      violations.push(`${file.rel} drops required export${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}`)
    }
  }

  for (const capability of CAPABILITY) {
    if (file.rel === capability.owner) continue
    // Identity is the exported behaviour, not the filename: a detector called
    // tempo.js or beats2.js forks the grid just as badly as a second beats.js.
    const shared = capability.exports.filter((name) => names.has(name))
    if (!shared.length) continue
    violations.push(
      `${file.rel} is a second ${capability.name} module (exports ${shared.join(', ')}). ` +
        `${capability.owner} must stay the only one; import it and extend it, do not shadow it.`,
    )
  }

  if (exists && !identical && !protectedRole) {
    notes.push(`${file.rel} differs from the working tree (not owned by the editor) — diff before accepting.`)
  }
}

const tests = incoming.filter((f) => /(^|\/)(test|tests)\/.*\.(mjs|js)$/.test(f.rel))
const nonCode = walk(target).filter((f) => !CODE.test(f)).length

const report = {
  target: relative(root, target) || target,
  incomingFiles: incoming.length,
  otherFiles: nonCode,
  testFiles: tests.map((t) => t.rel),
  protectedTouched: rows.filter((r) => r.protected && r.exists && !r.identical).map((r) => r.path),
  violations,
  notes,
  rows,
}

if (json) {
  console.log(JSON.stringify(report, null, 2))
} else {
  console.log(`archive: ${report.target}`)
  console.log(`code files: ${report.incomingFiles}   other files: ${report.otherFiles}   test files: ${report.testFiles.length}`)
  for (const row of rows) {
    const state = !row.exists ? 'new' : row.identical ? 'same' : 'changed'
    console.log(`  ${state.padEnd(7)} ${row.path}${row.protected ? '  [editor-owned]' : ''}`)
  }
  if (notes.length) {
    console.log('\nnotes:')
    for (const note of notes) console.log(`  - ${note}`)
  }
  if (violations.length) {
    console.log('\nviolations:')
    for (const v of violations) console.log(`  ! ${v}`)
  } else {
    console.log('\nno duplicate modules, no dropped exports')
  }
}

process.exit(violations.length ? 1 : 0)
