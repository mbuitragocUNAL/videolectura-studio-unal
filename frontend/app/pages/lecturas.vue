<script setup lang="ts">
/**
 * Every reading in lecturas/, and the way into one: record it, change how it
 * is prepared, or start a new one from a book. The ones already prepared come
 * first ("Tus lecturas"); the rest, preloaded per course from cursos/, below,
 * grouped by course.
 */
interface Entry {
  id: string
  numero: number
  titulo: string
  paginas: string
  curso: string
  nota?: string
  preparada: boolean
  renderizada?: boolean
  activa: boolean
  tomas: number
}

const lista = ref<Entry[]>([])
/** Until the first answer, «no hay lecturas» would be a lie. */
const cargando = ref(true)
const carpetaActiva = ref('')
const error = ref('')
const abriendo = ref('')

async function cargar() {
  try {
    const r = await $fetch<{ lecturas: Entry[]; carpetaActiva: string }>('/api/lecturas')
    lista.value = r.lecturas
    carpetaActiva.value = r.carpetaActiva
  } catch (e: any) {
    error.value = e?.data?.error ?? e?.message ?? String(e)
  } finally {
    cargando.value = false
  }
}
onMounted(cargar)

async function abrir(id: string) {
  abriendo.value = id
  error.value = ''
  try {
    await $fetch('/api/lecturas/activa', { method: 'POST', body: { id } })
    // The console holds the old reading in memory; a full load starts clean.
    window.location.href = '/'
  } catch (e: any) {
    error.value = e?.data?.error ?? e?.message ?? String(e)
    abriendo.value = ''
  }
}

const enLaLista = computed(() => lista.value.some(l => l.activa))

/** Where a reading stands in Preparar → Grabar → Renderizar, in the words of the steps. */
function etapa(l: Entry) {
  if (!l.preparada) return { label: 'Por preparar', tone: 'text-score-dim', dot: 'bg-score-edge' }
  if (l.renderizada) return { label: `Video listo · ${l.tomas} ${l.tomas === 1 ? 'toma' : 'tomas'}`, tone: 'text-[var(--color-voice-glaucon)]', dot: 'bg-[var(--color-voice-glaucon)]' }
  if (l.tomas) return { label: `Grabando · ${l.tomas} ${l.tomas === 1 ? 'toma' : 'tomas'}`, tone: 'text-highlighted', dot: 'bg-[var(--color-voice-zenon)]' }
  return { label: 'Lista para grabar', tone: 'text-highlighted', dot: 'bg-score-dim' }
}

const CURSOS: Record<string, string> = {
  ME: 'Modelos Estocásticos y Simulación',
  LP: 'Lenguajes de Programación',
}
const grupos = computed(() => {
  const out: { titulo: string; nota?: string; lecturas: Entry[] }[] = []
  const tuyas = lista.value.filter(l => l.preparada || l.activa)
  if (tuyas.length) out.push({ titulo: 'Tus lecturas', lecturas: tuyas })
  for (const l of lista.value.filter(l => !l.preparada && !l.activa)) {
    const titulo = CURSOS[l.curso] ?? (l.curso || 'Otras')
    let g = out.find(x => x.titulo === titulo)
    if (!g) {
      g = { titulo, nota: 'Elige la tuya, cambia el grupo por el tuyo en Preparar y guárdala.', lecturas: [] }
      out.push(g)
    }
    g.lecturas.push(l)
  }
  return out
})
</script>

<template>
  <div class="min-h-screen px-4 sm:px-8 py-6 sm:py-8 max-w-[880px] mx-auto">
    <div class="flex items-center gap-2 sm:gap-3 mb-8">
      <NuxtLink to="/" class="text-score-dim hover:text-highlighted text-sm flex items-center gap-1">
        <UIcon name="i-lucide-arrow-left" class="size-4" /> Estudio
      </NuxtLink>
      <div class="flex-1" />
      <HelpMenu pantalla="Lecturas" :aviso="error || null" />
      <ThemeMenu />
      <UButton to="/preparar" icon="i-lucide-plus" color="neutral" variant="subtle" aria-label="Nueva lectura">Nueva<span class="hidden sm:inline">&nbsp;lectura</span></UButton>
    </div>

    <h1 class="text-2xl font-semibold mb-1">Lecturas</h1>
    <p class="text-score-dim text-sm mb-6">
      Cada lectura pasa por tres pasos: prepararla, grabarla y renderizar el video.
      <template v-if="!enLaLista && carpetaActiva">
        En el estudio está abierta <b class="text-highlighted">{{ carpetaActiva }}</b>, una lectura que no está en esta lista.
      </template>
    </p>

    <UAlert v-if="error" color="error" variant="subtle" :title="error" class="mb-4" />

    <div v-if="cargando" class="text-score-dim text-sm py-10 text-center" role="status">
      Cargando las lecturas…
    </div>

    <div v-else-if="!lista.length && !error" class="text-score-dim text-sm py-10 text-center border border-dashed border-score-edge rounded-md">
      Todavía no hay lecturas. Empieza con «Nueva lectura».
    </div>

    <section v-for="g in grupos" :key="g.titulo" class="mb-8">
    <h2 class="text-[16px] font-semibold mb-1">{{ g.titulo }}</h2>
    <p v-if="g.nota" class="text-[12px] text-score-faint mb-3">{{ g.nota }}</p>
    <div class="flex flex-col gap-2">
      <div
        v-for="l in g.lecturas"
        :key="l.id"
        class="flex flex-wrap sm:flex-nowrap items-center gap-x-4 gap-y-3 px-4 py-3 rounded-md border"
        :class="l.activa ? 'border-signal/50 bg-score-stave' : 'border-score-grid hover:border-score-edge'"
      >
        <div class="text-[20px] font-semibold tabular w-9 shrink-0" :class="l.activa ? 'text-signal' : 'text-score-dim'">
          {{ String(l.numero).padStart(2, '0') }}
        </div>
        <div class="flex-1 min-w-0 basis-[calc(100%-4rem)] sm:basis-auto">
          <div class="text-[15px] font-medium">{{ l.titulo || l.id }}</div>
          <div class="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] mt-0.5">
            <span class="flex items-center gap-1.5" :class="etapa(l).tone">
              <span class="size-1.5 rounded-full" :class="etapa(l).dot" />{{ etapa(l).label }}
            </span>
            <span class="text-score-dim">páginas {{ l.paginas || '—' }}</span>
            <span v-if="l.activa" class="text-score-dim">abierta en el estudio</span>
          </div>
          <div v-if="l.nota" class="text-[12px] text-score-dim mt-1 line-clamp-2" :title="l.nota">{{ l.nota }}</div>
        </div>
        <div class="flex items-center gap-2 shrink-0 w-full sm:w-auto justify-end">
          <UButton
            :to="`/preparar?id=${l.id}`"
            :variant="l.preparada ? 'ghost' : 'solid'"
            color="neutral"
            icon="i-lucide-sliders-horizontal"
          >Preparar</UButton>
          <UButton
            v-if="l.preparada"
            :loading="abriendo === l.id"
            :variant="l.activa ? 'subtle' : 'solid'"
            color="neutral"
            icon="i-lucide-mic"
            @click="l.activa ? navigateTo('/') : abrir(l.id)"
          >{{ l.activa ? 'Volver al estudio' : l.tomas ? 'Seguir grabando' : 'Grabar' }}</UButton>
        </div>
      </div>
    </div>
    </section>
  </div>
</template>
