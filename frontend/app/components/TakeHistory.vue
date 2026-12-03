<script setup lang="ts">
import type { Take } from '~/composables/useStudio'

/**
 * Every take of the chosen paragraph, newest first.
 *
 * The list only ever showed "4×" beside a paragraph: how many times, not which
 * one is used, how long each was, or what they sounded like. The render uses
 * the newest; the rest stay on disk and come back if the newer ones are
 * deleted. Here each can be heard, so choosing which to keep is listening,
 * not guessing.
 */
const props = defineProps<{ paragraph: number }>()

const studio = useStudio()
const transport = useTransport()

const takes = computed(() => [...studio.takesOfParagraph(props.paragraph)].reverse())
const inUse = computed(() => studio.takeOfParagraph(props.paragraph)?.id ?? null)

const kept = (t: Take) => Math.max(0, t.duration - (t.cuts ?? []).reduce((s, c) => s + (c.to - c.from), 0))

const when = (iso: string) => {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const today = new Date().toDateString() === d.toDateString()
  const time = d.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  return today ? `hoy ${time}` : `${d.toLocaleDateString('es-CO', { day: 'numeric', month: 'short' }).replace('.', '')} ${time}`
}

/* One player for the whole list: starting a take stops the one playing. */
const audio = ref<HTMLAudioElement | null>(null)
const playing = ref<number | null>(null)
const progress = ref(0)

function toggle(t: Take) {
  if (playing.value === t.id) { stop(); return }
  stop()
  const a = new Audio(`/api/takes/${t.id}/media`)
  a.ontimeupdate = () => { progress.value = t.duration ? a.currentTime / t.duration : 0 }
  a.onended = stop
  a.onerror = stop
  audio.value = a
  playing.value = t.id
  void a.play().catch(stop)
}
function stop() {
  audio.value?.pause()
  audio.value = null
  playing.value = null
  progress.value = 0
}
// Changing paragraph, or starting to record, silences it.
watch(() => props.paragraph, stop)
watch(() => transport.recording.value, (r) => { if (r) stop() })
onUnmounted(stop)

const deleting = ref(false)
async function discard(id: number) {
  if (playing.value === id) stop()
  deleting.value = true
  try { await studio.deleteTake(id) } finally { deleting.value = false }
}
</script>

<template>
  <section class="min-w-0">
    <div class="flex items-center gap-2 mb-2">
      <UIcon name="i-lucide-audio-lines" class="size-4 text-score-dim" />
      <h2 class="text-[14px] font-semibold text-highlighted">Tomas de este párrafo</h2>
      <span v-if="takes.length" class="text-[12px] text-score-dim tabular">{{ takes.length }}</span>
    </div>

    <p v-if="!takes.length" class="text-[13px] text-score-faint">Todavía no lo has grabado.</p>
    <ul v-else class="grid gap-1 max-h-[176px] overflow-y-auto pr-1">
      <li
        v-for="(t, k) in takes"
        :key="t.id"
        class="group relative flex items-center gap-2 h-[34px] px-2 rounded-[5px] text-[13px] overflow-hidden"
        :class="t.id === inUse ? 'bg-score-tint/[0.07]' : ''"
      >
        <!-- how far the playback has got -->
        <div
          v-if="playing === t.id"
          class="absolute inset-y-0 left-0 bg-score-tint/[0.08] pointer-events-none"
          :style="{ width: `${progress * 100}%` }"
        />
        <UButton
          size="xs"
          variant="ghost"
          color="neutral"
          :icon="playing === t.id ? 'i-lucide-square' : 'i-lucide-play'"
          :aria-label="playing === t.id ? 'Parar' : `Escuchar la toma de ${when(t.recordedAt)}`"
          :disabled="transport.recording.value"
          @click="toggle(t)"
        />
        <span class="tabular font-medium text-highlighted w-[40px]">{{ clock(kept(t)) }}</span>
        <span class="text-score-dim truncate">{{ when(t.recordedAt) }}</span>
        <span
          v-if="t.clips"
          class="text-[11px] font-semibold text-[var(--color-voice-zenon)]"
          :title="`El micrófono saturó ${t.clips} ${t.clips === 1 ? 'vez' : 'veces'} en esta toma`"
        >satura</span>
        <span class="ml-auto shrink-0 whitespace-nowrap text-[12px]" :class="t.id === inUse ? 'text-[var(--color-voice-glaucon)] font-semibold' : 'text-score-faint'">
          {{ t.id === inUse ? 'en uso' : k === 0 ? 'vacía' : 'anterior' }}
        </span>
        <UButton
          v-if="k === 0"
          size="xs"
          variant="ghost"
          icon="i-lucide-trash-2"
          class="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 !text-[var(--color-voice-zenon)]"
          :disabled="deleting || transport.busy.value"
          :aria-label="takes.length > 1 ? 'Borrar esta toma y volver a la anterior' : 'Borrar esta toma'"
          :title="takes.length > 1 ? 'Borrar esta toma y volver a la anterior' : 'Borrar esta toma'"
          @click="discard(t.id)"
        />
      </li>
    </ul>
    <p v-if="takes.length > 1" class="mt-1.5 text-[12px] text-score-faint">
      El video usa la más reciente. Para volver a una anterior, borra las de encima.
    </p>
  </section>
</template>
