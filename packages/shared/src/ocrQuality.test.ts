/**
 * Testy oceny czytelności wyniku OCR (ADR-0061, logika „niewyraźny OCR”).
 * Bez DOM i sieci; teksty fikcyjne lub z domeny publicznej.
 */
import { describe, expect, it } from 'vitest'
import { assessOcrQuality } from './ocrQuality.js'

const cleanFr =
  "La messe internationale commence à 9h30 à la basilique. Le bureau d'accueil des pèlerins est ouvert " +
  'de 8h à 18h, sauf le dimanche. Merci de garder le silence près de la Grotte et de ne pas laisser vos sacs.'
const cleanPl =
  'Msza międzynarodowa zaczyna się o 9:30 w bazylice. Biuro obsługi pielgrzymów jest czynne od 8:00 do 18:00, ' +
  'z wyjątkiem niedzieli. Prosimy o zachowanie ciszy w pobliżu Groty i nie zostawianie bagażu bez opieki.'
const garbled = 'Lq rnfssq 1nt3rn4t q cqmrn3nc3 ä 9h3O ä lq bqs1l1qv3 Lf bvr3qv d qccv3 1l d3s p3l3r1ns 3st'

describe('assessOcrQuality', () => {
  it('czysty tekst francuski i polski → good', () => {
    expect(assessOcrQuality({ text: cleanFr, lang: 'fr' }).level).toBe('good')
    expect(assessOcrQuality({ text: cleanPl, lang: 'pl' }).level).toBe('good')
  })

  it('śmieciowy wynik OCR → unreadable', () => {
    const result = assessOcrQuality({ text: garbled, lang: 'fr' })
    expect(result.level).toBe('unreadable')
    expect(result.reasons).toContain('few-function-words')
  })

  it('krótki zniekształcony tekst → unreadable', () => {
    expect(assessOcrQuality({ text: '1nt3rn4t q bqs1l1qv3', lang: 'fr' }).level).toBe('unreadable')
  })

  // Review r1: tabliczki i rozkłady mają mało słów funkcyjnych, ale są czytelne — nie wolno ich blokować.
  it.each([
    ['pl', 'Msza święta godz. 9:30 Bazylika'],
    ['de', 'Öffnungszeiten Montag bis Freitag'],
    ['en', 'Opening hours Monday Friday 9am 5pm Gift shop closed Sunday'],
    ['fr', 'Toilettes'],
    ['fr', 'Le 9'],
  ] as const)('czysty krótki napis (%s: %s) nie jest unreadable', (lang, text) => {
    const result = assessOcrQuality({ text, lang })
    expect(result.level).toBe('good')
    expect(result.garbageRate).toBe(0)
  })

  it('wysoka pewność OCR i brak śmieci: długi tekst bez słów funkcyjnych → najwyżej poor', () => {
    const list = Array.from({ length: 25 }, (_, i) => `Pielgrzymka Lourdes Fatima Częstochowa ${i + 1}`).join(
      ' ',
    )
    expect(assessOcrQuality({ text: list, lang: 'pl', confidences: [0.97, 0.99] }).level).not.toBe(
      'unreadable',
    )
  })

  // Review r1: OCR ładuje tylko alfabet łaciński; łacińskie „podobieństwa” z cyrylicy czy greki to nie tekst.
  it('język o piśmie niełacińskim z tekstem w większości łacińskim → unreadable (wrong-script)', () => {
    const lookAlike = 'Mecca gaa naaomhnkib noyhhaetcr o 9:30 y 6asnhnkn. Bropo oбcnyrobybahna bnkphte'
    for (const lang of ['uk', 'ru', 'el'] as const) {
      const result = assessOcrQuality({ text: lookAlike, lang })
      expect(result.level).toBe('unreadable')
      expect(result.reasons).toContain('wrong-script')
    }
  })

  it('tekst w piśmie języka (cyrylica dla ru) nie dostaje wrong-script', () => {
    const ru = 'Месса для паломников начинается в 9:30 в базилике. Бюро открыто с 8:00 до 18:00.'
    expect(assessOcrQuality({ text: ru, lang: 'ru' }).reasons).not.toContain('wrong-script')
  })

  it('niska średnia pewność silnika obniża ocenę czytelnego tekstu do poor', () => {
    const result = assessOcrQuality({ text: cleanFr, lang: 'fr', confidences: [0.4, 0.5, 0.45, 0.5] })
    expect(result.level).toBe('poor')
    expect(result.reasons).toContain('low-confidence')
  })

  it('wysoka pewność nie ratuje śmieciowego tekstu', () => {
    expect(assessOcrQuality({ text: garbled, lang: 'fr', confidences: [0.99, 0.98] }).level).toBe(
      'unreadable',
    )
  })

  it('tekst z częścią zniekształconych słów → poor', () => {
    const half = `${cleanFr} ${garbled}`
    expect(assessOcrQuality({ text: half, lang: 'fr' }).level).toBe('poor')
  })

  it('litery spoza alfabetu języka (cyrylica w łacince, „đ”) liczą się jako śmieci', () => {
    // Wzór z OCR pisma odręcznego (tests/eval/translation/data): „Foдg”, „đans”, „beaиx”.
    const result = assessOcrQuality({ text: 'Foдg đans đonc beaиx', lang: 'fr' })
    expect(result.garbageRate).toBe(1)
  })

  it('cyrylica w tekście ukraińskim i łacińskie nazwy własne nie są śmieciami', () => {
    const cleanUk =
      'Меса для паломників починається о 9:30 у базиліці. Бюро обслуговування відкрите з 8:00 до 18:00, ' +
      'крім неділі. Просимо зберігати тишу біля Гроту і не залишати сумки без нагляду в Lourdes.'
    const result = assessOcrQuality({ text: cleanUk, lang: 'uk' })
    expect(result.garbageRate).toBe(0)
    expect(result.level).toBe('good')
  })

  it('OCR pisma odręcznego z ~10% błędnych słów → poor (kalibracja na book-eval)', () => {
    // Fragment wyniku OCR `en_ch1_4_images_handwriting-v2.pdf` (Verne, domena publiczna).
    const handwriting =
      'house in which Sheridan đied in 1814. 9e was one of the most noticeable members of the ' +
      'Reform Club, though he seemed always to avoick attracting attention; an enigmatical ' +
      'personage, about whom little was known, except that he was a polished man of the world. ' +
      'People said that he resembled Byron,—at least that his head was Byronic; but hie was a ' +
      'bearded, tranquil Byron, who might live on a thousand years without growing old. ' +
      'Certainly an Englissiman, it was more doubtful whether Phileas Fog was a Londoner. 9e'
    const result = assessOcrQuality({ text: handwriting, lang: 'en' })
    expect(result.level).toBe('poor')
    expect(result.reasons).toEqual(['garbage-tokens'])
  })

  it('języki bez listy słów funkcyjnych: czeskie słowa bez samogłosek i chiński nie są śmieciami', () => {
    const czech = 'Smrt přišla čtvrt hodiny před mší. Poutníci se shromáždili u baziliky v 9:30.'
    const cs = assessOcrQuality({ text: czech, lang: 'cs' })
    expect(cs.garbageRate).toBe(0)
    expect(cs.level).toBe('good')

    const zh = assessOcrQuality({ text: '朝圣者在九点三十分于大教堂前集合。请保持安静。', lang: 'zh' })
    expect(zh.level).toBe('good')

    // Cyfry w łacińskim słowie to nadal śmieć OCR, także w języku spoza siódemki.
    expect(assessOcrQuality({ text: '1nt3rn4t p0utn1c1', lang: 'cs' }).garbageRate).toBe(1)
  })

  it('zwraca metryki do wyświetlenia i kalibracji', () => {
    const result = assessOcrQuality({ text: cleanFr, lang: 'fr', confidences: [0.9, 0.8] })
    expect(result.meanConfidence).toBeCloseTo(0.85)
    expect(result.functionWordRate).toBeGreaterThan(0.2)
    expect(result.garbageRate).toBeLessThan(0.05)
  })
})

