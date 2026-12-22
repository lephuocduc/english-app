import { useEffect, type Dispatch, type MutableRefObject, type SetStateAction } from 'react'
import type { Lesson, NavTab, UserLessonProgress } from '../types'
import { getMaxUnlockedIndex } from '../lib/dictation/resumeManager'

interface UseDictationHotkeysOptions {
  activeTab: NavTab
  activeLesson?: Lesson
  activeSegmentIndexRef: MutableRefObject<number>
  allLessonsProgressRef: MutableRefObject<Record<string, UserLessonProgress>>
  isFocusMode: boolean
  setIsFocusMode: Dispatch<SetStateAction<boolean>>
  setShowKeyboardShortcuts: Dispatch<SetStateAction<boolean>>
  handleSelectSegment: (index: number) => void
  handleReplayCurrent: () => void
  handleTogglePlayPause: () => void
  handleToggleLoop: () => void
  toggleFocusMode: () => void
  toggleBlindListening: () => void
  toggleSubtitles: () => void
  toggleAudioLeadIn: () => void
}

/**
 * Global keyboard shortcuts for ListenFlow dictation studio:
 * - Space (outside inputs): play/pause
 * - Ctrl+Space / Alt+R: replay current segment
 * - Alt+L / Alt+Z / Alt+B / Alt+C / Alt+P: loop, zen, blind, subtitles, lead-in
 * - Alt+J: jump to highest unlocked sentence
 * - Alt+ArrowLeft / Alt+ArrowRight: previous / next unlocked sentence
 * - ?: toggle shortcuts modal; Esc: exit focus mode
 */
export function useDictationHotkeys({
  activeTab,
  activeLesson,
  activeSegmentIndexRef,
  allLessonsProgressRef,
  isFocusMode,
  setIsFocusMode,
  setShowKeyboardShortcuts,
  handleSelectSegment,
  handleReplayCurrent,
  handleTogglePlayPause,
  handleToggleLoop,
  toggleFocusMode,
  toggleBlindListening,
  toggleSubtitles,
  toggleAudioLeadIn,
}: UseDictationHotkeysOptions) {
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      const activeEl = document.activeElement as HTMLElement | null
      const isTyping =
        activeEl?.tagName === 'INPUT' ||
        activeEl?.tagName === 'TEXTAREA' ||
        activeEl?.isContentEditable

      if (e.key === '?' && !isTyping) {
        e.preventDefault()
        setShowKeyboardShortcuts((prev) => !prev)
        return
      }

      if (activeTab !== 'practice') return

      if (e.code === 'Space' && !isTyping) {
        e.preventDefault()
        handleTogglePlayPause()
        return
      }

      if (
        (e.ctrlKey && e.code === 'Space') ||
        (e.altKey && e.key.toLowerCase() === 'r')
      ) {
        e.preventDefault()
        if (e.repeat) return
        handleReplayCurrent()
        return
      }

      if (e.altKey && e.key.toLowerCase() === 'l') {
        e.preventDefault()
        if (e.repeat) return
        handleToggleLoop()
        return
      }

      if (e.altKey && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.repeat) return
        toggleFocusMode()
        return
      }

      if (e.altKey && e.key.toLowerCase() === 'b') {
        e.preventDefault()
        if (e.repeat) return
        toggleBlindListening()
        return
      }

      if (e.altKey && e.key.toLowerCase() === 'c') {
        e.preventDefault()
        if (e.repeat) return
        toggleSubtitles()
        return
      }

      if (e.altKey && e.key.toLowerCase() === 'p') {
        e.preventDefault()
        if (e.repeat) return
        toggleAudioLeadIn()
        return
      }

      if (e.altKey && e.key.toLowerCase() === 'j') {
        e.preventDefault()
        if (e.repeat) return
        if (activeLesson && activeLesson.sentences.length > 0) {
          const curIdx = activeSegmentIndexRef.current
          const progressMap = allLessonsProgressRef.current[activeLesson.id]?.sentenceProgress || {}
          const targetIdx = getMaxUnlockedIndex(activeLesson.sentences, progressMap)
          if (targetIdx !== curIdx) {
            handleSelectSegment(targetIdx)
          }
        }
        return
      }

      if (e.key === 'Escape' && isFocusMode) {
        e.preventDefault()
        setIsFocusMode(false)
        return
      }

      if (activeLesson && activeLesson.sentences.length > 0) {
        if (e.altKey && e.key === 'ArrowLeft') {
          e.preventDefault()
          if (e.repeat) return
          const curIdx = activeSegmentIndexRef.current
          if (curIdx > 0) {
            handleSelectSegment(curIdx - 1)
          }
        } else if (e.altKey && e.key === 'ArrowRight') {
          e.preventDefault()
          if (e.repeat) return
          const curIdx = activeSegmentIndexRef.current
          const progressMap = allLessonsProgressRef.current[activeLesson.id]?.sentenceProgress || {}
          const maxUnlocked = getMaxUnlockedIndex(activeLesson.sentences, progressMap)
          if (curIdx < maxUnlocked && curIdx < activeLesson.sentences.length - 1) {
            handleSelectSegment(curIdx + 1)
          }
        }
      }
    }

    window.addEventListener('keydown', handleGlobalKeyDown)
    return () => window.removeEventListener('keydown', handleGlobalKeyDown)
  }, [
    activeTab,
    activeLesson,
    activeSegmentIndexRef,
    allLessonsProgressRef,
    handleSelectSegment,
    handleReplayCurrent,
    handleTogglePlayPause,
    handleToggleLoop,
    toggleFocusMode,
    toggleBlindListening,
    toggleSubtitles,
    toggleAudioLeadIn,
    isFocusMode,
    setIsFocusMode,
    setShowKeyboardShortcuts,
  ])
}
