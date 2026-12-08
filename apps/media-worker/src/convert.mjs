// Konwersja nagrań do AAC m4a (ADR-0069). Zero zależności: tylko wbudowane moduły Node.
// ffmpeg/ffprobe uruchamiane są przez execFile z tablicą argumentów — nigdy przez powłokę.
import { execFile } from 'node:child_process'
import { stat } from 'node:fs/promises'

/** Błąd konwersji z komunikatem po polsku. */
export class ConversionError extends Error {
  /**
   * @param {string} message Czytelny opis niepowodzenia.
   */
  constructor(message) {
    super(message)
    this.name = 'ConversionError'
  }
}

/**
 * Buduje argumenty ffmpeg dla docelowego pliku m4a: AAC-LC, mono, 64 kb/s,
 * 44,1 kHz, faststart, bez wideo.
 * @param {string} input Ścieżka pliku wejściowego.
 * @param {string} output Ścieżka pliku wynikowego.
 * @returns {string[]} Argumenty procesu ffmpeg.
 */
export function buildFfmpegArgs(input, output) {
  return [
    '-y',
    '-v',
    'error',
    '-i',
    input,
    '-map',
    '0:a:0',
    '-vn',
    '-c:a',
    'aac',
    '-b:a',
    '64k',
    '-ac',
    '1',
    '-ar',
    '44100',
    '-movflags',
    '+faststart',
    output,
  ]
}

/**
 * Uruchamia proces i zbiera wynik. Odmawia z błędem procesu (z dołączonym stderr)
 * albo znacznikiem przekroczenia limitu czasu.
 * @param {string} bin Nazwa lub ścieżka programu.
 * @param {string[]} args Argumenty bez powłoki.
 * @param {number} timeoutMs Limit czasu w milisekundach.
 * @returns {Promise<{ stdout: string, stderr: string }>}
 */
function run(bin, args, timeoutMs) {
  return new Promise((resolve, reject) => {
    execFile(
      bin,
      args,
      { timeout: timeoutMs, maxBuffer: 1024 * 1024, encoding: 'utf8', windowsHide: true },
      (error, stdout, stderr) => {
        if (error) {
          error.stderr = stderr
          error.stdout = stdout
          reject(error)
          return
        }
        resolve({ stdout, stderr })
      },
    )
  })
}

/**
 * Odczytuje czas trwania pliku w sekundach przez ffprobe.
 * @param {string} file Ścieżka pliku.
 * @param {{ ffprobeBin?: string, timeoutMs?: number }} [options]
 * @returns {Promise<number>} Czas trwania w sekundach (liczba > 0).
 * @throws {ConversionError} Gdy proces zawiedzie, przekroczy czas albo wynik nie jest liczbą > 0.
 */
export async function probeDuration(
  file,
  { ffprobeBin = process.env.FFPROBE_BIN || 'ffprobe', timeoutMs = 60000 } = {},
) {
  const args = ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file]
  let stdout
  try {
    stdout = (await run(ffprobeBin, args, timeoutMs)).stdout
  } catch (error) {
    if (error.killed) {
      throw new ConversionError('przekroczono limit czasu odczytu metadanych: ' + file)
    }
    const detail = (error.stderr || '').slice(-300)
    throw new ConversionError(
      'nie udało się odczytać czasu trwania: ' + file + (detail ? ' — ' + detail : ''),
    )
  }
  const duration = Number.parseFloat(String(stdout).trim())
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new ConversionError('nieprawidłowy czas trwania w pliku: ' + file)
  }
  return duration
}

/**
 * Konwertuje nagranie do AAC m4a i zwraca metadane wyniku.
 * @param {string} input Ścieżka pliku wejściowego.
 * @param {string} output Ścieżka pliku wynikowego.
 * @param {{ ffmpegBin?: string, ffprobeBin?: string, maxDurationS?: number, timeoutMs?: number }} [options]
 * @returns {Promise<{ durationS: number, sizeBytes: number }>}
 * @throws {ConversionError} Na każdym etapie niepowodzenia.
 */
export async function convertToAac(
  input,
  output,
  {
    ffmpegBin = process.env.FFMPEG_BIN || 'ffmpeg',
    ffprobeBin = process.env.FFPROBE_BIN || 'ffprobe',
    maxDurationS = 4 * 3600,
    timeoutMs = 20 * 60 * 1000,
  } = {},
) {
  const sourceDuration = await probeDuration(input, { ffprobeBin })
  if (sourceDuration > maxDurationS) {
    throw new ConversionError(
      'nagranie za długie: ' + Math.round(sourceDuration) + ' s, limit ' + maxDurationS + ' s',
    )
  }

  // Szybki koder AAC przy tym samym -b:a 64k nie dopełnia bitrate na prostym
  // materiale (cisza, pojedyncze tony), więc plik wynikowy bywa mniejszy niż
  // źródło VBR. Domyślny twoloop trzyma stały budżet i puchnie powyżej źródła.
  const args = buildFfmpegArgs(input, output)
  args.splice(args.length - 1, 0, '-aac_coder', 'fast')

  try {
    await run(ffmpegBin, args, timeoutMs)
  } catch (error) {
    if (error.killed) {
      throw new ConversionError('przekroczono limit czasu konwersji')
    }
    const detail = (error.stderr || '').slice(-300)
    throw new ConversionError('konwersja nieudana' + (detail ? ': ' + detail : ''))
  }

  let sizeBytes
  try {
    const info = await stat(output)
    sizeBytes = info.size
  } catch {
    throw new ConversionError('brak pliku wynikowego: ' + output)
  }
  if (sizeBytes <= 0) {
    throw new ConversionError('plik wynikowy jest pusty: ' + output)
  }

  const durationS = await probeDuration(output, { ffprobeBin })
  return { durationS, sizeBytes }
}
