import { Hono } from 'hono'
import type { Env, Variables } from '../types'

export const ttsRouter = new Hono<{ Bindings: Env; Variables: Variables }>()

const ALLOWED_LANGS = new Set(['en', 'en-US', 'en-GB', 'en-AU'])

interface NeuralVoiceConfig {
  model: string
  speaker: string
  provider: string
}

// Clear, expressive conversational neural voices per accent & speaker slot (0 = Female, 1 = Male)
// UK uses Aura-1 Athena (smooth British Female) & Helios (clear, bright British Male — lighter than Draco)
const NEURAL_VOICES: Record<string, [NeuralVoiceConfig, NeuralVoiceConfig]> = {
  'en-GB': [
    { model: '@cf/deepgram/aura-1', speaker: 'athena', provider: 'workers-ai-aura-1' },
    { model: '@cf/deepgram/aura-1', speaker: 'helios', provider: 'workers-ai-aura-1' },
  ],
  'en-US': [
    { model: '@cf/deepgram/aura-2-en', speaker: 'thalia', provider: 'workers-ai-aura-2' },
    { model: '@cf/deepgram/aura-2-en', speaker: 'apollo', provider: 'workers-ai-aura-2' },
  ],
  'en-AU': [
    { model: '@cf/deepgram/aura-2-en', speaker: 'theia', provider: 'workers-ai-aura-2' },
    { model: '@cf/deepgram/aura-2-en', speaker: 'hyperion', provider: 'workers-ai-aura-2' },
  ],
}

function detectEmotionLabel(text: string): string {
  const cleaned = text.trim()
  const urgent =
    /\b(hold on|wait|careful|risky|urgent|alert|outage|down|failed|failing|error|crash|crashed|blocked|blocks|spike|spiking|dropped|dropping|warning|critical|broken|timeout|immediately|right away|asap)\b/i.test(
      cleaned
    )
  const relieved =
    /\b(nice|great|awesome|perfect|fixed|resolved|recovered|cleanly|back to normal|good catch|thank|thanks|glad|finally|working again|looks good|all clear|well done)\b/i.test(
      cleaned
    )
  if (relieved && (cleaned.includes('!') || !urgent)) return 'relieved'
  if (urgent) return 'urgent'
  if (cleaned.includes('!')) return 'relieved'
  if (cleaned.endsWith('?')) return 'questioning'
  if (
    /\b(let us|let's|first|then|already wrote|no rush|quiet|calm|normal|regular|routine|summary|notes|logbook|handover|scheduled|planned)\b/i.test(
      cleaned
    )
  ) {
    return 'calm'
  }
  return 'neutral'
}

function splitForTtsChunks(text: string, maxLen = 180): string[] {
  const cleaned = text.trim().replace(/\s+/g, ' ')
  if (cleaned.length <= maxLen) return [cleaned]

  const words = cleaned.split(' ')
  const chunks: string[] = []
  let current = ''

  for (const word of words) {
    if (!current) {
      current = word
    } else if (current.length + 1 + word.length <= maxLen) {
      current += ` ${word}`
    } else {
      chunks.push(current)
      current = word
    }
  }
  if (current) chunks.push(current)
  return chunks
}

function concatUint8Arrays(arrays: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const totalLength = arrays.reduce((sum, arr) => sum + arr.byteLength, 0)
  const merged = new Uint8Array(new ArrayBuffer(totalLength))
  let offset = 0
  for (const arr of arrays) {
    merged.set(arr, offset)
    offset += arr.byteLength
  }
  return merged
}

async function readAiAudioBytes(aiOutput: unknown): Promise<Uint8Array<ArrayBuffer> | null> {
  if (!aiOutput) return null
  if (aiOutput instanceof Response) {
    const buf = await aiOutput.arrayBuffer()
    return buf.byteLength >= 64 ? new Uint8Array(buf) : null
  }
  if (aiOutput instanceof ArrayBuffer) {
    return aiOutput.byteLength >= 64 ? new Uint8Array(aiOutput) : null
  }
  if (aiOutput instanceof Uint8Array) {
    if (aiOutput.byteLength < 64) return null
    const copy = new Uint8Array(new ArrayBuffer(aiOutput.byteLength))
    copy.set(aiOutput)
    return copy
  }
  if (typeof ReadableStream !== 'undefined' && aiOutput instanceof ReadableStream) {
    const reader = aiOutput.getReader()
    const chunks: Uint8Array[] = []
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (value instanceof Uint8Array) chunks.push(value)
    }
    const merged = concatUint8Arrays(chunks)
    return merged.byteLength >= 64 ? merged : null
  }
  return null
}

function buildAudioResponse(
  bytes: Uint8Array<ArrayBuffer>,
  meta: {
    provider: string
    speaker: string
    distinctVoice: boolean
    emotion: string
    contentType?: string
  }
): Response {
  return new Response(bytes, {
    status: 200,
    headers: {
      'Content-Type': meta.contentType || 'audio/mpeg',
      'Content-Length': String(bytes.byteLength),
      'Accept-Ranges': 'bytes',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Expose-Headers':
        'X-Tts-Provider, X-Tts-Speaker, X-Tts-Distinct-Voice, X-Tts-Emotion',
      'Cross-Origin-Resource-Policy': 'cross-origin',
      'Cache-Control': 'public, max-age=86400',
      'X-Tts-Provider': meta.provider,
      'X-Tts-Speaker': meta.speaker,
      'X-Tts-Distinct-Voice': meta.distinctVoice ? '1' : '0',
      'X-Tts-Emotion': meta.emotion,
    },
  })
}