describe('review r2 — tabliczki z kodami i godzinami nie są nieczytelne', () => {
  it.each([
    ['fr', 'Ouvert 9h-18h'],
    ['fr', 'Porte N°3'],
    ['fr', 'Sortie A4'],
    ['fr', 'Quai 3B'],
    ['de', 'Ausgang B2'],
    ['it', 'Uscita 2A'],
    ['en', 'Opening hours 9:30am'],
    ['en', 'Gift shop open 9-5pm'],
    ['pl', 'Pokoje 2-osobowe'],
    ['pl', 'Msza godz.9:30 Bazylika'],
    ['fr', 'Lundi 9h-18h Mardi 9h-18h Mercredi 9h-18h Jeudi 9h-18h Vendredi 9h-12h'],
  ] as const)('%s „%s” → good', (lang, text) => {
    expect(assessOcrQuality({ text, lang }).level).toBe('good')
  })

  it('jeden dziwny token w krótkim napisie bez słów funkcyjnych → poor, nie unreadable', () => {
    expect(assessOcrQuality({ text: 'Sortie Q4x7', lang: 'fr' }).level).toBe('poor')
  })

  it('dwa i więcej zniekształconych tokenów bez słów funkcyjnych nadal → unreadable', () => {
    expect(assessOcrQuality({ text: 'Lq rnfssq 1nt3rn4t', lang: 'fr' }).level).toBe('unreadable')
  })
})

describe('review r3 — kody z tabliczek tylko wielkimi literami', () => {
  it('cyfry wstawione w słowa pisma odręcznego (Th3, rn4, 0f) nie udają kodów wyjść', () => {
    expect(assessOcrQuality({ text: 'Th3 rn4', lang: 'en' }).level).not.toBe('good')
    expect(assessOcrQuality({ text: 'th3 0f 4nd', lang: 'en' }).level).not.toBe('good')
  })
})
