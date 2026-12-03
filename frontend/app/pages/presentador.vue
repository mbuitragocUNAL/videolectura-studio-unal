<script setup lang="ts">
/**
 * A second-screen copy of the reading mode, if you want to read on another
 * monitor. It only listens: the console records, counts down and keeps time,
 * and posts here what it shows (useTransport, postMirror). Closing this
 * window, or never opening it, changes nothing about a take.
 *
 * It used to be the presentation window that owned the microphone and the
 * recorder; see useTransport for why that moved into the console.
 */
definePageMeta({ layout: false })

const studio = useStudio()

const shown = reactive({
  paragraph: 0,
  said: 0,
  phase: 'idle' as 'idle' | 'armed' | 'recording' | 'paused',
  countdown: null as number | null,
  recorded: 0,
  plate: false,
  figure: '',
  followVoice: true,
})
const heard = ref(false)

let channel: BroadcastChannel | null = null
onMounted(async () => {
  channel = new BroadcastChannel('estoc-studio-espejo')
  channel.onmessage = (e) => {
    if (!e.data) return
    Object.assign(shown, e.data)
    heard.value = true
  }
  if (!studio.reading.value) await studio.load()
})
onUnmounted(() => channel?.close())
</script>

<template>
  <div>
    <ReadingView
      :paragraph="shown.paragraph"
      :said="shown.said"
      :phase="shown.phase"
      :recorded="shown.recorded"
      :plate="shown.plate"
      :figure="shown.figure"
      :follow-voice="shown.followVoice"
      mirror
    />
    <div v-if="!heard" class="fixed inset-x-0 bottom-6 z-50 text-center text-[14px] text-score-dim">
      Esperando a la consola: esta ventana muestra lo que elijas allí.
    </div>
    <div v-if="shown.countdown !== null" class="fixed inset-0 z-50 grid place-items-center bg-[var(--ui-bg)]/80">
      <span class="text-[22vh] leading-none font-semibold tabular text-[var(--color-voice-zenon)]">
        {{ shown.countdown > 0 ? shown.countdown : '●' }}
      </span>
    </div>
  </div>
</template>
