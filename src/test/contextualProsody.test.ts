import { describe, it, expect } from 'vitest'
import { detectSentenceEmotion } from '../lib/audio/contextualProsody'

describe('Contextual Emotional Prosody Analyzer', () => {
  it('detects urgent tone for production alert / risky sentences', () => {
    const profile = detectSentenceEmotion(
      'Hold on, rule number four looks risky because it blocks outbound probes from our live monitor.'
    )
    expect(profile.tone).toBe('urgent')
    expect(profile.speedMultiplier).toBeGreaterThan(1.0)
    expect(profile.pitchRatio).toBeGreaterThan(1.0)
  })

  it('detects relieved tone for positive recovery sentences', () => {
    const profile = detectSentenceEmotion(
      'Nice! Latency already dropped back under one hundred milliseconds and login calls are climbing steadily.'
    )
    expect(profile.tone).toBe('relieved')
    expect(profile.pitchRatio).toBeGreaterThan(1.0)
  })

  it('detects questioning tone for interrogative sentences', () => {
    const profile = detectSentenceEmotion('Did anyone change the cache lifetime settings earlier?')
    expect(profile.tone).toBe('questioning')
    expect(profile.pitchRatio).toBeGreaterThan(1.0)
  })

  it('detects calm tone for routine handover / notes sentences', () => {
    const profile = detectSentenceEmotion(
      'Only two small printer requests, and I already wrote short notes in our logbook.'
    )
    expect(profile.tone).toBe('calm')
    expect(profile.speedMultiplier).toBeLessThan(1.0)
    expect(profile.pitchRatio).toBeLessThan(1.0)
  })
})
