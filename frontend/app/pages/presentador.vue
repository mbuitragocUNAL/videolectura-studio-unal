<script setup lang="ts">
/**
 * The window you read from. It has no interface at all: every control
 * arrives over the channel from the console.
 *
 * It used to be the window that got recorded, screen and all. Since the video
 * is rendered from the typeset text, a take is only its sound: the screen
 * capture went, and with it the "share this tab" picker before every take.
 *
 * It also owns the microphone and the recording clock. That ownership matters:
 * a paused recording keeps wall time running but produces no frames, so a cue
 * timed against `Date.now()` would land later in the file than it did in the
 * room. Everything the take remembers — cues, levels, scroll trace — is stamped
 * against *recorded* time, which only this window can measure.
 */
import { VOICE_RMS } from '~/composables/usePace'

definePageMeta({ layout: false })

const studio = useStudio()

// The pages come from tira.json, which the preparation step writes for each
// reading. Lectura 07 predates it and keeps its twelve pages as a fallback.
// Each page carries its size so the strip has its full height before a single
// image has arrived: measuring a strip of unloaded images gave a height of 0,
// and with that the page could not scroll at all.
interface StripPage { archivo: string; ancho?: number; alto?: number }
const PAGES = ref<StripPage[]>([])
async function loadPages() {
  try {
    const tira = await $fetch<{ paginas: StripPage[] }>('/assets/tira.json')
    PAGES.value = tira.paginas
  } catch {
    PAGES.value = Array.from({ length: 12 }, (_, i) => ({ archivo: `t-0${61 + i}.png` }))
  }
}

// Bound, not literal: the assets are served by the Go studio at runtime, and a
// literal src would make Vite try to resolve it as a module at build time.
// A reading prepared by preparar/lector.py names its lámina; lectura 07 does not.
const figureId = ref('')
const PLATE = computed(() => {
  const id = figureId.value || studio.reading.value?.lamina?.figura
  return id ? `/assets/figuras/${id}-pie.png` : '/assets/paginas/laminaF-446.png'
})
const CHANNEL = 'estoc-studio'

/**
 * The captions to read inside the chosen paragraph (2.d), sent by the console.
 * The printed caption sits somewhere else on the page, or on another page, and
 * hunting for it mid-take broke the reading. The take is only sound now, so
 * this window can carry it in plain sight: where to stop, and what to read.
 */
const captions = ref<{ figura: string; nombre: string; pie: string; antes: string }[]>([])

/**
 * Following the reader's voice while a paragraph is recorded (usePace).
 *
 * The page used to scroll at a speed set by hand, which no reader keeps. Now
 * each microphone sample loud enough to be voice (the same 20 per second the
 * take keeps as its levels, with the threshold the console measured your
 * pace on) moves `said` forward at your words per second of voice; silence
 * moves nothing, so the page waits at every pause. A quote playing (the mic is
 * muted then) counts as voice: its words are on the page too. While a caption
 * is read inside the paragraph the page waits as well: the caption is not on
 * it there. The line reached is kept at the eye line, never above where the
 * paragraph was placed, so a paragraph that fits on screen does not move.
 */
interface Follow { from: number; to: number; pageWords: number; rate: number; threshold?: number; pauses: { at: number; length: number }[] }
const follow = ref<Follow | null>(null)
let said = 0
let floorY = 0
let lastVoice = 0

/** Words of the page read after `n` words said, captions read inside left out. */
function pageWordsAt(n: number, f: Follow) {
  let out = n
  for (const p of f.pauses) {
    if (n <= p.at) break
    out -= Math.min(n - p.at, p.length)
  }
  return Math.min(out, f.pageWords)
}

/** Where the scroll should be for what has been said so far, or null when not following. */
function followTarget() {
  const f = follow.value
  if (!f || phase.value !== 'recording' || !scroll.height || !f.pageWords) return null
  const at = f.from + (f.to - f.from) * (pageWordsAt(said, f) / f.pageWords)
  return Math.max(floorY, at * scroll.height - anchorPx())
}

const strip = useTemplateRef<HTMLElement>('strip')
const plateVisible = ref(false)
const arrowAt = ref<number | null>(null)

// Seconds counted out, on screen, after the share picker closes and before a
// frame is recorded — long enough to settle, take a breath and start reading
// on one rather than halfway through a word. `count` drives the overlay; null
// means no count is running.
const COUNTDOWN = 3
const count = ref<number | null>(null)

