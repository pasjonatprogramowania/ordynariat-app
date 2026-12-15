// ADR-0099: skrypt sync-modeli na Cloudflare R2 — testujemy tylko czystą logikę (bez sieci i wranglera).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildWranglerCommand,
  contentTypeFor,
  parseManifest,
} from '../../../infra/scripts/sync-models-r2.mjs'

test('parseManifest: stałe repozytoriów i rewizje mapują się na klucze R2 jak ścieżki lustra', () => {
  const entries = parseManifest(
    [
      '# komentarz',
      '',
      'onnx-community/Qwen3-0.6B-ONNX config.json',
      'llamaindex/OCRia-nano-1 rec_latin.onnx v1.0.0',
    ].join('\n'),
  )
  assert.deepEqual(entries, [
    {
      repo: 'onnx-community/Qwen3-0.6B-ONNX',
      file: 'config.json',
      revision: 'main',
      key: 'onnx-community/Qwen3-0.6B-ONNX/config.json',
    },
    {
      repo: 'llamaindex/OCRia-nano-1',
      file: 'rec_latin.onnx',
      revision: 'v1.0.0',
      key: 'llamaindex/OCRia-nano-1@v1.0.0/rec_latin.onnx',
    },
  ])
  assert.throws(() => parseManifest('../etc/passwd config.json'), /niebezpieczna/)
})

test('wrangler object put: klucz w buckecie, remote, typ i Cache-Control immutable', () => {
  const cmd = buildWranglerCommand({
    bucket: 'ordynariat-models',
    key: 'onnx-community/Qwen3-0.6B-ONNX/config.json',
    file: 'C:/repo/infra/models/data/onnx-community/Qwen3-0.6B-ONNX/config.json',
    contentType: contentTypeFor('config.json'),
  })
  assert.equal(cmd.bin, 'npx')
  assert.deepEqual(cmd.args, [
    'wrangler',
    'r2',
    'object',
    'put',
    'ordynariat-models/onnx-community/Qwen3-0.6B-ONNX/config.json',
    '--file',
    'C:/repo/infra/models/data/onnx-community/Qwen3-0.6B-ONNX/config.json',
    '--content-type',
    'application/json',
    '--cache-control',
    'public, max-age=31536000, immutable',
    '--remote',
  ])
  assert.equal(contentTypeFor('onnx/model_q4.onnx_data'), 'application/octet-stream')
  assert.equal(contentTypeFor('chat_template.jinja'), 'text/plain; charset=utf-8')
})
