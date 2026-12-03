/**
 * The transport: the microphone, the recorder, the 3·2·1, the quotes, and the
 * progress through the paragraph being read — all in the console.
 *
 * It used to drive a second window, the presentation, which owned the
 * microphone and the recording clock and showed the book page. That window was
 * the picture in the video back when the studio recorded the screen; once the
 * video came from the typeset text it was only the place the reader read
 * from, and it cost more than it gave. Commands went over a BroadcastChannel
 * to a window that could be closed, frozen behind another one (Chrome slows a
 * hidden page to a crawl), or left over from before an update, and the console
 * could not tell: Grabar did nothing, the countdown played somewhere nobody
 * was looking, and the keyboard focus fought between the two. Now there is one
 * window. The reader reads from the paragraph list or from the reading mode
 * (ReadingView), and /presentador only mirrors it on a second screen, if
 * wanted, without taking part in a take.
 *
 * The rules that shaped the transport still hold:
 *
 *  - One quote per paragraph, fired with N, never overlapping another, with
 *    the microphone muted under it so the take carries clean silence there.
 *  - The recording clock is recorded time, which stops on pause. Cues, levels
 *    and the trace are stamped against it, the only timeline that survives a
 *    pause.
 *  - A capture belongs to its recorder (see Capture): a take started while the
 *    last one is still flushing can never receive its bytes.
 */

export type Phase = 'idle' | 'armed' | 'recording' | 'paused'

export interface AudioDevice { id: string; label: string }

export interface TransportState {
  /** Where the chosen paragraph starts, as a fraction of the reading (the montage's playhead). */
  f: number
  /** Whether the figure is shown whole with its caption, to record the caption apart (L). */
  plate: boolean
  phase: Phase
  muted: boolean
  /** Seconds of the take recorded so far; stops on pause. */
  recorded: number
  deviceId: string | null
  devices: AudioDevice[]
}

/** How to follow the paragraph being recorded (usePace.followOf). */
export interface Follow {
  from: number
  to: number
  pageWords: number
  pauses: { at: number; length: number }[]
  rate: number
  threshold: number
}

/** The second-screen mirror (/presentador) listens here; it never sends anything back. */
const MIRROR = 'estoc-studio-espejo'

/*
 * Module state on purpose: one microphone, one recorder, one chain of quotes,
 * shared by every component that asks for the transport. Holding them inside
 * the composable gave each caller its own closure, and buttons in one panel
 * quietly drove nothing.
 */
let chainTimer: ReturnType<typeof setTimeout> | null = null
// True while the microphone was muted by a playing quote rather than by the
// reader, so stopping the quote knows to put it back.
let mutedForQuote = false
let micStream: MediaStream | null = null
let meter: { ctx: AudioContext; timer: ReturnType<typeof setInterval> } | null = null
let mirror: BroadcastChannel | null = null
let mirrorTimer: ReturnType<typeof setInterval> | null = null
let countdownTimer: ReturnType<typeof setTimeout> | null = null
let countdownCancelled = false
let lastTick = 0

/**
 * Everything one take accumulates, owned by the recorder that produces it.
 *
 * These used to be shared and cleared when a take started. That is a race:
 * MediaRecorder fires its last `dataavailable` and its `onstop` after stop()
 * returns, so a take begun in that gap had the old recorder's trailing chunks
 * land in its array, and what reached the disk was a WebM with a foreign
 * block in front of its header. A capture now belongs to its recorder.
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
  /** Set when the take was thrown away: the recorder still stops, its bytes never reach the disk. */
  discarded: boolean
  /** Which paragraph (or figure) it reads, fixed when it starts. */
  paragraph: number
  plate: boolean
  figure: string
  from: number
}
let capture: Capture | null = null

/**
 * The clips, keyed by the quote they belong to and built on demand, so there
 * is no moment at which the map can be wrong: a clip is created the first
 * time it is asked for, whenever the reading arrived.
 */
const audios = new Map<string, HTMLAudioElement>()
function clipAudio(id: string) {
  let audio = audios.get(id)
  if (!audio) {
    audio = new Audio(`/assets/audio/tts/${id}.mp3`)
    audio.preload = 'auto'
    audios.set(id, audio)
  }
  return audio
}

const COUNTDOWN = 3