/**
 * Count COUNTDOWN…1 on screen, a second apart, resolving when it reaches zero.
 * Each number is also broadcast so the console shows the same figure — and so
 * the console can pull keyboard focus back from the picker that just closed.
 */
let countdownCancelled = false

/** Resolves true when the count reaches zero, false if the console cancelled it (Esc). */
function runCountdown(): Promise<boolean> {
  countdownCancelled = false
  return new Promise((resolve) => {
    let n = COUNTDOWN
    const tick = () => {
      if (countdownCancelled) {
        count.value = null
        channel?.postMessage({ type: 'countdown-cancelled' })
        resolve(false)
        return
      }
      count.value = n
      channel?.postMessage({ type: 'countdown', n })
      if (n === 0) { resolve(true); return }
      n -= 1
      setTimeout(tick, 1000)
    }
    tick()
  })
}

// `height` is the whole strip; `max` is as far as it can scroll. Both matter,
// and confusing them is what put the console out of step with the page.
const scroll = reactive({ y: 0, max: 0, height: 0, speed: 18, running: false })

/** idle → armed (mic open, metering) → recording ⇄ paused → armed */
type Phase = 'idle' | 'armed' | 'recording' | 'paused'
const phase = ref<Phase>('idle')
const muted = ref(false)
const deviceId = ref<string | null>(null)
const devices = ref<{ id: string; label: string }[]>([])

let channel: BroadcastChannel | null = null
let micStream: MediaStream | null = null
let meter: { ctx: AudioContext; timer: ReturnType<typeof setInterval> } | null = null

/**
 * Everything one take accumulates, owned by the recorder that produces it.
 *
 * These used to be module-level and were cleared at the top of startRecording.
 * That is a race, and a destructive one. stopRecording() sets the phase
 * synchronously, but MediaRecorder fires its last `dataavailable` and its
 * `onstop` afterwards — so a take begun in that gap cleared the buffers out
 * from under a recorder that was still finishing, and the old recorder's
 * trailing chunks landed in the new take's array. What reached the disk was a
 * WebM with a foreign block in front of its EBML header, which no player and
 * no ffprobe will open, and a cue/level/trace set belonging to the wrong take.
 * A capture now belongs to its recorder, and nothing else can reach it.
 */
interface Capture {
  recorder: MediaRecorder
  chunks: Blob[]
  cues: { quote: string; at: number }[]
  levels: { t: number; r: number }[]
  /** Moments the microphone hit full scale (clipping), at least 0.3 s apart. */
  clips: number
  lastClip: number
  trace: { t: number; f: number }[]
  /** Milliseconds banked before the current segment: the clock stops on pause. */
  recordedMs: number
  segmentStart: number
  /** Set when the operator threw the take away: the recorder still has to stop
   *  to release the tracks, but its bytes must never reach the disk. */
  discarded: boolean
}

let capture: Capture | null = null

/** Seconds of actual recording so far. */
function recordedSeconds() {
  if (!capture) return 0
  const live = phase.value === 'recording' ? performance.now() - capture.segmentStart : 0
  return (capture.recordedMs + live) / 1000
}

/* ---------------- scroll ---------------- */

function measure() {
  if (!strip.value) return
  scroll.height = strip.value.scrollHeight
  scroll.max = Math.max(0, scroll.height - window.innerHeight)
}

function paint() {
  scroll.y = Math.min(Math.max(scroll.y, 0), scroll.max)
  if (strip.value) strip.value.style.transform = `translateY(${-scroll.y}px)`
}

/**
 * Where the reader's eye is, as a fraction of the whole strip.
 *
 * Not the top of the window: nobody reads the top edge of a page. The line
 * being spoken sits a little above the middle, with what has just been said
 * still visible above it and what is coming already in view below — which is
 * what makes a prompter readable instead of a race against the top border.
 *
 * It is also the coordinate everything else speaks in, so seeking to a
 * section or a line puts that line where the eye already is rather than
 * against the top border — which is progressively wrong the further into the
 * strip you are.
 */
const ANCHOR = 0.4

const anchorPx = () => window.innerHeight * ANCHOR

/**
 * Where the top of the window sits, as a fraction of the whole strip.
 *
 * It must be divided by the strip's full height, because that is what
 * marcas.py divides by when it places every line, section and quote: `y /
 * total`. Dividing by `scroll.max` — the strip minus one screen — looks almost
 * right at the top of the reading and drifts steadily the rest of the way,
 * about seven lines by the middle and more than a page by the end. Sections
 * landed in the wrong paragraph and cues fired against the wrong words.
 */
