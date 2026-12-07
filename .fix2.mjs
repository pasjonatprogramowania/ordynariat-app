import fs from 'node:fs'
const wPath = 'apps/web/src/features/translator/localTranslator.worker.ts'
let w = fs.readFileSync(wPath, 'utf8')
const first = w.indexOf('function extractAsrText')
const second = w.indexOf('function extractAsrText', first + 1)
if (second > first) {
  const end = w.indexOf('async function handleOcrAndTranslate(', second)
  if (end > second) w = w.slice(0, second) + w.slice(end)
}
const stt = `  const sttCached =
    mtUrls.some((url) => url.includes(STT_MODEL_ID) && url.includes('encoder_model')) &&
    mtUrls.some((url) => url.includes(STT_MODEL_ID) && url.includes('decoder_model_merged')) &&
    mtUrls.some((url) => url.includes(STT_MODEL_ID) && url.includes('tokenizer.json'))
`
const f = w.indexOf(stt)
if (f >= 0) {
  const s = w.indexOf(stt, f + stt.length)
  if (s >= 0) w = w.slice(0, s) + w.slice(s + stt.length)
}
fs.writeFileSync(wPath, w)
const cPath = 'apps/web/src/composables/useLiveTranslation.ts'
let c = fs.readFileSync(cPath, 'utf8')
c = c.replace('  type TranslatorWorkerRequest,\n', '')
c = c.replace('const buffer = samples.buffer\n', 'const buffer = samples.buffer as ArrayBuffer\n')
fs.writeFileSync(cPath, c)
const lPath = 'apps/web/src/composables/useLocalTranslator.ts'
let l = fs.readFileSync(lPath, 'utf8')
l = l.replace(
  "const downloadStage = ref<'ocr' | 'mt' | 'verifier' | null>(null)",
  "const downloadStage = ref<'ocr' | 'mt' | 'verifier' | 'stt' | null>(null)",
)
fs.writeFileSync(lPath, l)
console.log({ first, second, f })
