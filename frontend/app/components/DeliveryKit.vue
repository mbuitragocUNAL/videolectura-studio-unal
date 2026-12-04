<script setup lang="ts">
/**
 * What the delivery asks for besides the video (4.3, 2.i, 2.j, 2.m): the
 * title in the course's format, a description with the book and the credits,
 * and a thumbnail. The studio drafts each from what it knows and hands them
 * over to copy; uploading and the email stay the reader's.
 *
 * The description is drafted by useDelivery and saved beside the video
 * (estudio/output/descripcion-youtube.txt). What only the reader knows is in
 * [corchetes], and the list under it says what is left.
 */
import { REPO } from '~/ayuda'

const props = defineProps<{
  /** Chapters and length of the video, from its render or the estimate. */
  chapters: { at: number; titulo: string }[]
  duration: number | null
}>()

const studio = useStudio()

/* ---------- what the reading says about itself ---------- */

interface Config {
  lectura?: { curso?: string; grupo?: number; titulo?: string; numero?: number }
  cita?: { personaje: string; texto: string }[]
  voces?: Record<string, { motor?: string; voz_nombre?: string }>
  musica?: { archivo?: string }
}
interface Track { nombre: string; titulo?: string; autor?: string; creditos?: string }

const config = ref<Config | null>(null)
const bookName = ref('')
const tracks = ref<Track[]>([])

async function loadConfig() {
  try {
    const list = await $fetch<{ activa: string }>('/api/lecturas')
    const r = await $fetch<{ config: Config; libroNombre: string }>(`/api/lecturas/${encodeURIComponent(list.activa)}/config`)
    config.value = r.config
    bookName.value = r.libroNombre
  } catch { config.value = null }
}
async function loadTracks() {
  tracks.value = await $fetch<Track[]>('/api/musica').catch(() => [])
}

const track = computed(() => {
  const name = config.value?.musica?.archivo
  return name ? tracks.value.find(t => t.nombre === name) ?? { nombre: name } : null
})

const title = computed(() => studio.reading.value?.lectura?.video ?? '')

/* ---------- the description ---------- */

// Who reads and who teaches are not in the reading; this browser remembers them.
const lector = ref('')
const profesor = ref('')
onMounted(() => {
  try {
    lector.value = localStorage.getItem('videolectura-lector') ?? ''
    profesor.value = localStorage.getItem('videolectura-profesor') ?? ''
  } catch { /* private window */ }
})
watch([lector, profesor], ([l, p]) => {
  try {
    localStorage.setItem('videolectura-lector', l)
    localStorage.setItem('videolectura-profesor', p)
  } catch { /* private window */ }
})

const draft = computed(() => {
  const about = studio.reading.value?.lectura
  if (!about && !config.value) return ''
  // Without lectura.toml (an older studio, or Preparar unreachable) the
  // reading's own header still gives the title, the book and the course.
  const c = config.value ?? {}
  const course = /^([A-Z]{2})(\d+)/.exec(title.value)
  return describeVideo({
    video: title.value,
    curso: c.lectura?.curso ?? course?.[1] ?? 'ME',
    grupo: c.lectura?.grupo ?? Number(course?.[2] ?? 1),
    titulo: c.lectura?.titulo ?? about?.titulo ?? '',
    libro: bookName.value || about?.libro || '',
    figuras: studio.reading.value?.figuras?.length ?? 0,
    citas: c.cita ?? studio.quotes.value.map(q => ({ personaje: q.personaje, texto: '' })),
    voces: c.voces ?? {},
    musica: track.value
      ? { archivo: track.value.nombre, titulo: track.value.titulo, autor: track.value.autor, creditos: track.value.creditos }
      : null,
    capitulos: props.chapters,
    duracion: props.duration,
    lector: lector.value,
    profesor: profesor.value,
  })
})

