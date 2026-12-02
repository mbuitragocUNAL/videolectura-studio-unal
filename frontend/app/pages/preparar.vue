<script setup lang="ts">
/**
 * Preparing a reading, by looking at the book.
 *
 * Everything lectura.toml says is chosen here against the pages themselves:
 * the chapter from the book's own index, where the reading starts and stops by
 * pointing at the line, which figures are shown and where they stay fixed, and
 * which quotations get a synthetic voice. Every change is re-analysed by
 * preparar/lector.py and drawn over the page, so what will happen is visible
 * before anything is written. Saving writes lectura.toml and prepares the
 * reading; the file stays the source of truth and can still be edited by hand.
 */
import type { PDFDocumentProxy } from 'pdfjs-dist'
import type { PageLine } from '~/components/PdfPage.vue'
import { type Chapter, chaptersOf, cropOf, loadPdf, stackedCropOf } from '~/composables/usePdf'

interface Linea { i: number; pag: number; t: string; tipo: string; p: number; x0: number; y0: number; x1: number; y1: number }
interface Figura {
  id: string; nombre: string; pagina: number | null; encontrada: boolean; pie: string
  omitida: boolean; persistente: boolean; menciones: number[]; enLaTira: boolean
  img?: number[]; imgPie?: number[] | null
  paginaImg?: number; pieCaja?: number[]
}
interface Analisis {
  titulo: string; libro: string; desde: number; hasta: number
  todas: Linea[]
  secciones: { i: number; t: string; pag: number }[]
  figuras: Figura[]
  eventos: { figura: string; modo: 'pie' | 'breve'; i: number }[]
  persistencias: { figura: string; desde: number; hasta: number; manual?: boolean }[]
  citas: { k: number; personaje: string; texto?: string; i?: number; iFin?: number; error?: string }[]
  /** What could be a quote for synthetic voice: block quotes first (with the speaker
   *  guessed from the sentence that introduces them), then phrases in «»; */
  candidatas: { i: number; iFin: number; texto: string; pag: number; personaje: string; bloque: boolean }[]
  duracion: Record<string, number>
  avisos: string[]
}

const route = useRoute()
const id = ref(String(route.query.id ?? ''))

/* ---------- configuration: the same shape as lectura.toml ---------- */

const config = reactive<any>({
  lectura: { curso: 'ME', grupo: 1, numero: 0, titulo: '', libro: '', paginas: '' },
  pantalla: { dpi: 200, ancho_figura: 0.38, segundos_figura: 3 },
  figuras: { detectar: true, persistente: true },
  figura: [] as any[],
  fija: [] as any[],
  cita: [] as any[],
  voces: {} as Record<string, { color?: string; descripcion?: string; motor?: string; voz?: string; voz_nombre?: string }>,
})

const shelf = ref<{ nombre: string; bytes: number }[]>([])
const bookUrl = ref('')
const bookName = ref('')
const doc = shallowRef<PDFDocumentProxy | null>(null)
const chapters = ref<Chapter[]>([])
const error = ref('')
const loading = ref(true)

async function loadShelf() {
  shelf.value = await $fetch('/api/libros')
}

async function openBook(url: string, name: string) {
  bookUrl.value = url
  bookName.value = name
  doc.value = null
  chapters.value = []
  try {
    const d = await loadPdf(url)
    doc.value = d
    chapters.value = await chaptersOf(d)
  } catch (e: any) {
    error.value = `No pude abrir el libro: ${e?.message ?? e}`
  }
}

function chooseShelfBook(name: string) {
  config.lectura.libro = name
  resetStretch()
  openBook(`/api/libros/${encodeURIComponent(name)}/archivo`, name)
}

const uploading = ref(false)
async function upload(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0]
  if (!file) return
  uploading.value = true
  error.value = ''
  try {
    const form = new FormData()
    form.append('file', file, file.name)
    await $fetch('/api/libros', { method: 'POST', body: form })
    await loadShelf()
    chooseShelfBook(file.name)
  } catch (e: any) {
    error.value = e?.data?.error ?? e?.message ?? String(e)
  } finally {
    uploading.value = false
  }
}

onMounted(async () => {
  try {
    await loadShelf()
    if (id.value) {
      const r = await $fetch<{ config: any; libroNombre: string; libroRuta: string }>(
        `/api/lecturas/${id.value}/config`)
      for (const key of Object.keys(r.config)) {
        if (Array.isArray(r.config[key])) config[key] = r.config[key]
        else config[key] = { ...(config[key] ?? {}), ...r.config[key] }
      }
      lastSaved.value = request.value
      const onShelf = shelf.value.find(b => b.nombre === r.libroNombre)
      if (onShelf) await openBook(`/api/libros/${encodeURIComponent(onShelf.nombre)}/archivo`, onShelf.nombre)
      else if (r.libroRuta) await openBook(`/api/lecturas/${id.value}/libro.pdf`, r.libroNombre)
    }
  } catch (e: any) {
    error.value = e?.data?.error ?? e?.message ?? String(e)
  } finally {
    loading.value = false
  }
})

/* ---------- pages ---------- */

function pagesOf(spec: string): number[] {
  const out: number[] = []
  for (const part of String(spec).replace(/\s/g, '').split(',')) {
    if (!part) continue
    const [a, b] = part.split('-').map(Number)
    if (!a) continue
    for (let p = a; p <= (b || a); p++) out.push(p)
  }
  return out
}
const pages = computed(() => pagesOf(config.lectura.paginas))

function resetStretch() {
  for (const k of ['desde', 'hasta', 'desde_i', 'hasta_i']) delete config.lectura[k]
  config.fija = []
}

function chooseChapter(c: Chapter) {
  config.lectura.paginas = c.hasta > c.pagina ? `${c.pagina}-${c.hasta}` : String(c.pagina)
  if (!config.lectura.titulo || chapters.value.some(x => x.titulo === config.lectura.titulo)) {
    config.lectura.titulo = c.titulo
  }
  resetStretch()
}
const chosenChapter = computed(() =>
  chapters.value.find(c => config.lectura.paginas === (c.hasta > c.pagina ? `${c.pagina}-${c.hasta}` : String(c.pagina))))

/* ---------- analysis, on every change ---------- */

const analysis = ref<Analisis | null>(null)
const analysing = ref(false)
const analysisError = ref('')

const request = computed(() => JSON.stringify({ config }))
/** What lectura.toml says now, to know whether there is anything unsaved. */
const lastSaved = ref('')
const dirty = computed(() => !id.value || request.value !== lastSaved.value)
let ticket = 0
async function analyse() {
  if (!config.lectura.libro || !pages.value.length) return
  const mine = ++ticket
  analysing.value = true
  try {
    const r = await $fetch<Analisis>(`/api/analizar${id.value ? `?id=${id.value}` : ''}`, {
      method: 'POST', body: JSON.parse(request.value),
    })
    if (mine !== ticket) return
    analysis.value = r
    analysisError.value = ''
  } catch (e: any) {
    if (mine === ticket) analysisError.value = e?.data?.error ?? e?.message ?? String(e)
  } finally {
    if (mine === ticket) analysing.value = false
  }
}
watchDebounced(request, analyse, { debounce: 650 })
watch(() => loading.value, v => { if (!v) analyse() })