const position = () => (scroll.height ? (scroll.y + anchorPx()) / scroll.height : 0)

/** How much of the strip one screen shows, so the console can say what is on it. */
const viewport = () => (scroll.height ? window.innerHeight / scroll.height : 0)

/** Put a strip fraction under the reader's eye, without scrolling past the end. */
function goTo(f: number) {
  scroll.y = Math.min(Math.max(f * scroll.height - anchorPx(), 0), scroll.max)
}

// The strip changes height while its images load and whenever the window is
// resized. Re-measure every time, keeping the same line under the eye, so a
// seek is never clamped against a height that is no longer true.
useResizeObserver(strip, () => {
  const f = position()
  measure()
  if (f) goTo(f)
  paint()
})

let last: number | null = null
function loop(now: number) {
  // The page only ever moves because the reader asked it to. A quote used to
  // drag the scroll along with its audio, which made sense when one take
  // covered a whole dialogue; recording a paragraph at a time it moved the
  // very sentence being spoken out from under the reader.
  if (last !== null && scroll.running) {
    scroll.y += (scroll.speed * (now - last)) / 1000
    paint()
  }
  // Following the voice: ease toward the line reached, so the page glides
  // rather than jumping 20 times a second.
  const target = followTarget()
  if (last !== null && target !== null && Math.abs(target - scroll.y) > 0.5) {
    scroll.y += (target - scroll.y) * Math.min(1, ((now - last) / 1000) * 5)
    paint()
  }
  last = now
  requestAnimationFrame(loop)
}

/* ---------------- microphone ---------------- */

async function listDevices() {
  const all = await navigator.mediaDevices.enumerateDevices()
  devices.value = all
    .filter(d => d.kind === 'audioinput')
    .map(d => ({ id: d.deviceId, label: d.label || 'Micrófono sin nombre' }))
}

/**
 * Open the microphone and start metering, without recording anything. This is
 * the pre-flight: you can see which device is live and watch your own level
 * before committing to a take.
 */
async function armMic(id?: string | null) {
  try {
    releaseMic()
    micStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        // The browser's cleanup pumps the noise floor between sentences and
        // fights the mix in post.
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        ...(id ? { deviceId: { exact: id } } : {}),
      },
    })
    deviceId.value = micStream.getAudioTracks()[0]?.getSettings().deviceId ?? id ?? null
    applyMute()
    startMeter(micStream)
    if (phase.value === 'idle') phase.value = 'armed'
    // Labels are only exposed once permission has been granted.
    await listDevices()
    report()
  } catch (err) {
    fail(err)
  }
}

function releaseMic() {
  stopMeter()
  micStream?.getTracks().forEach(t => t.stop())
  micStream = null
}

function applyMute() {
  micStream?.getAudioTracks().forEach((t) => { t.enabled = !muted.value })
}

function startMeter(stream: MediaStream) {
  stopMeter()
  const ctx = new AudioContext()
  const analyser = ctx.createAnalyser()
  analyser.fftSize = 2048
  ctx.createMediaStreamSource(stream).connect(analyser)
  const data = new Float32Array(analyser.fftSize)

  // 20 Hz is plenty to watch levels and cheap enough to ship over the channel.
  const timer = setInterval(() => {
    analyser.getFloatTimeDomainData(data)
    let sum = 0
    let peak = 0
    for (const v of data) {
      sum += v * v
      const a = Math.abs(v)
      if (a > peak) peak = a
    }
    const rms = muted.value ? 0 : Math.sqrt(sum / data.length)
    channel?.postMessage({ type: 'level', rms, peak: muted.value ? 0 : peak })

    const nowMs = performance.now()
    if (phase.value === 'recording' && follow.value && (muted.value || rms > (follow.value.threshold ?? VOICE_RMS))) {
      said += Math.min(0.2, (nowMs - lastVoice) / 1000) * follow.value.rate
    }
    lastVoice = nowMs

    if (phase.value === 'recording' && capture) {
      const t = recordedSeconds()
      capture.levels.push({ t, r: Math.round(rms * 1000) / 1000 })
      // Full scale is distortion no render can take out (Opus blurs the
      // clipped tops, so declipping finds nothing to repair): count it, so the
      // console can say which takes to lower the input for and repeat.
      if (!muted.value && peak >= 0.98 && t - capture.lastClip > 0.3) {
        capture.clips++
        capture.lastClip = t
      }
      capture.trace.push({ t, f: Math.round(position() * 1e5) / 1e5 })
    }
  }, 50)

  meter = { ctx, timer }
}

