import { test } from 'node:test'
import assert from 'node:assert/strict'
import { describeResources } from '../../apps/broadcaster-desktop/ui/resources.js'

const USAGE = { ram_mib: 310, vram_mib: 0, cpu_percent: 1.26 }
const DTO = {
  app: USAGE,
  engines: [
    {
      name: 'mt',
      model: 'Hy-MT2-7B.gguf',
      on_gpu: true,
      usage: { ram_mib: 1229, vram_mib: 3994, cpu_percent: 0.4 },
      in_app: false,
    },
    { name: 'stt', model: null, on_gpu: false, usage: null, in_app: false },
    { name: 'denoiser', model: 'dpdfnet4.onnx', on_gpu: false, usage: null, in_app: true },
  ],
  total: { ram_mib: 1539, vram_mib: 3994, cpu_percent: 1.7 },
  ram_used_mib: 18_432,
  ram_total_mib: 32_562,
  card: { name: 'RTX 3070 Ti', used_mib: 5400, total_mib: 8192, percent: 18 },
}

test('wiersz mówi, co jest wczytane, gdzie liczy i ile bierze', () => {
  const { chips, rows, note } = describeResources(DTO, 'machine_local')
  assert.deepEqual(rows, [
    { title: 'Program i okno', place: 'Procesor', details: 'RAM 310 MB · procesor 1,3%' },
    {
      title: 'Tłumaczenie: Hy-MT2-7B.gguf',
      place: 'Karta graficzna',
      details: 'RAM 1,2 GB · VRAM 3,9 GB · procesor 0,4%',
    },
    {
      title: 'Rozpoznawanie mowy',
      place: '',
      details: 'Silnik nie odpowiada albo właśnie się wznawia.',
    },
    {
      title: 'Filtr szumu: dpdfnet4.onnx',
      place: 'Procesor',
      details: 'Pamięć jest w wierszu „Program i okno”.',
    },
  ])
  assert.deepEqual(chips, [
    ['RAM programu', '1,5 GB'],
    ['VRAM programu', '3,9 GB'],
    ['Procesor', '1,7%'],
    ['RAM komputera', '18,0 z 31,8 GB'],
    ['VRAM komputera', '5,3 z 8,0 GB'],
    ['Karta', '18%'],
  ])
  assert.equal(note, '')
})

test('bez karty i silników nie ma zer udających pomiar', () => {
  const dto = { ...DTO, engines: [], card: null, total: { ...USAGE, vram_mib: null } }
  const local = describeResources(dto, 'machine_local')
  assert.deepEqual(
    local.chips.map(([name]) => name),
    ['RAM programu', 'Procesor', 'RAM komputera'],
  )
  assert.match(local.note, /nie są uruchomione/)
  assert.match(describeResources({ ...dto, engines_loading: true }, 'machine_local').note, /wczytują się/)
  assert.match(describeResources(dto, 'machine_online').note, /w internecie/)
  assert.equal(describeResources(dto, 'voice').note, '')
})
