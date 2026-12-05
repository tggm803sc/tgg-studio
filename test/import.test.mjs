import assert from 'node:assert/strict'
import test from 'node:test'

import { importFiles, importKindOfFile } from '../src/importer.js'
import { getAsset } from '../src/assets.js'

test('file kinds are read from the mime type, then the extension', () => {
  assert.equal(importKindOfFile({ name: 'a.png', type: 'image/png' }), 'image')
  assert.equal(importKindOfFile({ name: 'clip.mov', type: '' }), 'video')
  assert.equal(importKindOfFile({ name: 'mix.wav', type: '' }), 'audio')
  assert.equal(importKindOfFile({ name: 'notes.txt', type: 'text/plain' }), '')
})

test('an unreadable file does not discard the rest of the import batch', async () => {
  const good = new File([new Uint8Array([1, 2, 3])], 'still.png', { type: 'image/png' })
  const broken = new File([new Uint8Array([0])], 'broken.mp4', { type: 'video/mp4' })
  const ignored = new File([new Uint8Array([0])], 'notes.txt', { type: 'text/plain' })

  const result = await importFiles([good, broken, ignored], {
    probe: async (file) => {
      if (file.name === 'broken.mp4') throw new Error('Could not read broken.mp4')
      return { kind: 'image', name: 'still', el: {}, url: '', blob: file, width: 8, height: 8, duration: 6 }
    },
  })

  assert.equal(result.added.length, 1, 'the readable image is still imported')
  assert.equal(result.failed.length, 1, 'the broken video is reported, once')
  assert.match(result.failed[0].message, /broken\.mp4/)
  assert.ok(getAsset(result.added[0].id), 'the imported asset is registered')
  assert.equal(result.unsaved, 1, 'IndexedDB is unavailable in Node, so persistence is reported')
})

test('a blocked media store fails with a message instead of hanging', async () => {
  const { withTimeout } = await import('../src/mediaStore.js')
  const never = new Promise(() => {})
  const started = Date.now()
  await assert.rejects(withTimeout(never, 40, 'Media storage is blocked'), /blocked/)
  assert.ok(Date.now() - started >= 35, 'it waits for the timeout before giving up')

  const quick = withTimeout(Promise.resolve('ok'), 500, 'unused')
  assert.equal(await quick, 'ok', 'a working open is unaffected')
})


test('image and audio probes time out and release their temporary object URLs', async () => {
  const originalDocument = globalThis.document;
  const originalImage = globalThis.Image;
  const originalSetTimeout = globalThis.setTimeout;
  const originalClearTimeout = globalThis.clearTimeout;
  const originalCreate = URL.createObjectURL;
  const originalRevoke = URL.revokeObjectURL;
  const revoked = [];
  let urlId = 0;

  globalThis.document = {
    createElement: (tag) => ({ tag, preload: '', src: '', onloadedmetadata: null, onerror: null }),
  };
  globalThis.Image = class {
    constructor() { this.onload = null; this.onerror = null; this.src = ''; }
  };
  URL.createObjectURL = () => `blob:test-${++urlId}`;
  URL.revokeObjectURL = (url) => revoked.push(url);
  globalThis.setTimeout = (fn) => {
    queueMicrotask(fn);
    return 123;
  };
  globalThis.clearTimeout = () => {};

  try {
    await assert.rejects(
      (await import('../src/importer.js')).probeFile({ name: 'stalled.png', type: 'image/png' }),
      /Could not read stalled\.png/,
    );
    await assert.rejects(
      (await import('../src/importer.js')).probeFile({ name: 'stalled.wav', type: 'audio/wav' }),
      /Could not read stalled\.wav/,
    );
    assert.deepEqual(revoked, ['blob:test-1', 'blob:test-2']);
  } finally {
    globalThis.document = originalDocument;
    globalThis.Image = originalImage;
    globalThis.setTimeout = originalSetTimeout;
    globalThis.clearTimeout = originalClearTimeout;
    URL.createObjectURL = originalCreate;
    URL.revokeObjectURL = originalRevoke;
  }
});