/** The text in the box: the saved file once there is one, else the draft. */
const text = ref('')
const saved = ref<string | null>(null)
const saving = ref(false)
async function loadDescription() {
  const r = await $fetch<{ existe: boolean; texto?: string }>('/api/entrega/descripcion').catch(() => ({ existe: false, texto: undefined }))
  saved.value = r.existe ? r.texto ?? '' : null
}
/** Whether the box still follows the draft: until the reader edits or saves it. */
let following = true
watch(saved, (s) => {
  if (s === null) return
  text.value = s
  following = false
})
watch(draft, (d) => { if (following) text.value = d }, { immediate: true })
function onEdit(v: string) {
  text.value = v
  following = false
}

const dirty = computed(() => text.value !== (saved.value ?? ''))
async function save() {
  saving.value = true
  try {
    const r = await $fetch<{ texto: string }>('/api/entrega/descripcion', { method: 'PUT', body: { texto: text.value } })
    saved.value = r.texto
    // «¿Qué sigo?» reads the same text.
    useState<string | null | undefined>('descripcion-guardada').value = r.texto
  } finally { saving.value = false }
}
const confirmingRedraft = ref(false)
function redraft() {
  text.value = draft.value
  following = saved.value === null
  confirmingRedraft.value = false
}

const left = computed(() => blanks(text.value))

/* ---------- the music's credits ---------- */

const creditsDraft = ref('')
const savingCredits = ref(false)
watch(track, (t) => {
  if (t && !t.creditos && !creditsDraft.value) {
    creditsDraft.value = `"${t.titulo ?? t.nombre.replace(/\.[^.]+$/, '')}"${t.autor ? ` ${t.autor}` : ''}\n`
  }
}, { immediate: true })
async function saveCredits() {
  const t = track.value
  if (!t) return
  savingCredits.value = true
  try {
    await $fetch(`/api/musica/${encodeURIComponent(t.nombre)}/creditos`, { method: 'PUT', body: { texto: creditsDraft.value } })
    await loadTracks()
    // The new credits go into the draft; a text still on the old draft follows it.
  } finally { savingCredits.value = false }
}

/* ---------- copying ---------- */

const copied = ref<string | null>(null)
async function copy(what: string, value: string) {
  try {
    await navigator.clipboard.writeText(value)
    copied.value = what
    setTimeout(() => { if (copied.value === what) copied.value = null }, 1800)
  } catch { copied.value = null }
}

/* ---------- the thumbnail ---------- */

const thumb = ref<{ existe: boolean; modificado?: string } | null>(null)
const thumbForm = ref({ titulo: '', destacado: '', linea: '', figura: '' })
const drawing = ref(false)
const thumbError = ref('')
async function loadThumb() {
  thumb.value = await $fetch<{ existe: boolean; modificado?: string }>('/api/miniatura').catch(() => null)
}
watch(() => config.value?.lectura?.titulo, (t) => {
  if (!t || thumbForm.value.titulo) return
  // «Belleza cuántica II: exuberancia» reads as a title and a word to stress.
  const [a, b] = t.split(/:\s+/, 2)
  thumbForm.value.titulo = (a ?? t).trim()
  thumbForm.value.destacado = (b ?? '').trim()
}, { immediate: true })
const NONE = '—'
const figureItems = computed(() => [
  { label: 'Sin figura', value: NONE },
  ...(studio.reading.value?.figuras ?? []).map(f => ({ label: studio.figureName(f.id), value: f.id })),
])
async function drawThumb() {
  drawing.value = true
  thumbError.value = ''
  try {
    thumb.value = await $fetch('/api/miniatura', {
      method: 'POST',
      body: { ...thumbForm.value, figura: thumbForm.value.figura === NONE ? '' : thumbForm.value.figura },
    })
  } catch (e: unknown) {
    thumbError.value = (e as { data?: { error?: string } })?.data?.error ?? 'No pude dibujar la miniatura.'
  } finally { drawing.value = false }
}

onMounted(() => { void loadConfig(); void loadTracks(); void loadDescription(); void loadThumb() })
</script>

