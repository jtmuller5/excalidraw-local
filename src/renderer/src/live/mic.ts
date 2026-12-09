// The microphone, streamed to a realtime transcriber over a websocket (the address is set in
// Settings → Services). Audio goes as 16 kHz mono PCM16 in base64, in OpenAI's realtime
// transcription events; the transcriber says when a sentence ends (a pause), and sends what
// it heard so far in between. Written against Qwen3-ASR behind a small FastAPI server.

const RATE = 16000
// How often a chunk of audio is sent, and how often the words so far come back.
const SEND_MS = 100
const PARTIAL_MS = 600
// The pause that ends a sentence. Long enough that a breath mid-thought is not an end.
const SILENCE_MS = 650
// Speech with no pause in it is cut into pieces this long, so drawing never waits for a breath.
const MAX_SENTENCE_SEC = 8

export type MicEvents = {
  /** The words of the sentence still being said. */
  partial(text: string): void
  /** A finished sentence. */
  sentence(text: string): void
  /** The connection or the microphone failed, or stopped. */
  ended(error: string | null): void
}

// Collects the microphone's samples off the audio thread. Inline, so nothing extra ships.
const WORKLET = `
class Tap extends AudioWorkletProcessor {
  process(inputs) {
    const channel = inputs[0] && inputs[0][0]
    if (channel) this.port.postMessage(channel.slice(0))
    return true
  }
}
registerProcessor('tap', Tap)
`

function toBase64(samples: Float32Array[]): string {
  const total = samples.reduce((n, s) => n + s.length, 0)
  const pcm = new Int16Array(total)
  let at = 0
  for (const block of samples) {
    for (let i = 0; i < block.length; i++) pcm[at++] = Math.max(-1, Math.min(1, block[i])) * 0x7fff
  }
  const bytes = new Uint8Array(pcm.buffer)
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

/** Start listening. Resolves to a function that stops. */
export async function listen(address: string, events: MicEvents): Promise<() => void> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true }
  })
  // The browser resamples to 16 kHz itself when the context asks for it.
  const context = new AudioContext({ sampleRate: RATE })
  await context.audioWorklet.addModule(URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' })))
  const source = context.createMediaStreamSource(stream)
  const tap = new AudioWorkletNode(context, 'tap')
  source.connect(tap)

  const socket = new WebSocket(address)
  let pending: Float32Array[] = []
  let stopped = false
  let timer: number | undefined

  const stop = (error: string | null = null): void => {
    if (stopped) return
    stopped = true
    window.clearInterval(timer)
    tap.port.onmessage = null
    source.disconnect()
    tap.disconnect()
    stream.getTracks().forEach((t) => t.stop())
    context.close().catch(() => undefined)
    if (socket.readyState === WebSocket.OPEN) {
      // Whatever was being said when Stop was pressed still counts.
      socket.send(JSON.stringify({ type: 'input_audio_buffer.commit' }))
      window.setTimeout(() => socket.close(), 1500)
    } else socket.close()
    events.ended(error)
  }

  tap.port.onmessage = (e: MessageEvent<Float32Array>) => pending.push(e.data)
  socket.onopen = () => {
    socket.send(
      JSON.stringify({
        type: 'session.update',
        session: {
          input_audio_format: 'pcm',
          sample_rate: RATE,
          input_audio_transcription: { language: 'English' },
          turn_detection: { type: 'server_vad', silence_duration_ms: SILENCE_MS },
          partial_interval_ms: PARTIAL_MS,
          // A long stretch with no pause still gets drawn every few sentences.
          max_utterance_sec: MAX_SENTENCE_SEC,
          final_transcript: false
        }
      })
    )
    timer = window.setInterval(() => {
      if (!pending.length || socket.readyState !== WebSocket.OPEN) return
      const audio = toBase64(pending)
      pending = []
      socket.send(JSON.stringify({ type: 'input_audio_buffer.append', audio }))
    }, SEND_MS)
  }
  socket.onmessage = (e) => {
    const msg = JSON.parse(String(e.data))
    if (msg.type === 'conversation.item.input_audio_transcription.text') events.partial(msg.text ?? '')
    else if (msg.type === 'conversation.item.input_audio_transcription.completed') {
      events.partial('')
      if (msg.text?.trim()) events.sentence(msg.text.trim())
    } else if (msg.type === 'error') stop(`The transcriber failed: ${msg.detail ?? 'unknown error'}`)
  }
  socket.onerror = () => stop(`Could not reach the transcriber at ${address}. Check the address in Settings → Services, and that the machine is up.`)
  socket.onclose = () => stop()
  return () => stop()
}