const lines = computed(() => analysis.value?.todas ?? [])
const figureById = computed(() => new Map((analysis.value?.figuras ?? []).map(f => [f.id, f])))
const figureByName = computed(() => new Map((analysis.value?.figuras ?? []).map(f => [f.nombre, f])))

/* ---------- colours: figures and voices ---------- */

const PALETTE = ['#4fb0ff', '#ff9f45', '#45d98a', '#a98bff', '#ff5470', '#2ec4c4', '#f06bc4', '#c8c84a']
function figureColour(figId: string) {
  const i = (analysis.value?.figuras ?? []).findIndex(f => f.id === figId)
  return PALETTE[(i < 0 ? 0 : i) % PALETTE.length]!
}
const speakers = computed(() => [...new Set(config.cita.map((c: any) => (c.personaje ?? '').trim()).filter(Boolean))] as string[])
function voiceColour(name: string) {
  return config.voces[name]?.color || PALETTE[(speakers.value.indexOf(name) + 1) % PALETTE.length]!
}

/* ---------- what each line is, for the pages and the text ---------- */

const lineState = computed(() => {
  const a = analysis.value
  const map = new Map<number, { fija?: string; mencion?: boolean; cita?: string }>()
  if (!a) return map
  for (const p of a.persistencias) {
    for (let i = p.desde; i <= p.hasta; i++) map.set(i, { ...map.get(i), fija: figureColour(p.figura) })
  }
  for (const f of a.figuras) for (const i of f.menciones) map.set(i, { ...map.get(i), mencion: true })
  for (const c of a.citas) {
    if (c.i === undefined || c.iFin === undefined) continue
    for (let i = c.i; i <= c.iFin; i++) map.set(i, { ...map.get(i), cita: voiceColour(c.personaje) })
  }
  // The stretch being dragged out now, in the armed figure's own colour, so
  // the range is visible as you drag before it is committed.
  const r = dragRange.value
  const armed = fixing.value
  if (r && armed) {
    const colour = figureColour(figureByName.value.get(armed)?.id ?? armed)
    for (let i = r.lo; i <= r.hi; i++) map.set(i, { ...map.get(i), fija: colour })
  }
  return map
})

/* ---------- figures in the text view, at a glance ---------- */

// «Figura 26», «Lámina FF», «las Láminas VV y WW»: what lector.py counts as a mention.
const MENCION = /\b(Figuras?|Fig\.|Láminas?|Tablas?)\s+((?:\d+|[A-Z]{1,3})\b(?:\s*(?:,|y|e)\s*(?:\d+|[A-Z]{1,3})\b)*)/g
// «FIGURA 31. Harold Kroto…»: the first line of a caption.
const PIE_INICIO = /^\s*(FIGURAS?|Figuras?|FIG\.|Fig\.|LÁMINAS?|Láminas?|LAMINAS?|TABLAS?|Tablas?)\s+(\d+|[A-Z]{1,3})\b/

/** «Figura», «LÁMINAS», «Fig.» → the figure's name as the analysis has it. */
function figureNamed(word: string, ident: string) {
  const w = word.toLowerCase().replace(/s$/, '')
  const palabra = w.startsWith('fig') ? 'Figura' : w.startsWith('l') ? 'Lámina' : 'Tabla'
  return figureByName.value.get(`${palabra} ${ident}`)
}

/** A line's text cut where it names a figure, each mention with its figure's colour. */
function textSegments(t: string): { t: string; color?: string; nombre?: string }[] {
  const out: { t: string; color?: string; nombre?: string }[] = []
  let last = 0
  for (const m of t.matchAll(MENCION)) {
    const f = figureNamed(m[1]!, m[2]!.match(/\d+|[A-Z]{1,3}/)?.[0] ?? '')
    if (!f) continue
    out.push({ t: t.slice(last, m.index) })
    out.push({ t: m[0], color: figureColour(f.id), nombre: f.nombre })
    last = m.index! + m[0].length
  }
  out.push({ t: t.slice(last) })
  return out
}

/** Caption lines: which figure each belongs to, and whether it is the first line. */
const captionOf = computed(() => {
  const map = new Map<number, { nombre: string; color: string; first: boolean }>()
  let current: { nombre: string; color: string } | null = null
  for (const l of lines.value) {
    if (l.tipo !== 'pie') { current = null; continue }
    const m = l.t.match(PIE_INICIO)
    const f = m ? figureNamed(m[1]!, m[2]!) : null
    if (f) {
      current = { nombre: f.nombre, color: figureColour(f.id) }
      map.set(l.i, { ...current, first: true })
    } else if (current) {
      map.set(l.i, { ...current, first: false })
    }
  }
  return map
})

/** Where a figure starts being fixed on the right (2.f), to name it there. */
const fixedStarts = computed(() => {
  const map = new Map<number, { nombre: string; color: string }[]>()
  for (const p of analysis.value?.persistencias ?? []) {
    const f = figureById.value.get(p.figura)
    if (!f) continue
    map.set(p.desde, [...(map.get(p.desde) ?? []), { nombre: f.nombre, color: figureColour(f.id) }])
  }
  return map
})

function pageLines(page: number): PageLine[] {
  const a = analysis.value
  if (!a) return []
  return a.todas.filter(l => l.pag === page).map(l => ({
    ...l,
    estado: l.i >= a.desde && l.i <= a.hasta ? 'dentro' : 'fuera',
    ...lineState.value.get(l.i),
  }))
}

/* ---------- choosing by pointing ---------- */

const menu = ref<{ x: number; y: number; line: Linea } | null>(null)
const menuEl = useTemplateRef<HTMLElement>('menuEl')
onClickOutside(menuEl, () => { menu.value = null })

/**
 * While set, the figure is fixed to the right over the text selected with the
 * mouse (2.f). You shade the exact passage; the range is snapped to the lines
 * it touches, because the pipeline fixes a figure by line — the column that
 * carries the figure can only change between lines, not inside one.
 */
const fixing = ref<string | null>(null)

/** The line range the current mouse selection covers, for the live highlight:
 *  {lo, hi} as line indices, or null when nothing useful is selected. */
const dragRange = ref<{ lo: number; hi: number } | null>(null)

/**
 * The lines a Selection actually touches, as sorted {lo, hi} indices, or null.
 *
 * It asks each line element whether the selection's range intersects it,
 * rather than reading anchorNode/focusNode. Those two depend on the drag's
 * direction and, at the top edge of a line, resolve to the previous line's
 * text node — which pulled the range a line too high. Intersection is what the
 * eye sees shaded.
 */
