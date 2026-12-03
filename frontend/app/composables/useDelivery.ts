/**
 * The YouTube description of a reading, drafted from what the studio knows.
 *
 * The delivery asks for the book, the section and the pages, and credits for
 * the synthetic voice (2.i: which tool) and the music, with the attribution
 * its licence asks for. The studio knows most of that: the reading's
 * lectura.toml, the voices it used, the track's tags, and from the render
 * where each section starts. What it cannot know (who reads, the professor,
 * what the chapter is about, the edition of the book) is left in [corchetes]
 * for the reader to fill in, and the console points at them.
 *
 * Pure, at module level, tested in test/useDelivery.test.ts.
 */

export interface DeliveryInput {
  /** The course's video title: «ME01 Lectura 22 Belleza cuántica II: exuberancia». */
  video: string
  curso: string
  grupo: number
  titulo: string
  /** The PDF's file name: «Wilczek Frank - El Mundo Como Obra De Arte.pdf». */
  libro: string
  figuras: number
  citas: { personaje: string; texto: string }[]
  /** lectura.toml's [voces], by character. */
  voces: Record<string, { motor?: string; voz_nombre?: string }>
  musica: { titulo?: string; autor?: string; creditos?: string; archivo: string } | null
  capitulos: { at: number; titulo: string }[]
  /** Seconds, of the rendered video. */
  duracion: number | null
  lector?: string
  profesor?: string
}

export const COURSES: Record<string, string> = {
  ME: 'Modelos Estocásticos y Simulación',
  LP: 'Lenguajes de Programación',
}

const ENGINES: Record<string, string> = {
  elevenlabs: 'ElevenLabs',
  qwen: 'Qwen3-TTS',
}

/** «m:ss», or «h:mm:ss» past the hour: how YouTube reads a chapter. */
export function stamp(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

/**
 * The book's author and title from its file name, which the course hands out
 * as «Apellido Nombre - Título.pdf». Anything else is returned as the title.
 */
export function bookOf(file: string): { autor: string; apellido: string; inicial: string; titulo: string } {
  const base = file.replace(/^.*[/\\]/, '').replace(/\.pdf$/i, '').trim()
  const dash = base.indexOf(' - ')
  if (dash < 0) return { autor: '', apellido: '', inicial: '', titulo: base }
  const who = base.slice(0, dash).trim().split(/\s+/)
  const titulo = base.slice(dash + 3).trim()
  const apellido = who[0] ?? ''
  const nombres = who.slice(1)
  return {
    autor: [...nombres, apellido].join(' '),
    apellido,
    inicial: nombres[0] ? `${nombres[0][0]}.` : '',
    titulo,
  }
}

/**
 * YouTube only turns timestamps into chapters when the first is 0:00, there
 * are at least three, and each lasts ten seconds or more.
 */
export function chaptersFor(list: { at: number; titulo: string }[], total: number | null): { at: number; titulo: string }[] {
  const out: { at: number; titulo: string }[] = []
  for (const c of [...list].sort((a, b) => a.at - b.at)) {
    const last = out[out.length - 1]
    if (last && c.at - last.at < 10) continue
    out.push({ ...c })
  }
  if (out.length && total !== null && total - out[out.length - 1]!.at < 10) out.pop()
  if (out[0]) out[0].at = 0
  return out.length >= 3 ? out : []
}

const list = (xs: string[]) =>
  xs.length <= 1 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} y ${xs[xs.length - 1]}`

/** The sentence crediting the synthetic voices (2.i), or none when there are none. */
export function voiceCredit(input: Pick<DeliveryInput, 'citas' | 'voces'>): string {
  const tools = new Set<string>()
  const said: string[] = []
  for (const c of input.citas) {
    const v = input.voces[c.personaje]
    const tool = v?.motor ? ENGINES[v.motor] : undefined
    if (!tool) continue
    tools.add(tool)
    said.push(c.texto)
  }
  if (!said.length) return ''
  const how = `con voz sintética (${list([...tools])})`
  return said.length === 1
    ? `La cita «${said[0]}» se lee ${how}.`
    : `Las ${said.length} citas de otros personajes se leen ${how.replace('voz', 'voces').replace('sintética', 'sintéticas')}.`
}

export function describeVideo(input: DeliveryInput): string {
  const book = bookOf(input.libro)
  const course = COURSES[input.curso] ?? input.curso
  const code = `${input.curso}${String(input.grupo).padStart(2, '0')}`
  const lines: string[] = []

  lines.push(input.video)
  lines.push(`Universidad Nacional de Colombia · ${course} · ${code}`)
  lines.push(`Profesor: ${input.profesor?.trim() || '[nombre del profesor]'}`)
  lines.push(`Lectura: ${input.lector?.trim() || '[tu nombre]'}`)
  lines.push('')

  const from = book.autor ? `, del libro ${book.titulo} de ${book.autor}` : `, del libro ${book.titulo}`
  lines.push(`Lectura en voz alta de «${input.titulo}»${from}. [Dos o tres frases sobre de qué trata la sección.]`)

  const how: string[] = []
  if (input.figuras > 0) {
    how.push('Cada figura se muestra con su pie la primera vez que el texto la nombra y queda a la derecha mientras los párrafos hablan de ella.')
  }
  const voices = voiceCredit(input)
  if (voices) how.push(voices)
  // Quotes whose voice the studio cannot name still need their tool credited (2.i).
  else if (input.citas.some(c => !input.voces[c.personaje])) how.push('[Con qué herramienta se hicieron las voces sintéticas de las citas.]')
  if (how.length) {
    lines.push('')
    lines.push(how.join(' '))
  }

  const chapters = chaptersFor(input.capitulos, input.duracion)
  if (chapters.length) {
    lines.push('')
    lines.push('CAPÍTULOS')
    for (const c of chapters) lines.push(`${stamp(c.at)} ${c.titulo}`)
  }

  lines.push('')
  lines.push('REFERENCIA')
  const who = book.apellido ? `${book.apellido}, ${book.inicial} ` : ''
  lines.push(`${who}([año]). ${book.titulo} ([traductor], trad.). [Editorial]. Las figuras que aparecen en el video son las del libro.`)

  if (input.musica) {
    lines.push('')
    lines.push('MÚSICA')
    const m = input.musica
    if (m.creditos?.trim()) lines.push(m.creditos.trim())
    else {
      const name = m.titulo || m.archivo.replace(/\.[^.]+$/, '')
      lines.push(`"${name}"${m.autor ? ` ${m.autor}` : ''}`)
      lines.push('[la licencia de la pista y su enlace, como la pide la licencia]')
    }
  }

  if (input.duracion) {
    lines.push('')
    lines.push(`Duración total: ${stamp(input.duracion)}`)
  }
  return lines.join('\n')
}

/** The [corchetes] left to fill, in the order they appear. */
export function blanks(text: string): string[] {
  return [...text.matchAll(/\[[^\]\n]+\]/g)].map(m => m[0])
}
