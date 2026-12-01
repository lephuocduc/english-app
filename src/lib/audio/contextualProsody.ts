export type EmotionTone = 'urgent' | 'relieved' | 'questioning' | 'calm' | 'neutral'

export interface ContextualProsodyProfile {
  tone: EmotionTone
  speedMultiplier: number
  pitchRatio: number
  gainMultiplier: number
}

const URGENT_PATTERN =
  /\b(hold on|wait|careful|risky|urgent|alert|outage|down|failed|failing|error|crash|crashed|blocked|blocks|spike|spiking|dropped|dropping|warning|critical|broken|timeout|immediately|right away|asap|stuck|overload|overloaded)\b/i

const RELIEVED_PATTERN =
  /\b(nice|great|awesome|perfect|fixed|resolved|recovered|cleanly|back to normal|good catch|thank|thanks|glad|finally|working again|looks good|all clear|well done|relief|solved|smoothly)\b/i

const CALM_PATTERN =
  /\b(let us|let's|first|then|already wrote|no rush|quiet|calm|normal|regular|routine|summary|notes|logbook|handover|scheduled|planned|just a quick|only two|everything else|step by step)\b/i

const PROSODY_PROFILES: Record<EmotionTone, ContextualProsodyProfile> = {
  urgent: {
    tone: 'urgent',
    speedMultiplier: 1.05,
    pitchRatio: 1.025,
    gainMultiplier: 1.05,
  },
  relieved: {
    tone: 'relieved',
    speedMultiplier: 1.02,
    pitchRatio: 1.03,
    gainMultiplier: 1.03,
  },
  questioning: {
    tone: 'questioning',
    speedMultiplier: 1.01,
    pitchRatio: 1.015,
    gainMultiplier: 1.0,
  },
  calm: {
    tone: 'calm',
    speedMultiplier: 0.96,
    pitchRatio: 0.985,
    gainMultiplier: 0.98,
  },
  neutral: {
    tone: 'neutral',
    speedMultiplier: 1.0,
    pitchRatio: 1.0,
    gainMultiplier: 1.0,
  },
}

/**
 * Infers a subtle, natural conversational prosody profile from a sentence's
 * lexical cues and punctuation so spoken dialogue reflects real workplace emotion.
 */
export function detectSentenceEmotion(text: string): ContextualProsodyProfile {
  const cleaned = (text || '').trim()
  if (!cleaned) return PROSODY_PROFILES.neutral

  const hasUrgent = URGENT_PATTERN.test(cleaned)
  const hasRelieved = RELIEVED_PATTERN.test(cleaned)
  const isQuestion = cleaned.endsWith('?')
  const isExclamation = cleaned.includes('!')

  // Positive resolution overrides urgency when celebrating recovery (e.g. "Nice! Latency dropped back under 100ms")
  if (hasRelieved && (isExclamation || !hasUrgent)) {
    return PROSODY_PROFILES.relieved
  }

  if (hasUrgent) {
    return PROSODY_PROFILES.urgent
  }

  if (isExclamation) {
    return PROSODY_PROFILES.relieved
  }

  if (isQuestion) {
    return PROSODY_PROFILES.questioning
  }

  if (CALM_PATTERN.test(cleaned)) {
    return PROSODY_PROFILES.calm
  }

  return PROSODY_PROFILES.neutral
}