function stopMeter() {
  if (!meter) return
  clearInterval(meter.timer)
  void meter.ctx.close()
  meter = null
}

/* ---------------- recording ---------------- */

function supportedType() {
  return ['audio/webm;codecs=opus', 'audio/webm']
    .find(t => MediaRecorder.isTypeSupported(t)) ?? ''
}

async function startRecording() {
  // The guard that stops an impatient second click from spawning a second take.
  if (phase.value === 'recording' || phase.value === 'paused') return
  try {
    if (!micStream) await armMic(deviceId.value)
    if (!micStream) return

    // Only the microphone: the picture is rendered from the typeset text.
    // Count down first, so the reader starts on one and the take has no dead
    // air or fumbling at its head.
    if (!await runCountdown()) return
    count.value = null

    const recorder = new MediaRecorder(
      new MediaStream(micStream.getAudioTracks()),
      { mimeType: supportedType(), audioBitsPerSecond: 160_000 },
    )
    const take: Capture = {
      recorder, chunks: [], cues: [], levels: [], trace: [], recordedMs: 0,
      segmentStart: 0, discarded: false, clips: 0, lastClip: -1,
    }
    // The handlers close over this take, so a recorder that is still flushing
    // writes into its own buffers however long it takes to get there.
    recorder.ondataavailable = e => { if (e.data.size) take.chunks.push(e.data) }
    recorder.onstop = () => void finish(take)
    capture = take

    recorder.start(1000)
    take.segmentStart = performance.now()
    // A take starts at the top of its paragraph, wherever the console put it.
    said = 0
    floorY = scroll.y
    phase.value = 'recording'
    channel?.postMessage({ type: 'recording-started', from: position() })
    report()
  } catch (err) {
    // A recorder that would not start leaves the mic armed and nothing
    // recording: ready to try again.
    count.value = null
    phase.value = micStream ? 'armed' : 'idle'
    fail(err)
    report()
  }
}

function pauseRecording() {
  if (phase.value !== 'recording' || !capture) return
  capture.recorder.pause()
  capture.recordedMs += performance.now() - capture.segmentStart
  phase.value = 'paused'
  // The page must stop moving too, or you resume somewhere you never read.
  scroll.running = false
  report()
}

function resumeRecording() {
  if (phase.value !== 'paused' || !capture) return
  capture.recorder.resume()
  capture.segmentStart = performance.now()
  phase.value = 'recording'
  report()
}

function stopRecording() {
  if (phase.value !== 'recording' && phase.value !== 'paused') return
  if (phase.value === 'recording' && capture) {
    capture.recordedMs += performance.now() - capture.segmentStart
  }
  capture?.recorder.stop()
  scroll.running = false
  phase.value = 'armed'
  report()
}

/**
 * Throw the current take away and go back to armed, ready to read it again.
 *
 * The capture is marked discarded first, so when its `onstop` reaches
 * finish() the bytes are dropped rather than uploaded. The mic stays open, so
 * you can roll again at once without re-granting anything.
 */
function discardRecording() {
  if (phase.value !== 'recording' && phase.value !== 'paused') return
  if (capture) capture.discarded = true
  capture?.recorder.stop()
  scroll.running = false
  phase.value = 'armed'
  channel?.postMessage({ type: 'recording-discarded' })
  report()
}

async function finish(take: Capture) {
  // The operator threw this one away. Let the recorder's buffers fall out of
  // scope with it; nothing is built, nothing is sent.
  if (take.discarded) return

  const blob = new Blob(take.chunks, { type: take.chunks[0]?.type ?? 'audio/webm' })

  // A WebM begins with the EBML header, 1A 45 DF A3. If this one does not, the
  // file is unreadable to ffprobe and to the montage, and the only thing worse
  // than losing the take is not being told until after the next half hour of
  // reading. It is uploaded anyway — the server salvages what it can, and that
  // beats discarding it here.
  const head = new Uint8Array(await blob.slice(0, 4).arrayBuffer())
  if (!(head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3)) {
    channel?.postMessage({
      type: 'error',
      message: 'Esta toma salió con la cabecera dañada. La subo igual y el '
        + 'servidor intentará rescatarla, pero revísala en Montaje antes de seguir.',
    })
  }

  channel?.postMessage({
    type: 'recording-stopped',
    blob,
    to: position(),
    duration: take.recordedMs / 1000,
    cues: [...take.cues],
    levels: [...take.levels],
    trace: [...take.trace],
    clips: take.clips,
  })
}

