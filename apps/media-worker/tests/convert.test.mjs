// Konwersja nagrań do AAC m4a (ADR-0065): kontrakt modułu src/convert.mjs.
// Testy używają prawdziwego ffmpeg/ffprobe i generowanych sygnałów (bez plików
// z repo), więc sprawdzają ten sam przepływ, który wykona kontener workera.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildFfmpegArgs, convertToAac, probeDuration, ConversionError } from '../src/convert.mjs'

const FFMPEG = process.env.FFMPEG_BIN || 'ffmpeg'
const FFPROBE = process.env.FFPROBE_BIN || 'ffprobe'
let dir

before(() => {
  dir = mkdtempSync(join(tmpdir(), 'media-worker-convert-'))
})
after(() => {
  rmSync(dir, { recursive: true, force: true })
})

// Sygnał 2 s, stereo 48 kHz w każdym formacie wejściowym.
const SOURCE_FORMATS = [
  { ext: 'wav', codec: ['-c:a', 'pcm_s16le'] },
  { ext: 'flac', codec: ['-c:a', 'flac'] },
  { ext: 'ogg', codec: ['-c:a', 'libvorbis'] },
  { ext: 'm4a', codec: ['-c:a', 'aac'] },
  { ext: 'mp3', codec: ['-c:a', 'libmp3lame'] },
]

const makeSource = (ext, codec) => {
  const out = join(dir, `source.${ext}`)
  execFileSync(
    FFMPEG,
    [
      '-y',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=2',
      '-ac',
      '2',
      '-ar',
      '48000',
      ...codec,
      out,
    ],
    { stdio: 'pipe' },
  )
  return out
}

// Parametry pierwszego strumienia audio (JSON, bez zależności od kolejności pól).
const audioStream = (file) => {
  const out = execFileSync(
    FFPROBE,
    ['-v', 'error', '-select_streams', 'a:0', '-show_streams', '-of', 'json', file],
    {
      encoding: 'utf8',
    },
  )
  return JSON.parse(out).streams[0]
}

// Moov musi stać przed mdat, żeby odtwarzanie startowało od pierwszych kilobajtów (faststart).
const topLevelBoxes = (file) => {
  const buf = readFileSync(file)
  const boxes = []
  let pos = 0
  while (pos + 8 <= buf.length) {
    let size = buf.readUInt32BE(pos)
    const type = buf.toString('latin1', pos + 4, pos + 8)
    if (size === 1) size = Number(buf.readBigUInt64BE(pos + 8))
    if (size === 0) size = buf.length - pos
    if (size < 8) break
    boxes.push(type)
    pos += size
  }
  return boxes
}

test('buildFfmpegArgs: AAC-LC, mono, 64 kb/s, 44,1 kHz, faststart, bez wideo', () => {
  const args = buildFfmpegArgs('/in/src.mp3', '/out/dst.m4a')
  assert.ok(args.includes('/in/src.mp3'), 'wejście w argumentach')
  assert.ok(args.includes('/out/dst.m4a'), 'wyjście w argumentach')
  assert.equal(args[args.indexOf('-c:a') + 1], 'aac')
  assert.equal(args[args.indexOf('-b:a') + 1], '64k')
  assert.equal(args[args.indexOf('-ac') + 1], '1')
  assert.equal(args[args.indexOf('-ar') + 1], '44100')
  assert.equal(args[args.indexOf('-movflags') + 1], '+faststart')
  assert.ok(args.includes('-vn'), 'bez strumienia wideo')
  assert.ok(args.includes('-y'), 'nadpisuje wynik bez pytania (proces bezobsługowy)')
})

test('convertToAac: każdy format z listy wejściowej daje m4a AAC mono z faststart', async () => {
  for (const { ext, codec } of SOURCE_FORMATS) {
    const src = makeSource(ext, codec)
    const out = join(dir, `out-${ext}.m4a`)
    const result = await convertToAac(src, out)
    assert.ok(existsSync(out), `${ext}: plik wynikowy istnieje`)
    assert.ok(result.sizeBytes > 0, `${ext}: niepusty plik`)
    assert.ok(
      Math.abs(result.durationS - 2) <= 0.5,
      `${ext}: czas trwania ±0,5 s (dostał ${result.durationS})`,
    )

    const stream = audioStream(out)
    assert.equal(stream.codec_name, 'aac', `${ext}: kodek`)
    assert.equal(stream.channels, 1, `${ext}: mono`)
    assert.equal(stream.sample_rate, '44100', `${ext}: 44,1 kHz`)

    const boxes = topLevelBoxes(out)
    assert.ok(
      boxes.indexOf('moov') !== -1 && boxes.indexOf('moov') < boxes.indexOf('mdat'),
      `${ext}: moov przed mdat`,
    )
    // Przepływność ~64 kb/s: 2 s => ok. 16 KB; próg 128 kb/s odcina błędne bitrate.
    assert.ok(
      result.sizeBytes < (128_000 / 8) * 2,
      `${ext}: bitrate powyżej 128 kb/s (${result.sizeBytes} B)`,
    )
  }
})

test('convertToAac: odrzuca plik, który nie jest dźwiękiem', async () => {
  const txt = join(dir, 'nie-audio.wav')
  writeFileSync(txt, 'to nie jest dźwięk')
  await assert.rejects(convertToAac(txt, join(dir, 'bad.m4a')), (err) => err instanceof ConversionError)
})

test('convertToAac: odrzuca nagranie dłuższe niż limit', async () => {
  const src = makeSource('wav', ['-c:a', 'pcm_s16le'])
  await assert.rejects(
    convertToAac(src, join(dir, 'too-long.m4a'), { maxDurationS: 1 }),
    (err) => err instanceof ConversionError && /za długie/i.test(err.message),
  )
})

test('probeDuration: zwraca czas trwania w sekundach; brak pliku to błąd', async () => {
  const src = makeSource('flac', ['-c:a', 'flac'])
  const d = await probeDuration(src)
  assert.ok(Math.abs(d - 2) <= 0.1, `czas ${d}`)
  await assert.rejects(probeDuration(join(dir, 'nie-ma.wav')))
})