<template>
  <section class="rounded-lg border border-score-grid bg-score-stave p-4 grid gap-5">
    <div class="flex items-baseline gap-3">
      <h3 class="text-[16px] font-semibold">Entregar</h3>
      <span class="text-[12px] text-score-dim">Lo que pide la entrega, listo para copiar. Subirlo y escribir el correo te toca a ti.</span>
      <a :href="`${REPO}/blob/main/docs/6-entregar.md`" target="_blank" class="ml-auto text-[12px] text-score-dim underline underline-offset-2 hover:text-highlighted">La entrega paso a paso</a>
    </div>

    <!-- 1 · title and settings -->
    <div class="grid gap-1.5">
      <div class="text-[12px] font-semibold text-score-dim">1 · Súbelo a YouTube</div>
      <div class="flex items-center gap-2 rounded-[4px] border border-score-grid bg-score-bg px-3 py-2">
        <span class="text-[12px] text-score-dim shrink-0">Título</span>
        <span class="text-[14px] font-semibold text-highlighted truncate">{{ title || '—' }}</span>
        <UButton class="ml-auto shrink-0" size="xs" color="neutral" variant="outline" :icon="copied === 'title' ? 'i-lucide-check' : 'i-lucide-copy'" :disabled="!title" @click="copy('title', title)">
          {{ copied === 'title' ? 'Copiado' : 'Copiar' }}
        </UButton>
      </div>
      <p class="text-[12px] text-score-dim">
        Video estándar (no <i>Short</i>), 1080p, <b class="text-highlighted">no es contenido para niños</b>, y la visibilidad que pida el profesor.
      </p>
    </div>

    <!-- 2 · description -->
    <div class="grid gap-2">
      <div class="flex items-center gap-2">
        <span class="text-[12px] font-semibold text-score-dim">2 · La descripción</span>
        <span v-if="saved !== null && !dirty" class="text-[12px] text-score-faint">guardada en estudio/output/descripcion-youtube.txt</span>
        <span v-else-if="dirty" class="text-[12px] text-warning">sin guardar</span>
        <span class="ml-auto flex items-center gap-1.5">
          <template v-if="confirmingRedraft">
            <span class="text-[12px] text-score-dim">¿Reemplazar tu texto por un borrador nuevo?</span>
            <UButton size="xs" color="neutral" variant="soft" @click="redraft">Reemplazar</UButton>
            <UButton size="xs" color="neutral" variant="ghost" @click="confirmingRedraft = false">No</UButton>
          </template>
          <UButton v-else size="xs" color="neutral" variant="ghost" icon="i-lucide-rotate-ccw" :disabled="text === draft" @click="saved === null && !dirty ? redraft() : (confirmingRedraft = true)">
            Volver a generar
          </UButton>
          <UButton size="xs" color="neutral" variant="outline" :loading="saving" :disabled="!dirty" @click="save">Guardar</UButton>
          <UButton size="xs" color="neutral" variant="solid" :icon="copied === 'desc' ? 'i-lucide-check' : 'i-lucide-copy'" :disabled="!text" @click="copy('desc', text)">
            {{ copied === 'desc' ? 'Copiado' : 'Copiar' }}
          </UButton>
        </span>
      </div>
      <div class="grid sm:grid-cols-2 gap-2">
        <UInput v-model="lector" size="sm" placeholder="Tu nombre, como va en «Lectura:»" aria-label="Quién lee" />
        <UInput v-model="profesor" size="sm" placeholder="El profesor, como va en «Profesor:»" aria-label="El profesor" />
      </div>
      <UTextarea :model-value="text" :rows="14" autoresize :maxrows="26" class="w-full font-mono" :ui="{ base: 'text-[13px] leading-[1.55]' }" aria-label="La descripción del video" @update:model-value="v => onEdit(String(v))" />
      <p v-if="left.length" class="text-[12px] text-warning">
        Te falta completar: {{ left.join(' · ') }}
      </p>
      <p v-else-if="text" class="text-[12px] text-[var(--color-voice-glaucon)]">Completa: no quedan [corchetes].</p>
      <p v-if="!props.chapters.length" class="text-[12px] text-score-dim">
        Sin capítulos: YouTube los pide desde 0:00, al menos tres y de 10 s o más, y esta lectura no tiene tantas secciones.
      </p>

      <!-- The licence's own words, kept with the track for every reading that uses it. -->
      <div v-if="track && !track.creditos" class="grid gap-1.5 rounded-[4px] border border-dashed border-score-edge p-3">
        <div class="text-[12px] text-score-dim">
          Los créditos de <b class="text-highlighted">{{ track.titulo ?? track.nombre }}</b>, con la atribución exacta que pide su licencia
          (para CC BY: título, autor, fuente y licencia). Se guardan con la pista y sirven para todas las lecturas que la usen.
        </div>
        <UTextarea v-model="creditsDraft" :rows="3" autoresize class="w-full font-mono" :ui="{ base: 'text-[13px]' }" aria-label="Créditos de la música" />
        <UButton class="justify-self-start" size="xs" color="neutral" variant="outline" :loading="savingCredits" :disabled="!creditsDraft.trim()" @click="saveCredits">
          Guardar los créditos de la pista
        </UButton>
      </div>
    </div>

    <!-- 3 · thumbnail -->
    <div class="grid gap-2">
      <div class="text-[12px] font-semibold text-score-dim">3 · La miniatura <span class="font-normal">(opcional)</span></div>
      <div class="grid md:grid-cols-[minmax(0,1fr)_320px] gap-4 items-start">
        <div class="grid gap-2">
          <div class="grid sm:grid-cols-2 gap-2">
            <UFormField label="Título" size="sm"><UInput v-model="thumbForm.titulo" size="sm" class="w-full" /></UFormField>
            <UFormField label="Destacado" hint="la línea grande" size="sm"><UInput v-model="thumbForm.destacado" size="sm" class="w-full" /></UFormField>
          </div>
          <UFormField label="De qué trata" hint="pocas palabras" size="sm">
            <UInput v-model="thumbForm.linea" size="sm" class="w-full" placeholder="Diamante · grafeno · nanotubos" />
          </UFormField>
          <UFormField label="Figura a la derecha" size="sm">
            <USelect v-model="thumbForm.figura" :items="figureItems" size="sm" class="w-full" placeholder="Sin figura" />
          </UFormField>
          <div class="flex items-center gap-2">
            <UButton size="sm" color="neutral" variant="outline" icon="i-lucide-image" :loading="drawing" :disabled="!thumbForm.titulo.trim()" @click="drawThumb">
              {{ thumb?.existe ? 'Volver a dibujarla' : 'Dibujar la miniatura' }}
            </UButton>
            <span v-if="thumbError" class="text-[12px] text-[var(--color-voice-zenon)]">{{ thumbError }}</span>
          </div>
        </div>
        <div class="grid gap-1.5">
          <img
            v-if="thumb?.existe"
            :src="`/api/miniatura.png?v=${encodeURIComponent(thumb.modificado ?? '')}`"
            alt="La miniatura del video"
            class="w-full aspect-video rounded-[4px] border border-score-grid bg-black object-cover"
          >
          <div v-else class="w-full aspect-video rounded-[4px] border border-dashed border-score-edge grid place-items-center text-[12px] text-score-faint">
            1280 × 720
          </div>
          <UButton v-if="thumb?.existe" :to="`/api/miniatura.png?v=${encodeURIComponent(thumb.modificado ?? '')}`" external download="miniatura.png" size="xs" color="neutral" variant="ghost" icon="i-lucide-download" class="justify-self-start">
            Descargar la miniatura
          </UButton>
        </div>
      </div>
    </div>

    <!-- 4 · the email -->
    <div class="grid gap-1">
      <div class="text-[12px] font-semibold text-score-dim">4 · El correo</div>
      <p class="text-[14px]">
        Responde el correo «Ganador y elegibles…» <b class="text-highlighted">solo al profesor</b>, con el enlace de YouTube, dentro del plazo que da ese correo.
      </p>
    </div>
  </section>
</template>