/** A quote fired: stamp it against recorded time, not wall time. */
function markCue(quote: string) {
  if (phase.value !== 'recording' || !capture) return
  const at = recordedSeconds()
  const existing = capture.cues.find(c => c.quote === quote)
  if (existing) existing.at = at
  else capture.cues.push({ quote, at })
}

// explainMediaError is shared with the console: one wording for one failure.
function fail(err: unknown) {
  channel?.postMessage({ type: 'error', message: explainMediaError(err) })
}

/* ---------------- channel ---------------- */

/**
 * Everything posted over the channel has to survive structured cloning, and a
 * Vue ref holding an array hands out a reactive Proxy — which cannot be cloned.
 * `postMessage` then throws on every single call, the presentation goes silent,
 * and the console sits there believing nothing is connected.
 *
 * So the state is rebuilt from primitives, and the device list is copied field
 * by field rather than passed through.
 */
function report() {
  if (!channel) return
  try {
    channel.postMessage({
      type: 'state',
      state: {
        f: position(),
        viewport: viewport(),
        anchor: ANCHOR,
        build: useRuntimeConfig().app.buildId,
        running: scroll.running,
        speed: scroll.speed,
        plate: plateVisible.value,
        phase: phase.value,
        muted: muted.value,
        recorded: recordedSeconds(),
        deviceId: deviceId.value,
        devices: devices.value.map(d => ({ id: d.id, label: d.label })),
        window: {
          w: window.innerWidth,
          h: window.innerHeight,
          dpr: window.devicePixelRatio || 1,
        },
      },
    })
  } catch (err) {
    // A silent channel is the worst possible failure here, so say so loudly.
    console.error('el presentador no pudo emitir su estado:', err)
  }
}

// Registered synchronously: a lifecycle hook set up after an await has no
// component instance to attach to, and Vue fails app initialisation for it.
let beat: ReturnType<typeof setInterval> | null = null

// The keys the console binds; forwarded verbatim so one handler there stays
// the single source of truth for what each one does. Anything else (the
// browser's own shortcuts, devtools) is left alone.
const FORWARDED = new Set([
  ' ', 'n', 'N', 'p', 'P', 'r', 'R', 's', 'S', 'd', 'D', 'm', 'M', 'l', 'L',
  'a', 'A', 'Enter', 'Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'PageUp', 'PageDown',
])

function forwardKey(e: KeyboardEvent) {
  if (!FORWARDED.has(e.key)) return
  // Space and the arrows scroll the page by default; the take must not move
  // under the reader because a key was pressed here.
  e.preventDefault()
  channel?.postMessage({ type: 'key', key: e.key, shiftKey: e.shiftKey })
}

onUnmounted(() => {
  if (beat) clearInterval(beat)
  window.removeEventListener('resize', measure)
  window.removeEventListener('keydown', forwardKey)
  stopRecording()
  releaseMic()
  channel?.close()
})

onMounted(async () => {
  channel = new BroadcastChannel(CHANNEL)
  channel.onmessage = (e) => {
    const m = e.data
    if (!m || m.to !== 'presenter') return
    switch (m.command) {
      case 'run': scroll.running = m.value; break
      case 'speed': scroll.speed = m.value; break
      case 'seek': goTo(m.value); paint(); break
      case 'nudge': scroll.y += m.value; paint(); break
      case 'figure': figureId.value = m.value ?? ''; break
      case 'captions': captions.value = Array.isArray(m.value) ? m.value : []; break
      case 'follow':
        follow.value = m.value ?? null
        // Choosing another paragraph mid-take is not something the console
        // allows, so a new one always starts from its top.
        if (phase.value !== 'recording' && phase.value !== 'paused') said = 0
        break
      case 'plate': plateVisible.value = m.value; break
      case 'arrow': arrowAt.value = m.value; break
      case 'arm': void armMic(m.value); break
      case 'devices': void listDevices().then(report); break
      case 'mute': muted.value = !!m.value; applyMute(); break
      case 'record': void startRecording(); break
      case 'cancel-countdown': countdownCancelled = true; break
      case 'pause': pauseRecording(); break
      case 'resume': resumeRecording(); break
      case 'stop': stopRecording(); break
      case 'discard': discardRecording(); break
      case 'mark': markCue(m.value); break
    }
    report()
  }

  window.addEventListener('resize', measure)
  // The share picker drops keyboard focus here, on the presentation, and the
  // browser will not let the console pull it back to itself. So this window
  // listens too and forwards the transport keys over the channel; the console
  // replays them through its own handler. The operator can then drive the take
  // from whichever window Chrome happened to leave focused.
  window.addEventListener('keydown', forwardKey)
  beat = setInterval(report, 100)
  requestAnimationFrame(loop)

  if (!studio.reading.value) await studio.load()
  await loadPages()
  await nextTick()
  measure()
})
</script>

