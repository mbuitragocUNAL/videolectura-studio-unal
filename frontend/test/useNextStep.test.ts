/**
 * Tests for «¿Qué sigo?»: one next step, in the order the work goes.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { nextStep } from '../app/composables/useNextStep.ts'
import type { NextStepInput } from '../app/composables/useNextStep.ts'

const ready: NextStepInput = {
  missing: [],
  flagged: [],
  video: { actual: true },
  rendering: null,
  review: { done: 7, total: 7 },
  description: { blanks: 0 },
}

test('a paragraph without a take comes first', () => {
  const s = nextStep({ ...ready, missing: [4, 9], video: null })
  assert.equal(s.text, 'Graba el ¶5.')
  assert.deepEqual(s.action, { kind: 'record', paragraph: 4 })
  assert.match(s.detail!, /Faltan 2/)
})

test('a take that would sound wrong comes before rendering', () => {
  const s = nextStep({
    ...ready, video: null,
    flagged: [
      { takeId: 7, paragraph: 2, flags: [{ label: 'lenta', severe: false }] },
      { takeId: 9, paragraph: 11, flags: [{ label: 'salta texto', severe: true }] },
    ],
  })
  assert.equal(s.text, 'Revisa el ¶12 en Montar: salta texto.')
  assert.deepEqual(s.action, { kind: 'take', takeId: 9 })
})

test('a minor flag does not hold rendering back, it is mentioned', () => {
  const s = nextStep({ ...ready, video: null, flagged: [{ takeId: 7, paragraph: 2, flags: [{ label: 'repite', severe: false }] }] })
  assert.equal(s.text, 'Renderiza el video.')
  assert.match(s.detail!, /la toma marcada/)
})

test('an outdated video says what changed', () => {
  const s = nextStep({ ...ready, video: { actual: false, cambios: { tomas: 2, preparacion: false } } })
  assert.equal(s.text, 'Vuelve a renderizar.')
  assert.match(s.detail!, /cambiaron 2 tomas/)
})

test('then the review list, then the description, then done', () => {
  assert.equal(nextStep({ ...ready, review: { done: 3, total: 7 } }).text, 'Mira el video y marca la lista de revisión.')
  assert.equal(nextStep({ ...ready, description: null }).text, 'Completa la descripción para YouTube.')
  assert.match(nextStep({ ...ready, description: { blanks: 2 } }).detail!, /Quedan 2 espacios/)
  const done = nextStep(ready)
  assert.equal(done.done, true)
  assert.match(done.detail!, /solo al profesor/)
})

test('a render in progress is all the line says', () => {
  const s = nextStep({ ...ready, missing: [1], rendering: 0.42 })
  assert.equal(s.text, 'Renderizando, 42 %.')
  assert.equal(s.action, undefined)
})
