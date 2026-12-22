import { useState, useEffect, useCallback } from 'react'
import type { StudyPreferences } from '../types'
import { storage } from '../lib/storage/storage'

/**
 * Manages persisted study preferences (dark mode, focus/zen mode, blind listening,
 * subtitles, and audio lead-in) and syncs the dark-mode class on <html>.
 */
export function useStudyPreferences() {
  const [preferences, setPreferences] = useState<StudyPreferences>(() =>
    storage.loadPreferences()
  )

  const [isFocusMode, setIsFocusMode] = useState<boolean>(() => preferences.isFocusMode ?? false)
  const [isBlindListening, setIsBlindListening] = useState<boolean>(
    () => preferences.isBlindListening ?? false
  )
  const [isDarkMode, setIsDarkMode] = useState<boolean>(() => {
    if (typeof preferences.isDarkMode === 'boolean') {
      return preferences.isDarkMode
    }
    return (
      typeof window !== 'undefined' &&
      Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches)
    )
  })
  const [showSubtitles, setShowSubtitles] = useState<boolean>(
    () => preferences.showSubtitles ?? false
  )
  const [hasAudioLeadIn, setHasAudioLeadIn] = useState<boolean>(() => {
    const saved = preferences.hasAudioLeadIn
    return saved !== undefined ? saved : false
  })

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.classList.toggle('dark', isDarkMode)
    }
  }, [isDarkMode])

  const updatePreference = useCallback(
    <K extends keyof StudyPreferences>(key: K, value: StudyPreferences[K]) => {
      setPreferences((currentPrefs) => {
        const updated = { ...currentPrefs, [key]: value }
        storage.savePreferences(updated)
        return updated
      })
    },
    []
  )

  const toggleDarkMode = useCallback(() => {
    setIsDarkMode((prev) => {
      const next = !prev
      updatePreference('isDarkMode', next)
      return next
    })
  }, [updatePreference])

  const toggleFocusMode = useCallback(() => {
    setIsFocusMode((prev) => {
      const next = !prev
      updatePreference('isFocusMode', next)
      return next
    })
  }, [updatePreference])

  const toggleBlindListening = useCallback(() => {
    setIsBlindListening((prev) => {
      const next = !prev
      updatePreference('isBlindListening', next)
      return next
    })
  }, [updatePreference])

  const toggleSubtitles = useCallback(() => {
    setShowSubtitles((prev) => {
      const next = !prev
      updatePreference('showSubtitles', next)
      return next
    })
  }, [updatePreference])

  const toggleAudioLeadIn = useCallback(() => {
    setHasAudioLeadIn((prev) => {
      const next = !prev
      updatePreference('hasAudioLeadIn', next)
      return next
    })
  }, [updatePreference])

  return {
    preferences,
    setPreferences,
    isFocusMode,
    setIsFocusMode,
    isBlindListening,
    isDarkMode,
    showSubtitles,
    hasAudioLeadIn,
    toggleDarkMode,
    toggleFocusMode,
    toggleBlindListening,
    toggleSubtitles,
    toggleAudioLeadIn,
  }
}