export const useTransport = () => {
  const studio = useStudio()

  const state = useState<TransportState>('transport', () => ({
    f: 0, plate: false, phase: 'idle', muted: false, recorded: 0, deviceId: null, devices: [],
  }))

  const nextQuote = useState('next-quote', () => 0)
  const playing = useState('chain-playing', () => false)
  const playingQuote = useState('chain-quote', () => -1)
  const level = useState('mic-level', () => ({ rms: 0, peak: 0 }))
  const notice = useState<string | null>('transport-notice', () => null)
  const uploading = useState('uploading', () => false)
  /** The 3·2·1 before a take; null when no count is running. */
  const countdown = useState<number | null>('countdown', () => null)

  /**
   * Which paragraph the next take reads. Explicit, chosen in the list or with
   * Av Pág / Re Pág; nothing is worked out from where a page is scrolled.
   */
  const paragraph = useState('paragraph', () => 0)
  /** Whether the next take shows the figure with its caption rather than the page. */
  const plate = useState('take-is-plate', () => false)
  /** Which figure, when the take shows one. Empty for lectura 07's lámina. */
  const figure = useState('take-figure', () => '')

  /** Whether the reading mode (the paragraph full screen) is open. */
  const readingMode = useState('reading-mode', () => false)
  /**
   * Words said so far in the take, captions read inside the paragraph
   * included. It moves only while the microphone hears voice (or a quote is
   * playing), at your measured pace: the reading mode scrolls by it and the
   * take's trace is stamped from it.
   */
  const said = useState('said', () => 0)
  const follow = useState<Follow | null>('follow', () => null)

  /* ---------- lifecycle ---------- */

  function connect() {
    if (typeof window === 'undefined') return
    // Warm the clips so a cue fires without a fetch in between. This waits
    // for the reading rather than assuming it has arrived.
    watch(studio.quotes, (quotes) => {
      for (const q of quotes) clipAudio(q.clip)
    }, { immediate: true })
    if (!mirror) {
      mirror = new BroadcastChannel(MIRROR)
      mirrorTimer = setInterval(postMirror, 100)
    }
  }

  function disconnect() {
    stopTake()
    releaseMic()
    if (mirrorTimer) clearInterval(mirrorTimer)
    mirrorTimer = null
    mirror?.close()
    mirror = null
  }

  /** What a second screen needs to show what the reading mode shows. Plain values only: it is cloned. */
  function postMirror() {
    try {
      mirror?.postMessage({
        paragraph: paragraph.value,
        said: said.value,
        phase: state.value.phase,
        countdown: countdown.value,
        recorded: state.value.recorded,
        plate: state.value.plate,
        figure: figure.value,
        followVoice: !!follow.value,
      })
    } catch { /* a mirror that cannot be told is not worth stopping for */ }
  }

  function openMirror() {
    window.open('/presentador', 'presentador', 'width=1024,height=640,left=0,top=140')
  }

  /* ---------- microphone ---------- */

  async function listDevices() {
    const all = await navigator.mediaDevices.enumerateDevices()
    state.value.devices = all
      .filter(d => d.kind === 'audioinput')
      .map(d => ({ id: d.deviceId, label: d.label || 'Micrófono sin nombre' }))
  }

  /**
   * Open the microphone and start metering, without recording anything: you
   * see which device is live and watch your own level before a take. The
   * prompt, if Chrome raises one, is in this window, where you clicked.
   */
  async function armMic(id?: string | null) {
    if (state.value.phase === 'recording' || state.value.phase === 'paused') return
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
      state.value.deviceId = micStream.getAudioTracks()[0]?.getSettings().deviceId ?? id ?? null
      applyMute()
      startMeter(micStream)
      state.value.phase = 'armed'
      // Labels are only exposed once permission has been granted.
      await listDevices()
    } catch (err) {
      state.value.phase = 'idle'
      notice.value = explainMediaError(err)
    }
  }

  function releaseMic() {
    stopMeter()
    micStream?.getTracks().forEach(t => t.stop())
    micStream = null
    if (state.value.phase === 'armed') state.value.phase = 'idle'
  }

  const refreshDevices = () => void listDevices()

  function applyMute() {
    micStream?.getAudioTracks().forEach((t) => { t.enabled = !state.value.muted })
  }
  function setMuted(on: boolean) {
    state.value.muted = on
    applyMute()
  }
  const toggleMute = () => setMuted(!state.value.muted)

  /** Seconds of actual recording so far. */
  function recordedSeconds() {
    if (!capture) return 0
    const live = state.value.phase === 'recording' ? performance.now() - capture.segmentStart : 0
    return (capture.recordedMs + live) / 1000
  }

  /** Words of the page read after `n` words said: captions read inside the paragraph are not on the page. */
  function pageWordsAt(n: number, f: Follow) {
    let out = n
    for (const p of f.pauses) {
      if (n <= p.at) break
      out -= Math.min(n - p.at, p.length)
    }
    return Math.min(out, f.pageWords)
  }

  /** Where in the reading the voice has got to, as a fraction (the take's trace). */
  function positionNow() {
    const f = follow.value
    if (!f || !f.pageWords) return capture?.from ?? state.value.f
    return f.from + (f.to - f.from) * (pageWordsAt(said.value, f) / f.pageWords)
  }

  function startMeter(stream: MediaStream) {
    stopMeter()
    const ctx = new AudioContext()
    const analyser = ctx.createAnalyser()
    analyser.fftSize = 2048
    ctx.createMediaStreamSource(stream).connect(analyser)
    const data = new Float32Array(analyser.fftSize)
    lastTick = performance.now()

    // 20 Hz: enough to watch levels, and the rate Take.levels has always had,
    // which is what usePace measures the reader's pace on.
    const timer = setInterval(() => {
      analyser.getFloatTimeDomainData(data)
      let sum = 0
      let peak = 0
      for (const v of data) {
        sum += v * v
        const a = Math.abs(v)
        if (a > peak) peak = a
      }
      const muted = state.value.muted
      const rms = muted ? 0 : Math.sqrt(sum / data.length)
      level.value = { rms, peak: muted ? 0 : peak }

      const now = performance.now()
      const f = follow.value
      // The voice moves the reading on; silence does not. A quote playing
      // (the mic is muted under it) counts as voice: its words are read too.
      if (state.value.phase === 'recording' && f && (muted || rms > f.threshold)) {
        said.value += Math.min(0.2, (now - lastTick) / 1000) * f.rate
      }
      lastTick = now

      if (state.value.phase === 'recording' && capture) {
        const t = recordedSeconds()
        state.value.recorded = t
        capture.levels.push({ t, r: Math.round(rms * 1000) / 1000 })
        // Full scale is distortion no render can take out: count it, so the
        // console can say which takes to lower the input for and repeat.
        if (!muted && peak >= 0.98 && t - capture.lastClip > 0.3) {
          capture.clips++
          capture.lastClip = t
        }
        capture.trace.push({ t, f: Math.round(positionNow() * 1e5) / 1e5 })
      }
    }, 50)

    meter = { ctx, timer }
  }

  function stopMeter() {
    if (!meter) return
    clearInterval(meter.timer)
    void meter.ctx.close()
    meter = null
    level.value = { rms: 0, peak: 0 }
  }

  /* ---------- quotes ---------- */

  const indexOf = (id: string) => studio.quotes.value.findIndex(q => q.clip === id)

  /**
   * Sound one quote, and only that one: a take is one paragraph and a
   * paragraph is one turn. Pressing it again simply plays it again.
   */
  function playQuote(clip: string) {
    if (playing.value) return
    const i = indexOf(clip)
    if (i < 0) return

    const audio = clipAudio(clip)
    playing.value = true
    playingQuote.value = i

    // Mute the microphone under the synthetic voice so the take carries clean
    // silence there; the reader's own mute setting is put back afterwards.
    if (recording.value && !state.value.muted) {
      mutedForQuote = true
      setMuted(true)
    }

    audio.onended = () => {
      playing.value = false
      playingQuote.value = -1
      if (mutedForQuote) { mutedForQuote = false; setMuted(false) }
    }
    audio.currentTime = 0
    audio.play().catch((err) => {
      notice.value = `No pude sonar «${clip}»: ${err?.message ?? err}`
      stopChain()
    })
    markCue(clip)
    if (i >= nextQuote.value) nextQuote.value = i + 1
  }

  /** A quote fired: stamp it against recorded time, not wall time. */
  function markCue(quote: string) {
    if (state.value.phase !== 'recording' || !capture) return
    const at = recordedSeconds()
    const existing = capture.cues.find(c => c.quote === quote)
    if (existing) existing.at = at
    else capture.cues.push({ quote, at })
  }

  /** The quote of the paragraph being recorded — what N sounds. */
  const currentQuote = computed(() => studio.quoteOfParagraph(paragraph.value))

  /**
   * Nothing happens on a paragraph with no quote in it: a stray press while
   * reading narration would stamp a cue into that take, and the render would
   * drop a character's line into the middle of it.
   */
  function playNext() {
    const here = currentQuote.value
    if (here) playQuote(here.clip)
  }
  /** Play this paragraph's quote again — the way back to the turn you fluffed. */
  const replayPrevious = playNext

  function stopChain() {
    if (chainTimer) clearTimeout(chainTimer)
    audios.forEach((a) => { a.pause(); a.onended = null })
    playing.value = false
    playingQuote.value = -1
    if (mutedForQuote) { mutedForQuote = false; setMuted(false) }
  }

  /* ---------- recording ---------- */

  function supportedType() {
    return ['audio/webm;codecs=opus', 'audio/webm']
      .find(t => MediaRecorder.isTypeSupported(t)) ?? ''
  }

  /** Count 3·2·1 on screen. True when it reaches zero, false if cancelled (Esc). */
  function runCountdown(): Promise<boolean> {
    countdownCancelled = false
    return new Promise((resolve) => {
      let n = COUNTDOWN
      const tick = () => {
        if (countdownCancelled) {
          countdown.value = null
          resolve(false)
          return
        }
        countdown.value = n
        if (n === 0) { resolve(true); return }
        n -= 1
        countdownTimer = setTimeout(tick, 1000)
      }
      tick()
    })
  }

  /** Stop the 3·2·1 before anything is recorded. */
  function cancelCountdown() {
    if (countdown.value === null || countdown.value === 0) return
    countdownCancelled = true
    if (countdownTimer) clearTimeout(countdownTimer)
    countdown.value = null
    notice.value = 'Toma cancelada antes de empezar: no se grabó nada.'
  }

  async function startTake() {
    // The guard that stops an impatient second press from spawning a second take.
    if (state.value.phase === 'recording' || state.value.phase === 'paused' || countdown.value !== null) return
    notice.value = null
    if (!micStream) await armMic(state.value.deviceId)
    if (!micStream) return
    // Count down first, so the reader starts on one and the take has no dead
    // air or fumbling at its head.
    if (!await runCountdown()) return
    try {
      const recorder = new MediaRecorder(
        new MediaStream(micStream.getAudioTracks()),
        { mimeType: supportedType(), audioBitsPerSecond: 160_000 },
      )
      const take: Capture = {
        recorder, chunks: [], cues: [], levels: [], trace: [], recordedMs: 0,
        segmentStart: 0, discarded: false, clips: 0, lastClip: -1,
        paragraph: paragraph.value, plate: plate.value, figure: plate.value ? figure.value : '',
        from: follow.value?.from ?? state.value.f,
      }
      // The handlers close over this take, so a recorder that is still
      // flushing writes into its own buffers however long it takes.
      recorder.ondataavailable = e => { if (e.data.size) take.chunks.push(e.data) }
      recorder.onstop = () => void finish(take)
      capture = take
      said.value = 0
      recorder.start(1000)
      take.segmentStart = performance.now()
      state.value.recorded = 0
      state.value.phase = 'recording'
    } catch (err) {
      state.value.phase = micStream ? 'armed' : 'idle'
      notice.value = explainMediaError(err)
    } finally {
      countdown.value = null
    }
  }

  function pauseTake() {
    if (state.value.phase !== 'recording' || !capture) return
    capture.recorder.pause()
    capture.recordedMs += performance.now() - capture.segmentStart
    state.value.phase = 'paused'
  }

  function resumeTake() {
    if (state.value.phase !== 'paused' || !capture) return
    capture.recorder.resume()
    capture.segmentStart = performance.now()
    state.value.phase = 'recording'
  }

  function stopTake() {
    stopChain()
    if (state.value.phase !== 'recording' && state.value.phase !== 'paused') return
    if (state.value.phase === 'recording' && capture) {
      capture.recordedMs += performance.now() - capture.segmentStart
    }
    capture?.recorder.stop()
    state.value.phase = micStream ? 'armed' : 'idle'
  }

  /** Throw the running take away without saving it, and stay armed to re-read. */
  function discardTake() {
    stopChain()
    if (state.value.phase !== 'recording' && state.value.phase !== 'paused') return
    if (capture) capture.discarded = true
    capture?.recorder.stop()
    state.value.phase = micStream ? 'armed' : 'idle'
    notice.value = 'Toma descartada. Vuelve a grabar cuando quieras.'
  }

  async function finish(take: Capture) {
    if (take.discarded) return
    const blob = new Blob(take.chunks, { type: take.chunks[0]?.type ?? 'audio/webm' })
    const duration = take.recordedMs / 1000
    if (duration < 0.5) {
      notice.value = 'La toma duró menos de un segundo; no la guardé.'
      return
    }
    // A WebM begins with the EBML header, 1A 45 DF A3. If this one does not,
    // say so now rather than after the next half hour of reading; it is
    // uploaded anyway, and the server salvages what it can.
    const head = new Uint8Array(await blob.slice(0, 4).arrayBuffer())
    const damaged = !(head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3)

    const label = take.plate ? studio.figureName(take.figure) : labelOf(take.paragraph)
    const form = new FormData()
    form.append('meta', JSON.stringify({
      label,
      paragraph: take.paragraph,
      plate: take.plate,
      figure: take.figure,
      from: take.from,
      to: take.trace[take.trace.length - 1]?.f ?? take.from,
      cues: take.cues,
      levels: take.levels,
      trace: take.trace,
      clips: take.clips,
    }))
    form.append('file', blob, 'take.webm')

    uploading.value = true
    notice.value = `Guardando «${label}»…`
    try {
      await $fetch('/api/takes', { method: 'POST', body: form })
      await studio.refreshSession()
      notice.value = damaged
        ? 'Esta toma salió con la cabecera dañada. La guardé igual y el servidor intentará rescatarla, pero revísala en Montar antes de seguir.'
        : take.clips
          ? `Toma guardada, pero el micrófono saturó ${take.clips} ${take.clips === 1 ? 'vez' : 'veces'}: baja la entrada (Ajustes del sistema › Sonido › Entrada) y repítela con R.`
          : `Toma guardada: ${label} · ${clock(duration)}. Av Pág: el siguiente · R: repetirlo`
    } catch (e: any) {
      notice.value = `No pude guardar la toma: ${e?.message ?? e}`
    } finally {
      uploading.value = false
    }
  }

  /**
   * Takes are named after the paragraph they read, so the montage list can be
   * read down like the passage itself.
   */
  function labelOf(index: number) {
    const p = studio.paragraphs.value[index]
    if (!p) return 'toma'
    const opening = p.text.slice(0, 46).trim()
    return `¶${index + 1} · ${opening}${p.text.length > 46 ? '…' : ''}`
  }

  /* ---------- what is shown ---------- */

  /**
   * Show or hide the figure with its caption, to record the caption apart.
   * Without one chosen from the list, the first the current paragraph names
   * with its caption.
   */
  function togglePlate() {
    if (!state.value.plate && !plate.value) {
      const here = studio.figureEvents.value
        .find(e => e.paragraph === paragraph.value && e.modo === 'pie')
      if (here) figure.value = here.figura
    }
    state.value.plate = !state.value.plate
    plate.value = state.value.plate
    if (state.value.plate) readingMode.value = true
  }

  /** How the paragraph being recorded is followed (usePace.followOf); null holds the reading still. */
  function setFollow(f: Follow | null) {
    follow.value = f
    if (state.value.phase !== 'recording' && state.value.phase !== 'paused') said.value = 0
  }

  const recording = computed(() => state.value.phase === 'recording')
  const paused = computed(() => state.value.phase === 'paused')
  const armed = computed(() => state.value.phase !== 'idle')
  const busy = computed(() => recording.value || paused.value)

  const dbfs = computed(() =>
    level.value.rms > 0 ? 20 * Math.log10(level.value.rms) : -99,
  )

  const deviceLabel = computed(() =>
    state.value.devices.find(d => d.id === state.value.deviceId)?.label ?? null,
  )

  return {
    state, notice, level, dbfs, uploading, countdown, paragraph, plate, figure,
    readingMode, said, follow, setFollow, openMirror,
    nextQuote, playing, playingQuote,
    recording, paused, armed, busy, deviceLabel,
    connect, disconnect,
    armMic, releaseMic, refreshDevices, toggleMute,
    playNext, replayPrevious, playQuote, currentQuote, stopChain,
    startTake, cancelCountdown, pauseTake, resumeTake, stopTake, discardTake,
    togglePlate,
  }
}
