/**
 * Tests for reading a take's transcript: restarts, skipped text, and where in
 * the text a second of the take is. Transcripts are written by hand in the
 * shape the server sends (project.Alignment.Match).
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { cutWords, findRestarts, findSkips, progressAt, restartCut } from '../app/composables/useTranscripts.ts'
import type { HeardWord, Transcript } from '../app/composables/useTranscripts.ts'

/** Words at 0.4 s each, placed in `texto` by searching for them in order. */
function heard(texto: string, said: (string | [string, false])[]): Transcript {
  let t = 0
  let cursor = 0
  const palabras: HeardWord[] = said.map((x) => {
    const [w, inText] = Array.isArray(x) ? x : [x, true]
    const a = t
    t += 0.4
    if (!inText) return { w, a, b: a + 0.3, desde: -1, hasta: -1 }
    const at = texto.indexOf(w, cursor)
    cursor = at + w.length
    return { w, a, b: a + 0.3, desde: at, hasta: at + w.length }
  })
  return { texto, palabras, faltan: [] }
}

test('a phrase said twice is a restart, cut from the first go to the second', () => {
  const texto = 'el átomo de carbono forma cuatro enlaces'
  const t = heard(texto, ['el', 'átomo', 'de', ['el', false], ['átomo', false], ['de', false], 'carbono', 'forma', 'cuatro', 'enlaces'])
  // The match kept the first go; the second is the run outside the text.
  const [r, ...rest] = findRestarts(t)
  assert.equal(rest.length, 0)
  assert.equal(r!.words, 'el átomo de')
  assert.ok(Math.abs(r!.from - (0 - 0.05)) < 0.06, `from ${r!.from}`)
  assert.ok(Math.abs(r!.to - (1.2 - 0.08)) < 1e-9, `to ${r!.to}`)
})

test('the same restart, when the match kept the second go', () => {
  const texto = 'el átomo de carbono'
  const t = heard(texto, [['el', false], ['átomo', false], ['de', false], 'el', 'átomo', 'de', 'carbono'])
  const [r] = findRestarts(t)
  assert.equal(r!.first, 0)
  assert.equal(r!.last, 2)
})

test('a misheard word is not a restart', () => {
  const texto = 'el grafeno exhibe propiedades'
  const t = heard(texto, ['el', 'grafeno', ['exige', false], 'propiedades'])
  assert.deepEqual(findRestarts(t), [])
})

test('a single word said twice only counts when it is the same word', () => {
  const texto = 'la forma de la molécula'
  const t = heard(texto, ['la', 'forma', ['de', false], 'de', 'la', 'molécula'])
  assert.equal(findRestarts(t).length, 1)
})

test('a restart already cut is dealt with', () => {
  const texto = 'el átomo de carbono'
  const t = heard(texto, ['el', 'átomo', 'de', ['el', false], ['átomo', false], ['de', false], 'carbono'])
  const [r] = findRestarts(t)
  assert.ok(restartCut(r!, [{ from: 0, to: 1.15 }]))
  assert.ok(!restartCut(r!, [{ from: 0.5, to: 0.8 }]))
})

test('five words with nothing said in their place are a skip', () => {
  const texto = 'uno dos tres cuatro cinco seis siete ocho'
  const t = heard(texto, ['uno', 'dos', 'ocho'])
  t.faltan = [{ desde: 8, hasta: 33, texto: 'tres cuatro cinco seis siete' }]
  const [s, ...rest] = findSkips(t)
  assert.equal(rest.length, 0)
  assert.equal(s!.words, 5)
  assert.ok(Math.abs(s!.at - 0.7) < 1e-9)
})

test('a stretch Whisper misheard word for word is not a skip', () => {
  const texto = 'uno dos tres cuatro cinco seis siete ocho'
  const t = heard(texto, ['uno', 'dos', ['tras', false], ['cuarto', false], ['brinco', false], 'ocho'])
  t.faltan = [{ desde: 8, hasta: 33, texto: 'tres cuatro cinco seis siete' }]
  assert.deepEqual(findSkips(t), [])
})

test('text said at another point of the take is not a skip', () => {
  const texto = 'FIGURA 31 Harold Kroto en su elemento y luego'
  const t = heard(texto, ['y', 'luego', ['Figura', false], ['31', false], ['Harold', false], ['Kroto', false], ['en', false], ['su', false], ['elemento', false]])
  t.faltan = [{ desde: 0, hasta: 37, texto: 'FIGURA 31 Harold Kroto en su elemento' }]
  assert.deepEqual(findSkips(t), [])
})

test('a cut that takes out words of the text says which', () => {
  const texto = 'uno dos tres'
  const t = heard(texto, ['uno', 'dos', 'tres'])
  assert.deepEqual(cutWords(t, [{ from: 0.35, to: 0.75 }]).map(w => w.w), ['dos'])
})

test('progress follows the words placed in the text', () => {
  const texto = 'uno dos tres cuatro'
  const t = heard(texto, ['uno', ['eh', false], 'dos', 'tres', 'cuatro'])
  assert.equal(progressAt(t, -1), null)
  // Halfway through «dos» (0.8 to 1.1): offset 4 + 1.5 of 3 runes.
  assert.ok(Math.abs(progressAt(t, 0.95)! - 5.5 / 19) < 1e-9)
  assert.equal(progressAt(t, 99), 1)
})

test('words missing where there was time to say them are Whisper not hearing', () => {
  // Whisper heard nothing in the first 3 s: the opening was said, not skipped.
  const texto = 'Esa pregunta tiene sentido porque todos los electrones a diferencia'
  const t: Transcript = {
    texto,
    palabras: [
      { w: 'a', a: 3.2, b: 3.3, desde: 55, hasta: 56 },
      { w: 'diferencia', a: 3.6, b: 4.1, desde: 57, hasta: 67 },
    ],
    faltan: [{ desde: 0, hasta: 54, texto: 'Esa pregunta tiene sentido porque todos los electrones' }],
  }
  assert.deepEqual(findSkips(t), [])
})

test('cutting the first go of a restart does not count as cutting text', () => {
  const texto = 'el átomo de carbono'
  const t = heard(texto, ['el', 'átomo', 'de', ['el', false], ['átomo', false], ['de', false], 'carbono'])
  const [r] = findRestarts(t)
  assert.deepEqual(cutWords(t, [{ from: r!.from, to: r!.to }]), [])
})