function selectedLineRange(sel: Selection | null): { lo: number; hi: number } | null {
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null
  const range = sel.getRangeAt(0)
  let lo = Infinity
  let hi = -Infinity
  for (const el of document.querySelectorAll<HTMLElement>('[data-i]')) {
    if (!range.intersectsNode(el)) continue
    const i = Number(el.dataset.i)
    if (Number.isNaN(i)) continue
    if (i < lo) lo = i
    if (i > hi) hi = i
  }
  if (lo === Infinity) return null
  return { lo, hi }
}

/** While a figure is armed, keep the live highlight tracking the selection. */
function onSelectionChange() {
  if (!fixing.value) return
  dragRange.value = selectedLineRange(window.getSelection())
}
useEventListener(document, 'selectionchange', onSelectionChange)

/**
 * The selection is done: fix the figure over the lines it touched. Clears the
 * browser selection so the next drag starts clean, and disarms the figure.
 */
function commitSelection() {
  if (!fixing.value) return
  const r = selectedLineRange(window.getSelection())
  const figure = fixing.value
  dragRange.value = null
  if (r) {
    fixLines(figure, r.lo, r.hi)
    fixing.value = null
    window.getSelection()?.removeAllRanges()
  }
}

/** In the pages view there is no text to shade (the lines sit over a canvas),
 *  so a figure is fixed by clicking the first line, then the last. */
const pageAnchor = ref<number | null>(null)

/** While set, the next line clicked on the page (or in the text) becomes the
 *  reading's start or end. Choosing by pointing was hidden behind a menu on
 *  every line; now the field says «elige la línea» and the click does it. */
const picking = ref<'desde' | 'hasta' | null>(null)
function pick(which: 'desde' | 'hasta') {
  picking.value = picking.value === which ? null : which
  fixing.value = null
}
useEventListener(document, 'keydown', (e: KeyboardEvent) => {
  if (e.key !== 'Escape') return
  picking.value = null
  fixing.value = null
  dragRange.value = null
  pageAnchor.value = null
  menu.value = null
})

function onLine(line: Linea, e: MouseEvent) {
  if (picking.value) {
    if (picking.value === 'desde') startHere(line)
    else endHere(line)
    picking.value = null
    return
  }
  if (fixing.value) {
    if (pageAnchor.value === null) {
      pageAnchor.value = line.i
      dragRange.value = { lo: line.i, hi: line.i }
    } else {
      const lo = Math.min(pageAnchor.value, line.i)
      const hi = Math.max(pageAnchor.value, line.i)
      fixLines(fixing.value, lo, hi)
      fixing.value = null
      pageAnchor.value = null
      dragRange.value = null
    }
    return
  }
  menu.value = { x: e.clientX, y: e.clientY, line }
}

/**
 * Mouseup in the text view. With a figure armed it ends a shading selection;
 * otherwise a plain click (no selection) opens the line menu, and a real
 * selection is left for the quote box.
 */
function onTextLine(line: Linea, e: MouseEvent) {
  if (fixing.value) { commitSelection(); return }
  if (window.getSelection()?.toString()) return
  onLine(line, e)
}

function startHere(line: Linea) {
  config.lectura.desde_i = line.i
  delete config.lectura.desde
  menu.value = null
}
function endHere(line: Linea) {
  config.lectura.hasta_i = line.i
  delete config.lectura.hasta
  menu.value = null
}
/** The chapter's sections as one entry each: a heading set over two lines
 *  («Simetría III: Emmy Noether, / tiempo, energía y cordura») is one section. */
const sections = computed(() => {
  const out: { i: number; t: string; pag: number }[] = []
  for (const s of analysis.value?.secciones ?? []) {
    const last = out.at(-1)
    const prev = last ? lines.value.findIndex(l => l.i === s.i) : -1
    if (last && prev > 0 && lines.value[prev - 1]?.tipo === 'titulo' && lines.value[prev - 1]!.i >= last.i) {
      last.t = `${last.t} ${s.t}`.replace(/\s+/g, ' ')
      continue
    }
    out.push({ ...s })
  }
  return out
})
const sectionItems = computed(() => sections.value.map(s => ({ label: `${s.t} · p. ${s.pag}`, value: s.i })))

function startAtSection(i: number) {
  config.lectura.desde_i = i
  delete config.lectura.desde
}
/** The reading ends with the line before this heading. */
function endBeforeSection(i: number) {
  config.lectura.hasta_i = Math.max(0, i - 1)
  delete config.lectura.hasta
}
function wholePages() {
  for (const k of ['desde', 'hasta', 'desde_i', 'hasta_i']) delete config.lectura[k]
}

function paragraphRange(line: Linea) {
  const same = lines.value.filter(l => l.p === line.p)
  return { desde: same[0]?.i ?? line.i, hasta: same.at(-1)?.i ?? line.i }
}

/* ---------- figures ---------- */

function figureOverride(nombre: string) {
  let entry = config.figura.find((f: any) => f.nombre === nombre)
  if (!entry) {
    entry = { nombre }
    config.figura.push(entry)
  }
  return entry
}
function setFigure(nombre: string, key: string, value: unknown) {
  const entry = figureOverride(nombre)
  if (value === undefined || value === null || value === '') delete entry[key]
  else entry[key] = value
  if (Object.keys(entry).length === 1) config.figura = config.figura.filter((f: any) => f !== entry)
}
/** Fix a figure over an explicit stretch of lines. desde_i/hasta_i are line
 *  indices; the server turns them into text anchors (config_desde_peticion)
 *  and lector.py already produces a partial persistencia from them. */
function fixLines(nombre: string, lo: number, hi: number) {
  config.fija.push({ figura: nombre, desde_i: lo, hasta_i: hi })
}
/** The menu's shortcut: fix over the whole paragraph the line belongs to. */
function fixWholeParagraph(nombre: string, line: Linea) {
  const r = paragraphRange(line)
  fixLines(nombre, r.desde, r.hasta)
}
function fixedOf(nombre: string) {
  return config.fija
    .map((f: any, index: number) => ({ ...f, index }))
    .filter((f: any) => f.figura === nombre)
}
function fixedLabel(f: any) {
  const t = f.desde_i !== undefined ? lines.value[f.desde_i]?.t : f.desde
  const n = f.desde_i !== undefined && f.hasta_i !== undefined
    ? f.hasta_i - f.desde_i + 1
    : 0
  const head = (t ?? '').slice(0, 40)
  return n > 1 ? `${head}… (${n} líneas)` : head
}

const crops = reactive<Record<string, string>>({})
watch([doc, () => analysis.value?.figuras], async () => {
  const d = doc.value
  if (!d) return
  for (const f of analysis.value?.figuras ?? []) {
    const key = `${f.id}@${f.pagina}`
    if (!f.encontrada || !f.pagina || crops[key]) continue
    if (f.imgPie) crops[key] = await cropOf(d, f.pagina, f.imgPie, 320).catch(() => '')
    else if (f.paginaImg && f.img && f.pieCaja)  // split across two pages
      crops[key] = await stackedCropOf(d, f.paginaImg, f.img, f.pagina, f.pieCaja, 320).catch(() => '')
  }
}, { immediate: true })

