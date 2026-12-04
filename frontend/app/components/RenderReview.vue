<script setup lang="ts">
/**
 * Watch the video before it goes to YouTube.
 *
 * The guide has a list of what to check in the finished video (docs/5, «Revisa
 * el video antes de entregar»), and the console used to offer only a download
 * button. Here the video plays next to that list. The ticks are this
 * browser's, kept per render: a new render starts the list again, because it
 * is a new video.
 */
const props = defineProps<{ modified: string; chapters: { at: number; titulo: string }[] }>()

const CHECKS = [
  'Cada figura aparece mientras lees su pie, no después.',
  'Al volver de una figura, la flecha señala la línea donde sigues.',
  'Las figuras con texto dentro: lo leíste después del pie.',
  'Las citas suenan con su voz, en su lugar, y no se cortan.',
  'No hay frases cortadas ni repetidas entre una toma y la siguiente.',
  'La música se oye detrás de tu voz, sin taparla.',
  'Dura entre 5 y 25 minutos.',
]

const key = computed(() => `videolectura-revision:${props.modified}`)
// Shared, so «¿Qué sigo?» moves on as soon as the list is complete.
const shared = useReviewTicks()
const ticked = computed(() => shared.value[props.modified] ?? CHECKS.map(() => false))
watch(key, () => { shared.value = { ...shared.value, [props.modified]: loadTicks(props.modified, CHECKS.length) } }, { immediate: true })
function toggle(i: number) {
  const next = ticked.value.map((v, j) => (j === i ? !v : v))
  shared.value = { ...shared.value, [props.modified]: next }
  try { localStorage.setItem(key.value, JSON.stringify(next)) } catch { /* private window: the ticks just do not stay */ }
}
const done = computed(() => ticked.value.filter(Boolean).length)

const player = useTemplateRef<HTMLVideoElement>('player')
function jump(at: number) {
  const v = player.value
  if (!v) return
  v.currentTime = at
  void v.play()
}
</script>

<template>
  <section class="rounded-lg border border-score-grid bg-score-stave p-4">
    <div class="flex items-baseline gap-2 mb-3">
      <h3 class="text-[16px] font-semibold">Mira el video antes de entregarlo</h3>
      <span class="ml-auto text-[12px] tabular" :class="done === CHECKS.length ? 'text-[var(--color-voice-glaucon)]' : 'text-score-dim'">
        {{ done }} de {{ CHECKS.length }} revisado
      </span>
    </div>
    <div class="grid lg:grid-cols-[minmax(0,1fr)_340px] gap-4 items-start">
      <div class="grid gap-2 min-w-0">
        <!-- The finished file, as it will be uploaded. -->
        <video
          ref="player"
          :src="`/api/video/final.mp4?v=${encodeURIComponent(modified)}`"
          controls
          preload="metadata"
          class="w-full aspect-video rounded-[4px] bg-black"
        />
        <div v-if="chapters.length" class="flex flex-wrap gap-1.5">
          <UButton
            v-for="c in chapters"
            :key="c.at"
            size="xs"
            color="neutral"
            variant="outline"
            @click="jump(c.at)"
          ><span class="tabular text-score-dim">{{ clock(c.at) }}</span> {{ c.titulo }}</UButton>
        </div>
      </div>
      <ul class="grid gap-1.5">
        <li v-for="(c, i) in CHECKS" :key="i">
          <UCheckbox
            :model-value="ticked[i]"
            :label="c"
            :ui="{ label: ticked[i] ? 'text-[14px] text-score-dim' : 'text-[14px] text-highlighted' }"
            @update:model-value="toggle(i)"
          />
        </li>
      </ul>
    </div>
  </section>
</template>
