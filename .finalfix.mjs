import fs from 'node:fs'

const workerPath = 'apps/web/src/features/translator/localTranslator.worker.ts'
let worker = fs.readFileSync(workerPath, 'utf8')
const firstFn = worker.indexOf('function extractAsrText')
const secondFn = worker.indexOf('function extractAsrText', firstFn + 1)
if (secondFn > firstFn) {
  const anchor = worker.indexOf('async function handleOcrAndTranslate(', secondFn)
  if (anchor > secondFn) worker = worker.slice(0, secondFn) + worker.slice(anchor)
}
const sttBlock = `  const sttCached =
    mtUrls.some((url) => url.includes(STT_MODEL_ID) && url.includes('encoder_model')) &&
    mtUrls.some((url) => url.includes(STT_MODEL_ID) && url.includes('decoder_model_merged')) &&
    mtUrls.some((url) => url.includes(STT_MODEL_ID) && url.includes('tokenizer.json'))
`
const firstStt = worker.indexOf(sttBlock)
if (firstStt >= 0) {
  const secondStt = worker.indexOf(sttBlock, firstStt + sttBlock.length)
  if (secondStt >= 0) worker = worker.slice(0, secondStt) + worker.slice(secondStt + sttBlock.length)
}
fs.writeFileSync(workerPath, worker)

const compPath = 'apps/web/src/composables/useLiveTranslation.ts'
let comp = fs.readFileSync(compPath, 'utf8')
comp = comp.replace('  type TranslatorWorkerRequest,\n', '')
comp = comp.replace('const buffer = samples.buffer\n', 'const buffer = samples.buffer as ArrayBuffer\n')
fs.writeFileSync(compPath, comp)

const localPath = 'apps/web/src/composables/useLocalTranslator.ts'
let local = fs.readFileSync(localPath, 'utf8')
local = local.replace(
  "const downloadStage = ref<'ocr' | 'mt' | 'verifier' | null>(null)",
  "const downloadStage = ref<'ocr' | 'mt' | 'verifier' | 'stt' | null>(null)",
)
fs.writeFileSync(localPath, local)

const viewPath = 'apps/web/src/views/LiveMassView.vue'
let view = fs.readFileSync(viewPath, 'utf8')
if (!view.includes('live-mass-source-lang')) {
  const anchor = `        <q-btn
          color="primary"
          no-caps
          class="full-width q-mt-md utd-live-action"
          icon="mdi-microphone"`
  if (view.includes(anchor)) {
    view = view.replace(
      anchor,
      `        <q-select
          v-model="sourceLang"
          outlined
          emit-value
          map-options
          class="q-mb-md"
          :options="languageOptions"
          :label="t('liveMass.sourceLang')"
          :disable="isSessionActive || isBusy"
          data-testid="live-mass-source-lang"
        />
${anchor}`,
    )
  }
}
fs.writeFileSync(viewPath, view)
console.log('finalfix applied')