/* ---------- quotations ---------- */

function addQuote(texto: string, personaje = '') {
  config.cita.push({ personaje: personaje.trim(), texto: texto.trim() })
  open[5] = true   // added from the page: show it where it landed
}
/** The text of the paragraph a line belongs to, as one string (hyphens joined). */
function paragraphText(line: Linea) {
  let out = ''
  for (const l of lines.value.filter(x => x.p === line.p && x.tipo !== 'pie')) {
    const t = l.t.trim()
    out = out.endsWith('-') ? out.slice(0, -1) + t : (out ? `${out} ${t}` : t)
  }
  return out
}
/** From the line menu: the whole paragraph is a quote. If it is one of the
 *  suggestions, its guessed speaker comes with it. */
function quoteParagraph(line: Linea) {
  const range = paragraphRange(line)
  const known = analysis.value?.candidatas.find(c => c.i <= range.hasta && c.iFin >= range.desde)
  addQuote(known?.texto ?? paragraphText(line), known?.personaje ?? '')
  menu.value = null
}
/** Where a configured quote sits, for its card. */
function quotePage(k: number) {
  const c = analysis.value?.citas.find(x => x.k === k)
  return c?.i !== undefined ? lines.value.find(l => l.i === c.i)?.pag : undefined
}
const selection = ref('')
function readSelection() {
  // While a figure is armed the shading means "fix it here", not "make a
  // quote"; commitSelection already consumed it.
  if (fixing.value) return
  const s = window.getSelection()?.toString().trim() ?? ''
  selection.value = s.split(/\s+/).length >= 2 ? s : ''
}
function quoteError(k: number) {
  return analysis.value?.citas.find(c => c.k === k)?.error
}
function voice(name: string) {
  if (!config.voces[name]) config.voces[name] = {}
  return config.voces[name]
}

/* ---------- saving ---------- */

function slug(s: string) {
  return s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
}
const pad = (n: number) => String(n || 0).padStart(2, '0')
const videoTitle = computed(() =>
  `${config.lectura.curso}0${config.lectura.grupo} Lectura ${pad(config.lectura.numero)} ${config.lectura.titulo}`)
const folder = computed(() => id.value || `${pad(config.lectura.numero)}-${slug(config.lectura.titulo)}`)

const saving = ref(false)
const saved = ref<{ titulo: string; lineas: number; figuras: number; citas: number; avisos: string[] } | null>(null)
const ready = computed(() => !!(config.lectura.libro && pages.value.length && config.lectura.numero && config.lectura.titulo))

async function save(): Promise<boolean> {
  saving.value = true
  error.value = ''
  saved.value = null
  try {
    // Voices nobody quotes any more are dropped rather than written.
    for (const name of Object.keys(config.voces)) if (!speakers.value.includes(name)) delete config.voces[name]
    saved.value = await $fetch(`/api/lecturas/${folder.value}`, { method: 'PUT', body: { config } })
    if (!id.value) {
      id.value = folder.value
      await navigateTo({ query: { id: folder.value } }, { replace: true })
    }
    // The anchors were rewritten as text on save; reload them so the next
    // analysis uses exactly what lectura.toml now says.
    const r = await $fetch<{ config: any }>(`/api/lecturas/${id.value}/config`)
    config.lectura = { ...config.lectura, ...r.config.lectura }
    for (const k of ['desde_i', 'hasta_i']) delete config.lectura[k]
    config.fija = r.config.fija ?? []
    lastSaved.value = request.value
    return true
  } catch (e: any) {
    error.value = e?.data?.error ?? e?.message ?? String(e)
    return false
  } finally {
    saving.value = false
  }
}

async function record() {
  await $fetch('/api/lecturas/activa', { method: 'POST', body: { id: id.value } })
  window.location.href = '/'
}

/* ---------- layout ---------- */