ttsRouter.get('/', async (c) => {
  const rawText = (c.req.query('text') || '').trim()
  const rawLang = (c.req.query('lang') || 'en-GB').trim()
  const lang = ALLOWED_LANGS.has(rawLang) ? rawLang : 'en-GB'
  const rawSpeaker = Number.parseInt(c.req.query('speaker') || '0', 10)
  const speakerSlot: 0 | 1 = Number.isFinite(rawSpeaker) && Math.abs(rawSpeaker) % 2 === 1 ? 1 : 0
  const emotion = detectEmotionLabel(rawText)

  if (!rawText) {
    return c.json({ success: false, error: 'Missing required query parameter: text' }, 400)
  }

  if (rawText.length > 500) {
    return c.json({ success: false, error: 'Text exceeds maximum 500 characters per segment' }, 400)
  }

  // Check Cloudflare Edge Cache (v4 key for expressive neural voices + prosody)
  const cacheApi =
    typeof caches !== 'undefined' ? (caches as unknown as { default?: Cache }).default : undefined
  const cacheKeyUrl = `https://tts-cache.listenflow.internal/v4-neural?lang=${encodeURIComponent(lang)}&spk=${speakerSlot}&text=${encodeURIComponent(rawText)}`
  const cacheRequest = new Request(cacheKeyUrl, { method: 'GET' })

  if (cacheApi) {
    try {
      const cached = await cacheApi.match(cacheRequest)
      if (cached) {
        return cached
      }
    } catch {
      // ignore cache errors in non-Workers test environments
    }
  }

  // 1. Primary: Cloudflare Workers AI expressive neural voices (clear UK Athena/Helios, US Thalia/Apollo, AU Theia/Hyperion)
  if (c.env?.AI) {
    const voicePair = NEURAL_VOICES[lang] || NEURAL_VOICES['en-GB']
    const voiceCfg = voicePair[speakerSlot]
    try {
      const aiOutput = await c.env.AI.run(voiceCfg.model, {
        text: rawText,
        speaker: voiceCfg.speaker,
        encoding: 'mp3',
      })
      const neuralBytes = await readAiAudioBytes(aiOutput)
      if (neuralBytes) {
        const response = buildAudioResponse(neuralBytes, {
          provider: voiceCfg.provider,
          speaker: voiceCfg.speaker,
          distinctVoice: true,
          emotion,
          contentType: 'audio/mpeg',
        })
        if (cacheApi) {
          try {
            c.executionCtx?.waitUntil(cacheApi.put(cacheRequest, response.clone()))
          } catch {
            // ignore in tests
          }
        }
        return response
      }
    } catch (err) {
      console.warn(`[API tts:neural fallback ${voiceCfg.model}/${voiceCfg.speaker}]`, err)
    }
  }

  // 2. Fallback: Google Translate TTS
  try {
    const chunks = splitForTtsChunks(rawText, 180)
    const audioBuffers: Uint8Array[] = []

    for (const chunk of chunks) {
      const upstreamCandidates = [
        `https://translate.googleapis.com/translate_tts?ie=UTF-8&client=gtx&tl=${encodeURIComponent(lang)}&q=${encodeURIComponent(chunk)}`,
        `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${encodeURIComponent(lang)}&q=${encodeURIComponent(chunk)}`,
      ]

      let chunkBuf: Uint8Array | null = null
      let lastStatus = 502

      for (const upstreamUrl of upstreamCandidates) {
        try {
          const upstreamRes = await fetch(upstreamUrl, {
            headers: {
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
              Referer: 'https://translate.google.com/',
              Accept: 'audio/mpeg,audio/*;q=0.9,*/*;q=0.8',
            },
          })

          if (!upstreamRes.ok) {
            lastStatus = upstreamRes.status
            continue
          }

          const contentType = (upstreamRes.headers.get('content-type') || '').toLowerCase()
          if (contentType.includes('text/html')) {
            lastStatus = 502
            continue
          }

          const arrayBuf = await upstreamRes.arrayBuffer()
          if (arrayBuf.byteLength < 64) {
            lastStatus = 502
            continue
          }

          chunkBuf = new Uint8Array(arrayBuf)
          break
        } catch {
          lastStatus = 502
        }
      }

      if (!chunkBuf) {
        return c.json(
          { success: false, error: `Upstream TTS provider failed (${lastStatus})` },
          502
        )
      }

      audioBuffers.push(chunkBuf)
    }

    const merged = concatUint8Arrays(audioBuffers)
    const response = buildAudioResponse(merged, {
      provider: 'google-translate',
      speaker: lang,
      distinctVoice: false,
      emotion,
      contentType: 'audio/mpeg',
    })

    if (cacheApi) {
      try {
        c.executionCtx?.waitUntil(cacheApi.put(cacheRequest, response.clone()))
      } catch {
        // ignore in tests
      }
    }

    return response
  } catch (err) {
    console.error('[API tts:proxy error]', err)
    return c.json({ success: false, error: 'Failed to synthesize speech audio' }, 500)
  }
})
