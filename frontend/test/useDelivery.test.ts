/**
 * Tests for the YouTube description: the parts the studio fills in and the
 * [corchetes] it leaves. The inputs are lectura 22's.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { blanks, bookOf, chaptersFor, describeVideo, stamp, voiceCredit } from '../app/composables/useDelivery.ts'
import type { DeliveryInput } from '../app/composables/useDelivery.ts'

const lectura22: DeliveryInput = {
  video: 'ME01 Lectura 22 Belleza cuántica II: exuberancia',
  curso: 'ME',
  grupo: 1,
  titulo: 'Belleza cuántica II: exuberancia',
  libro: 'Wilczek Frank - El Mundo Como Obra De Arte.pdf',
  figuras: 6,
  citas: [{ personaje: 'Electrón', texto: 'Me pareces atractivo, pero necesito mi espacio' }],
  voces: { Electrón: { motor: 'elevenlabs', voz_nombre: 'Sarah' } },
  musica: { archivo: 'Bossa Antigua.mp3', titulo: 'Bossa Antigua', autor: 'Kevin MacLeod' },
  capitulos: [
    { at: 0, titulo: 'Belleza cuántica II: exuberancia' },
    { at: 82, titulo: '¿Qué quieren los electrones?' },
    { at: 239, titulo: '¡Carbono!' },
  ],
  duracion: 1080,
}

test('the book comes from the course file name', () => {
  assert.deepEqual(bookOf('../../libros/Wilczek Frank - El Mundo Como Obra De Arte.pdf'),
    { autor: 'Frank Wilczek', apellido: 'Wilczek', inicial: 'F.', titulo: 'El Mundo Como Obra De Arte' })
  assert.equal(bookOf('Apuntes.pdf').titulo, 'Apuntes')
})

test('timestamps read the way YouTube reads them', () => {
  assert.equal(stamp(0), '0:00')
  assert.equal(stamp(82.9), '1:22')
  assert.equal(stamp(3725), '1:02:05')
})

test('chapters need three, ten seconds apart, the first at 0:00', () => {
  assert.equal(chaptersFor(lectura22.capitulos, 1080).length, 3)
  assert.deepEqual(chaptersFor(lectura22.capitulos.slice(0, 2), 1080), [])
  const close = chaptersFor([{ at: 3, titulo: 'a' }, { at: 8, titulo: 'b' }, { at: 30, titulo: 'c' }, { at: 60, titulo: 'd' }], 100)
  assert.deepEqual(close.map(c => [c.at, c.titulo]), [[0, 'a'], [30, 'c'], [60, 'd']])
})

test('the voice credit names the tool, as 2.i asks', () => {
  assert.equal(voiceCredit(lectura22), 'La cita «Me pareces atractivo, pero necesito mi espacio» se lee con voz sintética (ElevenLabs).')
  assert.equal(voiceCredit({ citas: lectura22.citas, voces: { Electrón: { motor: 'manual' } } }), '')
})

test('the description for lectura 22, with what only the reader knows in brackets', () => {
  const text = describeVideo(lectura22)
  assert.ok(text.startsWith('ME01 Lectura 22 Belleza cuántica II: exuberancia\nUniversidad Nacional de Colombia · Modelos Estocásticos y Simulación · ME01'))
  assert.match(text, /del libro El Mundo Como Obra De Arte de Frank Wilczek/)
  assert.match(text, /CAPÍTULOS\n0:00 Belleza cuántica II: exuberancia\n1:22 ¿Qué quieren los electrones\?\n3:59 ¡Carbono!/)
  assert.match(text, /"Bossa Antigua" Kevin MacLeod\n\[la licencia/)
  assert.match(text, /Duración total: 18:00$/)
  assert.deepEqual(blanks(text).slice(0, 2), ['[nombre del profesor]', '[tu nombre]'])
})

test('saved music credits are used word for word', () => {
  const credits = '"Bossa Antigua" Kevin MacLeod (incompetech.com)\nLicensed under Creative Commons: By Attribution 4.0'
  const text = describeVideo({ ...lectura22, musica: { ...lectura22.musica!, creditos: credits }, lector: 'Ana', profesor: 'X' })
  assert.ok(text.includes(`MÚSICA\n${credits}\n`))
  assert.ok(!blanks(text).some(b => b.includes('licencia')))
})