<template>
  <div class="presenter">
    <div ref="strip" class="strip" :class="{ narrow: captions.length && !plateVisible }">
      <img v-for="p in PAGES" :key="p.archivo" :src="`/assets/paginas/${p.archivo}`" :alt="p.archivo"
           :width="p.ancho" :height="p.alto">
    </div>

    <!-- Where to stop and what caption to read there (2.d). Never recorded:
         a take is only its sound. A column beside the page, not a band over
         it: a band covered the very sentence the reader stops at. -->
    <div v-if="captions.length && !plateVisible && count === null" class="captions">
      <div v-for="c in captions" :key="c.figura" class="caption">
        <img :src="`/assets/figuras/${c.figura}-pie.png`" alt="">
        <div>
          <div class="caption-when">Al terminar «…{{ c.antes }}», lee el pie de la {{ c.nombre }}:</div>
          <p>{{ c.pie }}</p>
        </div>
      </div>
    </div>

    <!-- The plate, full screen with its caption and nothing else (2.d). -->
    <div v-show="plateVisible" class="plate">
      <img :src="PLATE" alt="Lámina">
    </div>

    <!-- The only other non-page pixel the rules allow. -->
    <!-- Drawn, not a ➤ character: a glyph changes with each computer's fonts. -->
    <svg v-if="arrowAt !== null" class="arrow" viewBox="0 0 24 24" aria-hidden="true" :style="{ top: `calc(${arrowAt * 100}% - 18px)` }">
      <path d="M3 4 L21 12 L3 20 L7 12 Z" />
    </svg>

    <!-- The pre-roll count. It is gone before the recorder starts, so no frame
         of the take ever carries it. -->
    <div v-if="count !== null" class="countdown">
      <span :key="count">{{ count === 0 ? '' : count }}</span>
    </div>
  </div>
</template>

<style scoped>
.presenter {
  position: fixed;
  inset: 0;
  background: #fff;
  overflow: hidden;
  cursor: none;
}
.strip { width: 100vw; will-change: transform; }
.strip img { display: block; width: 100%; height: auto; }

.plate {
  position: fixed;
  inset: 0;
  background: #fff;
  display: flex;
  align-items: center;
  justify-content: center;
}
.plate img { max-width: 96vw; max-height: 96vh; object-fit: contain; }

.strip.narrow { width: 66vw; }
.captions {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  width: 34vw;
  overflow: hidden;
  background: #fffdf3;
  border-left: 3px solid #2f6fbf;
  padding: 3vh 2vw;
  display: flex;
  flex-direction: column;
  gap: 3vh;
}
.caption { display: flex; flex-direction: column; gap: 1.6vh; }
.caption img { max-height: 38vh; max-width: 100%; object-fit: contain; align-self: center; }
.caption-when {
  font: 600 max(13px, 2vh)/1.35 system-ui, sans-serif;
  color: #2f6fbf;
  margin-bottom: 0.8vh;
}
.caption p {
  margin: 0;
  font: max(16px, 2.7vh)/1.45 Georgia, 'Times New Roman', serif;
  color: #111;
}

.arrow {
  position: fixed;
  left: 2vw;
  width: 2.4vw;
  height: 2.4vw;
  fill: #c0392b;
  /* a white edge so it reads on the page's text */
  stroke: #fff;
  stroke-width: 2;
  paint-order: stroke;
  pointer-events: none;
}

.countdown {
  position: fixed;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(255, 255, 255, 0.82);
  pointer-events: none;
}
.countdown span {
  font-size: 22vh;
  line-height: 1;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: #c0392b;
  animation: countpop 1s ease-out;
}
@keyframes countpop {
  from { transform: scale(1.25); opacity: 0.35; }
  to { transform: scale(1); opacity: 1; }
}
</style>