const view = ref<'paginas' | 'texto'>('paginas')
const right = useTemplateRef<HTMLElement>('right')
const { width: rightWidth } = useElementSize(right)
const pageWidth = computed(() => Math.max(280, Math.min(620, (rightWidth.value - 72) / 2)))
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`

const fueraDeRango = (s: number) => s < 300 || s > 1500

/* ---------- the steps as an accordion ---------- */

type StepState = 'hecho' | 'atencion' | 'pendiente' | 'opcional'
/** How each step stands and its one-line summary, for its closed row. */
const steps = computed<Record<number, { state: StepState; summary: string }>>(() => {
  const a = analysis.value
  const figs = a?.figuras ?? []
  const missing = figs.filter(f => !f.encontrada && !f.omitida).length
  const quoteErrors = (a?.citas ?? []).filter(c => c.error).length
  const dur = a?.duracion?.['150']
  const music = config.musica?.archivo
  return {
    1: { state: bookName.value ? 'hecho' : 'pendiente', summary: bookName.value || 'Elige el libro del estante o sube el PDF.' },
    2: { state: pages.value.length ? 'hecho' : 'pendiente',
         summary: pages.value.length ? `${config.lectura.paginas}${chosenChapter.value ? ` · ${chosenChapter.value.titulo}` : ''}` : 'Elige el capítulo o las páginas.' },
    3: { state: a ? 'hecho' : 'pendiente',
         summary: a ? `p. ${lines.value[a.desde]?.pag} → p. ${lines.value[a.hasta]?.pag} · «${(lines.value[a.desde]?.t ?? '').slice(0, 40)}»` : '' },
    4: { state: missing ? 'atencion' : 'hecho',
         summary: !figs.length ? 'El texto no nombra figuras.'
           : `${figs.length} ${figs.length === 1 ? 'figura' : 'figuras'}${missing ? ` · ${missing} sin su pie encontrado` : ''}` },
    5: { state: quoteErrors ? 'atencion' : config.cita.length || !a?.candidatas.length ? 'hecho' : 'pendiente',
         summary: quoteErrors ? `${quoteErrors} ${quoteErrors === 1 ? 'cita no se encuentra' : 'citas no se encuentran'} en el texto`
           : config.cita.length ? `${config.cita.length} ${config.cita.length === 1 ? 'cita' : 'citas'} · ${speakers.value.join(', ') || 'sin personaje'}`
             : a?.candidatas.length ? `${a.candidatas.length} sugeridas, ninguna elegida` : 'Sin citas.' },
    6: { state: !ready.value ? 'pendiente' : dur !== undefined && fueraDeRango(dur) ? 'atencion' : 'hecho',
         summary: dur !== undefined && fueraDeRango(dur) ? `Dura unos ${clock(dur)}: fuera de 5 a 25 minutos` : videoTitle.value },
    7: { state: 'opcional', summary: music ? `${music} · ${config.musica?.nivel ?? 14} dB bajo la voz` : 'Sin música.' },
  }
})

/** Which steps are open. The first time the reading loads, the first step that
 *  is not done opens; a reading that is all done opens closed, a list of summaries. */
const open = reactive<Record<number, boolean>>({})
const opened = ref(false)
watch([() => loading.value, analysis, () => bookName.value], () => {
  if (opened.value || loading.value) return
  if (bookName.value && !analysis.value && pages.value.length) return   // wait for the analysis
  opened.value = true
  const first = [1, 2, 3, 4, 5, 6].find(n => steps.value[n]!.state !== 'hecho')
  if (first) open[first] = true
}, { immediate: true })
const allOpen = computed(() => [1, 2, 3, 4, 5, 6, 7].every(n => open[n]))
function toggleAll() {
  const to = !allOpen.value
  for (const n of [1, 2, 3, 4, 5, 6, 7]) open[n] = to
}
</script>

<template>
  <div class="h-screen flex flex-col overflow-hidden">
    <header class="flex items-center gap-4 px-5 py-3 border-b border-score-grid">
      <NuxtLink to="/lecturas" class="text-score-dim hover:text-highlighted text-sm flex items-center gap-1">
        <UIcon name="i-lucide-arrow-left" class="size-4" /> Lecturas
      </NuxtLink>
      <div class="w-px h-5 bg-score-edge" />
      <div class="font-semibold">{{ id ? 'Preparar' : 'Nueva lectura' }}</div>
      <div class="text-score-dim text-sm truncate">{{ videoTitle }}</div>
      <div class="flex-1" />
      <HelpMenu pantalla="Preparar" :aviso="error || null" />
      <ThemeMenu />
      <span v-if="analysing" class="text-[11px] text-score-dim flex items-center gap-1">
        <UIcon name="i-lucide-loader-circle" class="size-3.5 animate-spin" /> analizando
      </span>
      <UButton :disabled="!ready" :loading="saving" color="primary" variant="solid" icon="i-lucide-save" @click="save">
        Guardar y preparar
      </UButton>
      <UButton v-if="saved && id" icon="i-lucide-mic" @click="record">Grabar</UButton>
    </header>

    <div class="flex-1 flex min-h-0">
      <!-- ================= controls ================= -->
      <aside class="w-[400px] shrink-0 border-r border-score-grid overflow-y-auto px-4 py-3 flex flex-col text-sm">
        <div class="flex items-center justify-between mb-1">
          <span class="text-[12px] text-score-dim">
            {{ [1, 2, 3, 4, 5, 6].filter(n => steps[n]!.state === 'hecho').length }} de 6 pasos listos
          </span>
          <UButton size="xs" variant="ghost" :icon="allOpen ? 'i-lucide-chevrons-down-up' : 'i-lucide-chevrons-up-down'" @click="toggleAll">
            {{ allOpen ? 'Cerrar todo' : 'Abrir todo' }}
          </UButton>
        </div>
        <UAlert v-if="error" color="error" variant="subtle" :title="error" class="shrink-0 mb-2" />
        <UAlert v-if="saved" color="success" variant="subtle" class="shrink-0 mb-2"
                :title="`Preparada: ${saved.lineas} líneas, ${saved.figuras} figuras, ${saved.citas} citas`"
                :description="saved.avisos.join(' · ') || 'lectura.toml escrito. Ya se puede grabar.'" />
        <!-- What the course's reading list asks beyond the pages (cursos/*.toml). -->
        <UAlert v-if="config.lectura.nota" color="primary" variant="subtle" icon="i-lucide-info" class="shrink-0 mb-2"
                title="Lo que pide el documento del curso" :description="config.lectura.nota" />

        <!-- 1. Libro -->
        <PrepStep v-model:open="open[1]" :n="1" title="Libro" :summary="steps[1]!.summary" :state="steps[1]!.state">
          <div class="flex flex-col gap-1">
            <button v-for="b in shelf" :key="b.nombre"
                    class="text-left px-2.5 py-1.5 rounded-[4px] border text-[13px] truncate"
                    :class="bookName === b.nombre ? 'border-signal/60 bg-score-stave text-highlighted' : 'border-score-grid text-score-dim hover:text-highlighted'"
                    @click="chooseShelfBook(b.nombre)">
              <UIcon name="i-lucide-book" class="size-3.5 mr-1 align-[-2px]" />{{ b.nombre }}
            </button>
            <div v-if="bookName && !shelf.some(b => b.nombre === bookName)"
                 class="px-2.5 py-1.5 rounded-[4px] border border-signal/60 bg-score-stave text-[13px] truncate">
              <UIcon name="i-lucide-book" class="size-3.5 mr-1 align-[-2px]" />{{ bookName }}
              <span class="text-score-dim">(fuera del estante)</span>
            </div>
            <label class="mt-1 inline-flex items-center gap-2 text-[12px] text-score-dim hover:text-highlighted cursor-pointer">
              <UIcon :name="uploading ? 'i-lucide-loader-circle' : 'i-lucide-upload'" class="size-4" :class="uploading && 'animate-spin'" />
              Subir un PDF
              <input type="file" accept="application/pdf" class="hidden" @change="upload">
            </label>
            <p class="text-[11px] text-score-faint">Los libros quedan en <code>libros/</code>, fuera de git.</p>
          </div>
        </PrepStep>

        <!-- 2. Páginas -->
        <PrepStep v-if="doc" v-model:open="open[2]" :n="2" title="Páginas" :summary="steps[2]!.summary" :state="steps[2]!.state">
          <p class="text-[12px] text-score-dim mb-2">Elige el capítulo en el índice del libro, o escribe las páginas del PDF.</p>
          <div class="max-h-[220px] overflow-y-auto border border-score-grid rounded-[4px] mb-2">
            <button v-for="c in chapters" :key="`${c.titulo}${c.pagina}`"
                    class="w-full text-left px-2.5 py-1 text-[13px] flex gap-2 hover:bg-score-stave"
                    :class="chosenChapter === c ? 'bg-score-stave text-highlighted' : 'text-score-dim'"
                    :style="{ paddingLeft: `${10 + (c.nivel - 1) * 14}px` }"
                    @click="chooseChapter(c)">
              <span class="flex-1 truncate">{{ c.titulo }}</span>
              <span class="tabular text-score-faint">{{ c.pagina }}–{{ c.hasta }}</span>
            </button>
            <div v-if="!chapters.length" class="px-2.5 py-2 text-[12px] text-score-faint">Este PDF no trae índice.</div>
          </div>
          <label class="flex items-center gap-2 text-[12px] text-score-dim">
            Páginas del PDF
            <UInput v-model="config.lectura.paginas" placeholder="207-218" class="flex-1" @change="resetStretch" />
          </label>
        </PrepStep>

        <!-- 3. Tramo: two fields, each with its line, its page and the two ways
             to set it (point at the line, or jump to a section). -->
        <PrepStep v-if="analysis" v-model:open="open[3]" :n="3" title="Dónde empieza y dónde termina" :summary="steps[3]!.summary" :state="steps[3]!.state">
          <div class="grid gap-2">
            <div
              v-for="k in (['desde', 'hasta'] as const)"
              :key="k"
              class="rounded-[6px] border p-2.5"
              :class="picking === k ? 'border-[var(--ui-warning)] bg-[var(--ui-warning)]/5' : 'border-score-grid'"
            >
              <div class="flex items-center gap-2 text-[12px]">
                <span class="size-2.5 rounded-[2px]" :class="k === 'desde' ? 'bg-[#2ba36b]' : 'bg-[#d9364f]'" />
                <b class="text-highlighted text-[13px]">{{ k === 'desde' ? 'Empieza' : 'Termina' }}</b>
                <span class="text-score-dim tabular">p. {{ lines[k === 'desde' ? analysis.desde : analysis.hasta]?.pag }}</span>
              </div>
              <p class="font-serif text-[14px] leading-snug mt-1 line-clamp-2">
                «{{ k === 'desde'
                  ? lines[analysis.desde]?.t
                  : lines[analysis.hasta]?.t }}»
              </p>
              <div class="flex flex-wrap items-center gap-1.5 mt-2">
                <UButton
                  size="xs"
                  :variant="picking === k ? 'solid' : 'subtle'"
                  :color="picking === k ? 'warning' : 'neutral'"
                  icon="i-lucide-mouse-pointer-click"
                  @click="pick(k)"
                >{{ picking === k ? 'Haz clic en la línea… (Esc cancela)' : 'Elegir en la página' }}</UButton>
                <USelect
                  v-if="sectionItems.length > 1"
                  size="xs"
                  class="min-w-0 flex-1"
                  :items="sectionItems"
                  :placeholder="k === 'desde' ? 'o al comienzo de una sección…' : 'o justo antes de una sección…'"
                  :model-value="undefined"
                  @update:model-value="(v: any) => k === 'desde' ? startAtSection(Number(v)) : endBeforeSection(Number(v))"
                />
              </div>
            </div>
          </div>
          <UButton size="xs" variant="link" class="px-0 mt-1" @click="wholePages">Usar las páginas completas</UButton>
        </PrepStep>

        <!-- 4. Figuras -->
        <PrepStep v-if="analysis" v-model:open="open[4]" :n="4" title="Figuras y láminas" :summary="steps[4]!.summary" :state="steps[4]!.state">
          <p class="text-[12px] text-score-dim mb-2">
            Primera mención: con su pie. Las siguientes: sin pie, {{ config.pantalla.segundos_figura }} s.
            Siempre con flecha al volver. La barra de color en la página marca dónde queda fija a la derecha (2.f).
          </p>
          <div v-if="!analysis.figuras.length" class="text-[12px] text-score-faint">El texto no nombra figuras.</div>
          <div v-for="f in analysis.figuras" :key="f.id" class="border border-score-grid rounded-[5px] p-2.5 mb-2"
               :class="f.omitida && 'opacity-50'">
            <div class="flex items-center gap-2 mb-1.5">
              <span class="w-2.5 h-2.5 rounded-full" :style="{ background: figureColour(f.id) }" />
              <b class="flex-1">{{ f.nombre }}</b>
              <USwitch :model-value="!f.omitida" size="xs" @update:model-value="v => setFigure(f.nombre, 'omitir', v ? undefined : true)" />
            </div>
            <img v-if="crops[`${f.id}@${f.pagina}`]" :src="crops[`${f.id}@${f.pagina}`]" class="w-full rounded-[3px] mb-1.5 bg-white">
            <div class="text-[12px] text-score-dim mb-1.5">
              <template v-if="f.encontrada">
                p. {{ f.paginaImg && f.paginaImg !== f.pagina ? `${f.paginaImg}–${f.pagina}` : f.pagina }}{{ f.enLaTira ? '' : ', fuera del pasaje' }} ·
                nombrada {{ f.menciones.length }} {{ f.menciones.length === 1 ? 'vez' : 'veces' }}
              </template>
              <span v-else class="text-[var(--ui-error)]">No encontré su pie. Indica la página del PDF:</span>
            </div>
            <div class="flex items-center gap-2 text-[12px]">
              <UInput :model-value="config.figura.find((x: any) => x.nombre === f.nombre)?.pagina ?? ''"
                      size="xs" class="w-20" placeholder="página"
                      @change="(e: Event) => setFigure(f.nombre, 'pagina', Number((e.target as HTMLInputElement).value) || undefined)" />
              <label class="flex items-center gap-1.5 text-score-dim">
                <USwitch size="xs" :model-value="f.persistente"
                         @update:model-value="v => setFigure(f.nombre, 'persistente', v ? undefined : false)" />
                fija donde la nombran
              </label>
            </div>
            <div class="mt-1.5 flex flex-wrap gap-1">
              <span v-for="x in fixedOf(f.nombre)" :key="x.index"
                    class="text-[11px] px-1.5 py-0.5 rounded-[3px] bg-score-stave border border-score-edge flex items-center gap-1">
                «{{ fixedLabel(x) }}…»
                <button class="text-score-dim hover:text-highlighted" @click="config.fija.splice(x.index, 1)">×</button>
              </span>
              <UButton size="xs" variant="ghost" :color="fixing === f.nombre ? 'warning' : 'neutral'" icon="i-lucide-pin"
                       @click="fixing = fixing === f.nombre ? null : f.nombre; dragRange = null; pageAnchor = null">
                {{ fixing === f.nombre ? 'Sombrea el texto…' : 'Fijar en un tramo' }}
              </UButton>
            </div>
          </div>
          <div class="flex items-center gap-2 text-[12px] text-score-dim mt-1">
            sin pie
            <UInput v-model.number="config.pantalla.segundos_figura" size="xs" type="number" class="w-14" /> s ·
            figura fija ocupa
            <UInput v-model.number="config.pantalla.ancho_figura" size="xs" type="number" step="0.02" class="w-16" />
          </div>
        </PrepStep>

        <!-- 5. Citas: the suggestions first (block quotes, with who speaks),
             then the quotes already chosen, each as a card in its voice's colour. -->
        <PrepStep v-if="analysis" v-model:open="open[5]" :n="5" title="Citas con voz sintética" :summary="steps[5]!.summary" :state="steps[5]!.state">
          <p class="text-[12px] text-score-dim mb-3">
            Lo que otra persona dijo o escribió, citado textualmente, suena con voz sintética (2.i).
            Agrega una sugerida, o haz clic en un párrafo de la página y elige «Es una cita».
          </p>

          <div v-if="analysis.candidatas.length" class="mb-3">
            <div class="text-[12px] text-score-dim mb-1.5">Sugeridas · {{ analysis.candidatas.length }}</div>
            <div
              v-for="c in analysis.candidatas"
              :key="c.i"
              class="flex items-start gap-2 rounded-[6px] border border-dashed border-score-edge p-2 mb-1.5"
            >
              <div class="flex-1 min-w-0">
                <div class="flex flex-wrap items-center gap-x-1.5 text-[12px] text-score-dim">
                  <b class="text-highlighted">{{ c.personaje || 'sin nombre' }}</b>
                  <span>· p. {{ c.pag }} · {{ c.bloque ? 'cita en bloque' : 'entre comillas' }}</span>
                </div>
                <p class="font-serif text-[13px] leading-snug mt-0.5 line-clamp-2">{{ c.texto }}</p>
              </div>
              <UButton size="xs" variant="subtle" icon="i-lucide-plus" @click="addQuote(c.texto, c.personaje)">Agregar</UButton>
            </div>
          </div>

          <div class="text-[12px] text-score-dim mb-1.5">
            {{ config.cita.length ? `Elegidas · ${config.cita.length}` : 'Todavía no hay citas elegidas.' }}
          </div>
          <div
            v-for="(c, k) in config.cita"
            :key="k"
            class="rounded-[6px] border border-score-grid p-2.5 mb-2"
            :style="{ borderLeft: `3px solid ${voiceColour(c.personaje)}` }"
          >
            <div class="flex items-center gap-2">
              <UInput v-model="c.personaje" size="xs" placeholder="¿Quién habla?" class="flex-1" list="personajes-de-la-lectura" />
              <span v-if="quotePage(k + 1)" class="text-[12px] text-score-dim tabular">p. {{ quotePage(k + 1) }}</span>
              <UButton size="xs" variant="ghost" icon="i-lucide-trash-2" aria-label="Quitar la cita" title="Quitar la cita" @click="config.cita.splice(k, 1)" />
            </div>
            <UTextarea v-model="c.texto" :rows="2" autoresize size="xs" class="w-full mt-1.5" />
            <label class="flex items-center gap-1.5 text-[12px] text-score-dim mt-1.5">
              <USwitch size="xs" :model-value="!!c.estilo_cita"
                       @update:model-value="(v: boolean) => c.estilo_cita = v || undefined" />
              En pantalla como cita (letra menor, sangría y versos)
            </label>
            <div v-if="quoteError(k + 1)" class="text-[12px] text-[var(--ui-error)] mt-1">{{ quoteError(k + 1) }}</div>
          </div>
          <datalist id="personajes-de-la-lectura">
            <option v-for="n in speakers" :key="n" :value="n" />
          </datalist>

          <VoiceCast v-if="id && speakers.length" :reading-id="id" :config="config" :speakers="speakers"
                     :colour="voiceColour" :dirty="dirty" :save="save" />
          <template v-else>
            <div v-for="name in speakers" :key="name" class="flex items-center gap-2 mb-1 text-[12px]">
              <input type="color" :value="voiceColour(name)" class="w-6 h-6 bg-transparent"
                     @input="(e: Event) => voice(name).color = (e.target as HTMLInputElement).value">
              <b class="w-24 truncate">{{ name }}</b>
              <UInput :model-value="config.voces[name]?.descripcion ?? ''" size="xs" class="flex-1"
                      placeholder="cómo suena: edad, oficio, ánimo"
                      @update:model-value="(v: string) => voice(name).descripcion = v" />
            </div>
            <div v-if="speakers.length" class="text-[11px] text-score-faint">
              Al guardar la lectura se pueden diseñar las voces y generar los clips aquí mismo.
            </div>
          </template>
        </PrepStep>

        <!-- 6. Datos -->
        <PrepStep v-if="doc" v-model:open="open[6]" :n="6" title="Datos del video" :summary="steps[6]!.summary" :state="steps[6]!.state">
          <div class="grid grid-cols-[70px_1fr] gap-x-2 gap-y-1.5 items-center text-[12px]">
            <span class="text-score-dim">Curso</span>
            <USelect v-model="config.lectura.curso" :items="['ME', 'LP']" size="xs" class="w-24" />
            <span class="text-score-dim">Grupo</span>
            <UInput v-model.number="config.lectura.grupo" type="number" size="xs" class="w-24" />
            <span class="text-score-dim">Lectura</span>
            <UInput v-model.number="config.lectura.numero" type="number" size="xs" class="w-24" placeholder="22" />
            <span class="text-score-dim">Título</span>
            <UInput v-model="config.lectura.titulo" size="xs" class="w-full" />
          </div>
          <div class="mt-2 text-[12px] text-score-dim">
            Título en YouTube (2.k):<br><b class="text-highlighted">{{ videoTitle }}</b>
          </div>
          <div v-if="analysis" class="mt-2 text-[12px] text-score-dim">
            Duración estimada:
            <span v-for="(s, ppm) in analysis.duracion" :key="ppm" class="mr-2"
                  :class="fueraDeRango(s) ? 'text-[var(--ui-warning)]' : 'text-highlighted'">
              {{ clock(s) }} <span class="text-score-faint">a {{ ppm }}</span>
            </span>
            <div class="text-score-faint">El lineamiento pide entre 5 y 25 minutos.</div>
          </div>
          <div class="mt-2 text-[11px] text-score-faint">Carpeta: <code>lecturas/{{ folder }}</code></div>
        </PrepStep>

        <!-- 7. Música -->
        <PrepStep v-if="analysis" v-model:open="open[7]" :n="7" title="Música de fondo" :summary="steps[7]!.summary" :state="steps[7]!.state">
          <MusicPicker :config="config" />
        </PrepStep>

        <section v-if="analysis?.avisos.length">
          <UAlert color="warning" variant="subtle" title="Avisos" :description="analysis.avisos.join(' · ')" />
        </section>
        <UAlert v-if="analysisError" color="error" variant="subtle" :title="analysisError" />
      </aside>

      <!-- ================= the book ================= -->
      <main ref="right" class="flex-1 min-w-0 flex flex-col">
        <div class="flex items-center gap-1 px-4 py-2 border-b border-score-grid text-[12px]">
          <button v-for="v in (['paginas', 'texto'] as const)" :key="v"
                  class="px-3 py-1 rounded-[3px]"
                  :class="view === v ? 'bg-inverted text-inverted font-semibold' : 'text-score-dim hover:text-highlighted'"
                  @click="view = v">{{ v === 'paginas' ? 'Páginas' : 'Texto' }}</button>
          <div class="flex-1" />
          <span class="flex items-center gap-3 text-[12px] text-score-dim">
            <span class="flex items-center gap-1"><span class="size-2.5 rounded-[2px] bg-[#2ba36b]" />empieza</span>
            <span class="flex items-center gap-1"><span class="size-2.5 rounded-[2px] bg-[#d9364f]" />termina</span>
            <span v-if="view === 'paginas'" class="flex items-center gap-1"><span class="size-2.5 rounded-[2px] bg-[#4fb0ff]/50" />nombra una figura</span>
            <span v-else class="flex items-center gap-1">
              <span class="flex"><span class="size-2.5 rounded-l-[2px] bg-[#4fb0ff]" /><span class="size-2.5 bg-[#ff9f45]" /><span class="size-2.5 rounded-r-[2px] bg-[#45d98a]" /></span>
              figuras, cada una en su color
            </span>
            <span class="flex items-center gap-1"><span class="size-2.5 rounded-[2px] bg-[#ff9f45]/60" />cita</span>
            <span>· clic en una línea para más</span>
          </span>
        </div>

        <div v-if="picking" class="px-4 py-2 bg-[var(--ui-warning)]/15 text-[13px]" role="status">
          Haz clic en la línea donde {{ picking === 'desde' ? 'empieza' : 'termina' }} la lectura.
          <button class="underline ml-2" @click="picking = null">cancelar</button>
        </div>
        <div v-if="fixing" class="px-4 py-2 bg-[var(--ui-warning)]/15 text-[13px]">
          <template v-if="view === 'texto'">
            Sombrea con el mouse el texto donde <b>{{ fixing }}</b> debe quedar fija a la derecha
            (el tramo se ajusta a las líneas que toque).
          </template>
          <template v-else>
            Haz clic en la primera línea y luego en la última donde <b>{{ fixing }}</b> debe quedar fija a la derecha.
            <span v-if="pageAnchor !== null" class="text-highlighted">Ahora elige la última línea.</span>
          </template>
          <button class="underline ml-2" @click="fixing = null; dragRange = null; pageAnchor = null">cancelar</button>
        </div>

        <div class="flex-1 overflow-y-auto px-6 py-8">
          <div v-if="loading" class="text-score-dim">Cargando…</div>
          <div v-else-if="!doc" class="text-score-dim max-w-md">
            Elige un libro del estante o sube el PDF. Después, el capítulo.
          </div>
          <div v-else-if="!pages.length" class="text-score-dim">Elige el capítulo o las páginas.</div>

          <div v-else-if="view === 'paginas'" class="flex flex-wrap gap-x-6 gap-y-10">
            <PdfPage v-for="p in pages" :key="p" :doc="doc" :page="p" :width="pageWidth"
                     :lines="pageLines(p)" :first="analysis?.desde" :last="analysis?.hasta"
                     @line="onLine" />
          </div>

          <div v-else class="max-w-[720px] font-serif text-[16px] leading-[1.6]" @mouseup="readSelection">
            <template v-for="l in lines" :key="l.i">
              <div v-if="l.i > 0 && l.pag !== lines[l.i - 1]?.pag"
                   class="font-sans text-[11px] text-score-faint my-3 border-t border-score-grid pt-1">p. {{ l.pag }}</div>
              <div :data-i="l.i"
                   class="relative pl-3 cursor-pointer rounded-[2px] hover:bg-score-tint/[0.04]"
                   :class="[
                     analysis && (l.i < analysis.desde || l.i > analysis.hasta) ? 'text-score-faint' : 'text-toned',
                     l.tipo === 'titulo' && 'font-semibold text-highlighted mt-3',
                     l.tipo === 'pie' && 'italic text-[14px] text-score-dim pr-2',
                     l.i === analysis?.desde && 'ring-1 ring-[#2ba36b]',
                     l.i === analysis?.hasta && 'ring-1 ring-[#d9364f]',
                     lineState.get(l.i)?.cita && 'bg-[#ff9f45]/15',
                   ]"
                   :style="captionOf.get(l.i) ? { background: `color-mix(in srgb, ${captionOf.get(l.i)!.color} 12%, transparent)` } : undefined"
                   @mouseup="(e: MouseEvent) => onTextLine(l, e)">
                <span v-if="lineState.get(l.i)?.fija" class="absolute left-0 top-0 bottom-0 w-[3px]"
                      :style="{ background: lineState.get(l.i)?.fija }" />
                <!-- Where a figure starts being fixed on the right: named, in its colour. -->
                <span
                  v-for="fx in fixedStarts.get(l.i) ?? []"
                  :key="fx.nombre"
                  class="not-italic font-sans text-[11px] font-semibold mr-1.5 px-1.5 py-px rounded-[3px] align-middle border"
                  :style="{ borderColor: fx.color, color: 'var(--ui-text-highlighted)' }"
                >{{ fx.nombre }} fija a la derecha</span>
                <!-- The first line of a caption says whose caption it is. -->
                <span
                  v-if="captionOf.get(l.i)?.first"
                  class="not-italic font-sans text-[11px] font-semibold mr-1.5 px-1.5 py-px rounded-[3px] align-middle text-score-on"
                  :style="{ background: captionOf.get(l.i)!.color }"
                >pie de la {{ captionOf.get(l.i)!.nombre }}</span>
                <!-- Each mention of a figure, marked in the figure's colour. -->
                <template v-for="(seg, n) in textSegments(l.t)" :key="n">
                  <mark
                    v-if="seg.color"
                    class="text-highlighted font-semibold rounded-[2px] px-0.5"
                    :style="{ background: `color-mix(in srgb, ${seg.color} 24%, transparent)`, borderBottom: `2px solid ${seg.color}` }"
                    :title="`${seg.nombre}: ver su tarjeta en el paso 4`"
                  >{{ seg.t }}</mark>
                  <template v-else>{{ seg.t }}</template>
                </template>
              </div>
            </template>
          </div>
        </div>

        <div v-if="selection" class="px-4 py-2 border-t border-score-grid flex items-center gap-3 text-[13px]">
          <span class="truncate flex-1 text-score-dim">«{{ selection }}»</span>
          <UButton size="xs" icon="i-lucide-quote" @click="addQuote(selection); selection = ''">Agregar como cita</UButton>
        </div>
      </main>
    </div>

    <!-- what a line can be: start, end, the paragraph of a figure -->
    <div v-if="menu" ref="menuEl"
         class="fixed z-50 bg-score-grid border border-score-edge rounded-[6px] shadow-2xl p-1 flex flex-col text-[13px] min-w-[220px]"
         :style="{ left: `${menu.x + 6}px`, top: `${menu.y + 6}px` }">
      <div class="px-2 py-1 text-[11px] text-score-dim truncate max-w-[300px]">«{{ menu.line.t }}»</div>
      <button class="menu-item" @click="startHere(menu.line)"><span class="size-2.5 rounded-[2px] bg-[#2ba36b]" /> La lectura empieza en esta línea</button>
      <button class="menu-item" @click="endHere(menu.line)"><span class="size-2.5 rounded-[2px] bg-[#d9364f]" /> La lectura termina en esta línea</button>
      <button class="menu-item" @click="quoteParagraph(menu.line)"><UIcon name="i-lucide-quote" /> Es una cita (todo el párrafo)</button>
      <template v-for="f in (analysis?.figuras ?? []).filter(x => x.encontrada && !x.omitida)" :key="f.id">
        <button class="menu-item" @click="fixWholeParagraph(f.nombre, menu!.line); menu = null">
          <UIcon name="i-lucide-pin" :style="{ color: figureColour(f.id) }" /> Fijar {{ f.nombre }} en todo este párrafo
        </button>
      </template>
    </div>
  </div>
</template>

<style scoped>
.menu-item {
  display: flex; align-items: center; gap: 8px; padding: 6px 8px; border-radius: 4px; text-align: left;
}
.menu-item:hover { background: var(--color-score-edge); }
</style>
