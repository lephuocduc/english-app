import { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import {
  Sparkles,
  Sliders,
  ExternalLink,
  Video,
  Loader2,
  CheckCircle2,
  AlertCircle,
  X,
  Minimize2,
  Moon,
  Sun,
  Headphones,
  EyeOff,
  ChevronRight,
} from 'lucide-react'
import type {
  Lesson,
  NavTab,
  SentenceSegment,
  StudyPreferences,
  UserLessonProgress,
  UserSentenceProgress,
  VocabularyItem,
  VocabularyReviewLog,
} from './types'
import { DEFAULT_YOUTUBE_VIDEOS } from './data/defaultVideo'
import { DEFAULT_B1_B2_AUDIO_LESSONS } from './data/defaultAudioLessons'
import { storage, isTestEnvironment } from './lib/storage/storage'
import { apiClient } from './lib/api/client'
import { parseYouTubeUrl } from './features/youtube/urlParser'
import { useYouTubePlayer } from './features/youtube/useYouTubePlayer'
import { YouTubePlayerView } from './features/youtube/YouTubePlayerView'
import { useAudioLessonPlayer } from './features/audio/useAudioLessonPlayer'
import { AudioPlayerView } from './features/audio/AudioPlayerView'
import { isAudioLesson } from './lib/audio/textToLesson'
import { buildLessonSpeakerMap } from './lib/audio/dialogueVoices'
import { SentenceList } from './features/dictation/SentenceList'
import { DictationStudio } from './features/dictation/DictationStudio'
import { CompletedLessonTranscript } from './features/dictation/CompletedLessonTranscript'
import { LessonsView } from './features/lessons/LessonsView'
import { VocabularyView } from './features/vocabulary/VocabularyView'
import { ProgressView } from './features/progress/ProgressView'
import { Navbar } from './components/Navbar'
import { KeyboardShortcutsModal } from './components/KeyboardShortcutsModal'
import { CloudSyncModal } from './components/CloudSyncModal'
import { DailyStreakModal } from './components/DailyStreakModal'
import { AutoStartModal } from './components/AutoStartModal'
import { TranscriptImportModal } from './features/transcript/TranscriptImportModal'
import { fetchYouTubeVideoMetadata } from './lib/youtube/videoMetadata'
import { lookupContextualWord } from './lib/translation/itOpsWordDictionary'
import { getDueVocabulary, createInitialFSRSFields } from './lib/srs/fsrsEngine'
import {
  getMaxUnlockedIndex,
  getNextSameLevelLesson,
  getResumeSegmentIndex,
  isLessonFinished,
  selectHomeLessonId,
  getNextUncompletedLesson,
} from './lib/dictation/resumeManager'
import type { PhoneCallLevel, StreakData, VoiceAccent } from './types'

const IS_VITEST = isTestEnvironment()

export function App() {
  // Navigation tab state
  const [activeTab, setActiveTab] = useState<NavTab>('practice')
  const [showKeyboardShortcuts, setShowKeyboardShortcuts] = useState(false)
  const [showCloudSyncModal, setShowCloudSyncModal] = useState(false)
  const [showDailyStreakModal, setShowDailyStreakModal] = useState(false)
  const [showAutoStartModal, setShowAutoStartModal] = useState(false)

  // Daily Streak state & celebration notification
  const [streakData, setStreakData] = useState<StreakData>(() => storage.loadStreak())
  const [streakCelebration, setStreakCelebration] = useState<{
    show: boolean
    streak: number
    freezeUsed: boolean
  } | null>(null)

  // Auto-dismiss streak celebration popup after 3.5 seconds
  useEffect(() => {
    if (streakCelebration?.show) {
      const timer = window.setTimeout(() => {
        setStreakCelebration(null)
      }, 3500)
      return () => window.clearTimeout(timer)
    }
  }, [streakCelebration?.show])

  // Quick YouTube URL input state
  const [quickUrlInput, setQuickUrlInput] = useState('')
  const [quickImportError, setQuickImportError] = useState<string | null>(null)
  const [showQuickUrlBar, setShowQuickUrlBar] = useState(false)
  const [showFloatingHud, setShowFloatingHud] = useState(true)

  const defaultInitialLessons = IS_VITEST
    ? DEFAULT_YOUTUBE_VIDEOS
    : [...DEFAULT_YOUTUBE_VIDEOS, ...DEFAULT_B1_B2_AUDIO_LESSONS]

  // YouTube Videos & Audio Lessons list + Active lesson state
  const [videosList, setVideosList] = useState<Lesson[]>(() => {
    const saved = storage.loadVideos()
    if (saved && saved.length > 0) return saved
    if (!IS_VITEST) {
      storage.saveVideos(defaultInitialLessons)
    }
    return defaultInitialLessons
  })

  useEffect(() => {
    if (!IS_VITEST) {
      const updated = storage.seedPresetAudioLessons(false)
      setVideosList(updated)
      if (!hasUserManuallySelectedLessonRef.current) {
        const map: Record<string, UserLessonProgress> = {}
        updated.forEach((l) => {
          const prog = storage.loadLessonProgress(l.id)
          if (prog) map[l.id] = prog
        })
        const recommendedId = selectHomeLessonId(updated, map, storage.loadActiveLessonId())
        setActiveLessonId(recommendedId)
        const targetLesson = recommendedId
          ? updated.find((l) => l.id === recommendedId)
          : undefined
        const nextIdx = targetLesson ? getResumeSegmentIndex(targetLesson, map[recommendedId]) : 0
        activeSegmentIndexRef.current = nextIdx
        setActiveSegmentIndex(nextIdx)
      }
    }
  }, [])

  const hasUserManuallySelectedLessonRef = useRef(false)

  const [activeLessonId, setActiveLessonId] = useState<string>(() => {
    const savedId = storage.loadActiveLessonId()
    const initialList = storage.loadVideos() || defaultInitialLessons
    const initialProgressMap: Record<string, UserLessonProgress> = {}
    initialList.forEach((l) => {
      const prog = storage.loadLessonProgress(l.id)
      if (prog) initialProgressMap[l.id] = prog
    })
    return selectHomeLessonId(initialList, initialProgressMap, savedId)
  })

  // Selected sentence segment index (intelligently resumes where left off or next uncompleted sentence)
  const [activeSegmentIndex, setActiveSegmentIndex] = useState<number>(() => {
    const savedId = storage.loadActiveLessonId()
    const initialList = storage.loadVideos() || defaultInitialLessons
    const initialProgressMap: Record<string, UserLessonProgress> = {}
    initialList.forEach((l) => {
      const prog = storage.loadLessonProgress(l.id)
      if (prog) initialProgressMap[l.id] = prog
    })
    const pickedId = selectHomeLessonId(initialList, initialProgressMap, savedId)
    const lesson = pickedId ? initialList.find((l) => l.id === pickedId) : undefined
    if (!lesson) return 0
    return getResumeSegmentIndex(lesson, initialProgressMap[lesson.id])
  })
  const activeSegmentIndexRef = useRef<number>(0)
  useEffect(() => {
    activeSegmentIndexRef.current = activeSegmentIndex
  }, [activeSegmentIndex])

  // Local storage state
  const [preferences, setPreferences] = useState<StudyPreferences>(() =>
    storage.loadPreferences()
  )

  // Focus, Blind Listening, and Dark Mode States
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

  // Sync dark class on root document element
  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.classList.toggle('dark', isDarkMode)
    }
  }, [isDarkMode])

  const toggleDarkMode = useCallback(() => {
    setIsDarkMode((prev) => {
      const next = !prev
      setPreferences((currentPrefs) => {
        const updated = { ...currentPrefs, isDarkMode: next }
        storage.savePreferences(updated)
        return updated
      })
      return next
    })
  }, [])

  const toggleFocusMode = useCallback(() => {
    setIsFocusMode((prev) => {
      const next = !prev
      setPreferences((currentPrefs) => {
        const updated = { ...currentPrefs, isFocusMode: next }
        storage.savePreferences(updated)
        return updated
      })
      return next
    })
  }, [])

  const toggleBlindListening = useCallback(() => {
    setIsBlindListening((prev) => {
      const next = !prev
      setPreferences((currentPrefs) => {
        const updated = { ...currentPrefs, isBlindListening: next }
        storage.savePreferences(updated)
        return updated
      })
      return next
    })
  }, [])

  const [showSubtitles, setShowSubtitles] = useState<boolean>(
    () => preferences.showSubtitles ?? false
  )

  const toggleSubtitles = useCallback(() => {
    setShowSubtitles((prev) => {
      const next = !prev
      setPreferences((currentPrefs) => {
        const updated = { ...currentPrefs, showSubtitles: next }
        storage.savePreferences(updated)
        return updated
      })
      return next
    })
  }, [])

  // 1-second pre-roll audio lead-in state for smooth sentence transitions (off by default)
  const [hasAudioLeadIn, setHasAudioLeadIn] = useState<boolean>(() => {
    const saved = preferences.hasAudioLeadIn
    return saved !== undefined ? saved : false
  })

  const toggleAudioLeadIn = useCallback(() => {
    setHasAudioLeadIn((prev) => {
      const next = !prev
      setPreferences((currentPrefs) => {
        const updated = { ...currentPrefs, hasAudioLeadIn: next }
        storage.savePreferences(updated)
        return updated
      })
      return next
    })
  }, [])
  const [allLessonsProgress, setAllLessonsProgress] = useState<
    Record<string, UserLessonProgress>
  >(() => {
    const map: Record<string, UserLessonProgress> = {}
    const initialList = storage.loadVideos() || DEFAULT_YOUTUBE_VIDEOS
    initialList.forEach((l) => {
      const prog = storage.loadLessonProgress(l.id)
      if (prog) map[l.id] = prog
    })
    return map
  })
  const allLessonsProgressRef = useRef(allLessonsProgress)
  useEffect(() => {
    allLessonsProgressRef.current = allLessonsProgress
  }, [allLessonsProgress])
  const [vocabularyList, setVocabularyList] = useState<VocabularyItem[]>(() =>
    storage.loadVocabulary()
  )

  // Calculate count of words due for SRS review today
  const dueVocabularyCount = useMemo(() => {
    return getDueVocabulary(vocabularyList).length
  }, [vocabularyList])

  const activeLesson: Lesson | undefined = activeLessonId
    ? videosList.find((l) => l.id === activeLessonId)
    : undefined

  const allLessonsCompleted = useMemo(
    () =>
      videosList.length > 0 &&
      videosList.every((l) =>
        isLessonFinished(l.sentences, allLessonsProgress[l.id]?.sentenceProgress)
      ),
    [videosList, allLessonsProgress]
  )

  const activeSegment: SentenceSegment | undefined =
    activeLesson?.sentences ? activeLesson.sentences[activeSegmentIndex] : undefined

  const activeLessonProgress = useMemo(() => {
    return activeLesson ? allLessonsProgress[activeLesson.id]?.sentenceProgress || {} : {}
  }, [activeLesson, allLessonsProgress])

  const maxUnlockedIndex = useMemo(() => {
    return getMaxUnlockedIndex(activeLesson?.sentences, activeLessonProgress)
  }, [activeLesson?.sentences, activeLessonProgress])

  const activeLessonFinished = useMemo(
    () => isLessonFinished(activeLesson?.sentences, activeLessonProgress),
    [activeLesson?.sentences, activeLessonProgress]
  )

  const nextUncompletedLesson = useMemo(
    () => getNextUncompletedLesson(videosList, allLessonsProgress, activeLesson?.id),
    [videosList, allLessonsProgress, activeLesson?.id]
  )

  const nextSameLevelLesson = useMemo(
    () =>
      nextUncompletedLesson
        ? getNextSameLevelLesson(videosList, activeLesson, allLessonsProgress) ||
          nextUncompletedLesson
        : null,
    [videosList, activeLesson, allLessonsProgress, nextUncompletedLesson]
  )

  const handleJumpToFullTranscript = useCallback(() => {
    const el = document.getElementById('full-transcript-review')
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }, [])

  // Refresh all state from local storage after cloud sync
  const refreshAllData = useCallback((autoSelectHomeLesson = false) => {
    const freshVideos = storage.loadVideos() || DEFAULT_YOUTUBE_VIDEOS
    setVideosList(freshVideos)
    setVocabularyList(storage.loadVocabulary())
    setStreakData(storage.loadStreak())
    const map: Record<string, UserLessonProgress> = {}
    freshVideos.forEach((l) => {
      const prog = storage.loadLessonProgress(l.id)
      if (prog) map[l.id] = prog
    })
    setAllLessonsProgress(map)

    if (autoSelectHomeLesson && !hasUserManuallySelectedLessonRef.current) {
      const recommendedId = selectHomeLessonId(freshVideos, map, storage.loadActiveLessonId())
      setActiveLessonId(recommendedId)
      storage.saveActiveLessonId(recommendedId)
      const targetLesson = recommendedId
        ? freshVideos.find((l) => l.id === recommendedId)
        : undefined
      if (targetLesson) {
        const nextIdx = getResumeSegmentIndex(targetLesson, map[recommendedId])
        activeSegmentIndexRef.current = nextIdx
        setActiveSegmentIndex(nextIdx)
      } else {
        activeSegmentIndexRef.current = 0
        setActiveSegmentIndex(0)
      }
    }
  }, [])

  // Auto-sync with Cloudflare D1 on initial load (100% Cloud-First)
  useEffect(() => {
    let isMounted = true

    // Direct cloud fetch for vocabulary so list & due counts appear immediately from D1
    apiClient
      .listVocabulary()
      .then((items) => {
        if (isMounted && Array.isArray(items)) {
          storage.saveVocabulary(items)
          setVocabularyList(items)
        }
      })
      .catch(() => { })

    // Direct cloud fetch for streak from D1
    apiClient
      .getStreak()
      .then((remoteStreak) => {
        if (isMounted && remoteStreak) {
          const currentLocal = storage.loadStreak()
          const bestCurrent = Math.max(remoteStreak.currentStreak, currentLocal.currentStreak)
          const bestLongest = Math.max(remoteStreak.longestStreak, currentLocal.longestStreak)
          const bestTotalDays = Math.max(remoteStreak.totalDaysActive, currentLocal.totalDaysActive)
          const mergedStreak: StreakData = {
            ...remoteStreak,
            currentStreak: bestCurrent,
            longestStreak: bestLongest,
            totalDaysActive: bestTotalDays,
            todayCompleted: remoteStreak.todayCompleted || currentLocal.todayCompleted,
            lastActiveDate: remoteStreak.lastActiveDate || currentLocal.lastActiveDate,
            freezeUsedDates: Array.from(
              new Set([...(remoteStreak.freezeUsedDates || []), ...(currentLocal.freezeUsedDates || [])])
            ),
          }
          setStreakData(mergedStreak)
          storage.saveStreak(mergedStreak)

          // If local was ahead of remote, update D1 database
          if (currentLocal.currentStreak > remoteStreak.currentStreak) {
            apiClient.syncStreak(mergedStreak).catch(() => { })
          }
        }
      })
      .catch(() => { })

    storage
      .syncWithCloud()
      .then(() => {
        if (isMounted) {
          refreshAllData(true)
        }
      })
      .catch(() => { })

    return () => {
      isMounted = false
    }
  }, [refreshAllData])

  // Real-time synchronization across browser tabs (via StorageEvent and window focus)
  useEffect(() => {
    const handleStorageChange = (e: StorageEvent) => {
      if (!e.key || e.key === 'listenflow_daily_streak_v1') {
        const updatedStreak = storage.loadStreak()
        setStreakData(updatedStreak)
      }
      if (!e.key || e.key.startsWith('listenflow_progress_') || e.key === 'listenflow_youtube_videos_v2') {
        refreshAllData()
      }
    }

    const handleFocus = () => {
      // Re-evaluate streak and check for latest state when switching tabs
      const freshStreak = storage.loadStreak()
      setStreakData(freshStreak)
      apiClient
        .getStreak()
        .then((remote) => {
          if (remote) {
            const local = storage.loadStreak()
            const bestCurrent = Math.max(remote.currentStreak, local.currentStreak)
            const bestLongest = Math.max(remote.longestStreak, local.longestStreak)
            const bestTotalDays = Math.max(remote.totalDaysActive, local.totalDaysActive)
            const best: StreakData = {
              ...remote,
              currentStreak: bestCurrent,
              longestStreak: bestLongest,
              totalDaysActive: bestTotalDays,
              todayCompleted: remote.todayCompleted || local.todayCompleted,
              lastActiveDate: remote.lastActiveDate || local.lastActiveDate,
              freezeUsedDates: Array.from(
                new Set([...(remote.freezeUsedDates || []), ...(local.freezeUsedDates || [])])
              ),
            }
            setStreakData(best)
            storage.saveStreak(best)
          }
        })
        .catch(() => { })
    }

    window.addEventListener('storage', handleStorageChange)
    window.addEventListener('focus', handleFocus)
    return () => {
      window.removeEventListener('storage', handleStorageChange)
      window.removeEventListener('focus', handleFocus)
    }
  }, [refreshAllData])

  // Helper to update a lesson's title with the real YouTube title
  const updateVideoTitle = useCallback((videoId: string, newTitle: string) => {
    if (!newTitle || !newTitle.trim()) return
    const trimmed = newTitle.trim()
    setVideosList((prev) => {
      let changed = false
      let updatedLessonId = ''
      const updated = prev.map((v) => {
        if (
          v.videoId === videoId &&
          (v.title.startsWith('YouTube: ') ||
            v.title === 'YouTube Video' ||
            v.title === 'Đang tải tiêu đề YouTube...' ||
            v.title === 'Loading YouTube title...' ||
            v.title === `video-${videoId}`)
        ) {
          changed = true
          updatedLessonId = v.id
          return { ...v, title: trimmed }
        }
        return v
      })
      if (changed) {
        storage.saveVideos(updated)
        if (updatedLessonId) {
          apiClient.updateLesson(updatedLessonId, { title: trimmed }).catch(() => { })
        }
      }
      return changed ? updated : prev
    })
  }, [])

  const activeIsAudio = isAudioLesson(activeLesson)

  const activeLessonSpeakers = useMemo(
    () => buildLessonSpeakerMap(activeLesson?.sentences),
    [activeLesson?.sentences]
  )

  const getSegmentSpeakerIndex = useCallback(
    (lessonObj?: Lesson, seg?: SentenceSegment | null): number => {
      if (!seg) return 0
      if (!lessonObj || lessonObj.id === activeLesson?.id) {
        return activeLessonSpeakers.bySegmentId[seg.id]?.speakerIndex ?? 0
      }
      return buildLessonSpeakerMap(lessonObj.sentences).bySegmentId[seg.id]?.speakerIndex ?? 0
    },
    [activeLesson?.id, activeLessonSpeakers]
  )

  // Setup YouTube IFrame Player hook (only active for YouTube video lessons)
  const {
    isReady: isPlayerReady,
    isPlaying,
    playerError,
    playbackRate,
    isLooping,
    toggleLoop,
    reloadPlayer,
    playSegment,
    queueSegmentPlay,
    pauseSegment,
    togglePlayPause,
    changeSpeed,
    getCurrentTime,
  } = useYouTubePlayer({
    containerId: 'listenflow-youtube-player-frame',
    videoId: activeLesson && !activeIsAudio ? activeLesson.videoId : '',
    isVisible: activeTab === 'practice' && Boolean(activeLesson) && !activeIsAudio,
    initialSpeed: preferences.playbackSpeed,
    initialLoop: preferences.isLooping ?? true,
    showSubtitles,
    onVideoMetadata: (meta) => {
      if (meta?.title && activeLesson && !activeIsAudio) {
        updateVideoTitle(activeLesson.videoId, meta.title)
      }
    },
  })

  // Setup Text-to-Audio TTS Player hook (active for Text-to-Audio lessons)
  const audioPlayer = useAudioLessonPlayer({
    initialSpeed: preferences.playbackSpeed,
    initialPhoneCallMode: preferences.isPhoneCallMode ?? true,
    initialPhoneCallLevel: preferences.phoneCallLevel ?? 1,
    initialLoop: preferences.isLooping ?? true,
    initialAccent: preferences.ttsAccent || 'en-GB',
  })

  const [isYouTubeFullPlaying, setIsYouTubeFullPlaying] = useState(false)

  // Clear YouTube full-lesson playing flag when playback stops
  useEffect(() => {
    if (!isPlaying && isYouTubeFullPlaying) {
      setIsYouTubeFullPlaying(false)
    }
  }, [isPlaying, isYouTubeFullPlaying])

  // Sync voice accent when switching between audio lessons (without overriding user accent choice)
  useEffect(() => {
    audioPlayer.stopAudio()
    setIsYouTubeFullPlaying(false)
    if (activeIsAudio && activeLesson?.voiceAccent && !preferences.ttsAccent) {
      audioPlayer.changeVoiceAccent(activeLesson.voiceAccent)
    }
  }, [
    activeLesson?.id,
    activeLesson?.voiceAccent,
    activeIsAudio,
    preferences.ttsAccent,
    audioPlayer.stopAudio,
    audioPlayer.changeVoiceAccent,
  ])

  const effectiveIsPlaying = activeIsAudio ? audioPlayer.isPlaying : isPlaying
  const effectiveIsLooping = activeIsAudio ? audioPlayer.isLooping : isLooping
  const effectiveIsPlayerReady = activeIsAudio ? true : isPlayerReady
  const isPlayingFullLesson = activeIsAudio
    ? audioPlayer.isPlayingFullLesson
    : isYouTubeFullPlaying && isPlaying

  const handlePlayFullLesson = useCallback(() => {
    if (!activeLesson || activeLesson.sentences.length === 0) return

    if (isPlayingFullLesson) {
      if (activeIsAudio) {
        audioPlayer.stopAudio()
      } else {
        pauseSegment()
        setIsYouTubeFullPlaying(false)
      }
      return
    }

    if (activeIsAudio) {
      const segmentsPayload = activeLesson.sentences.map((seg) => ({
        text: seg.text,
        speakerIndex: getSegmentSpeakerIndex(activeLesson, seg),
      }))
      void audioPlayer.playFullLesson(segmentsPayload, {
        onSegmentChange: (idx) => {
          activeSegmentIndexRef.current = idx
          setActiveSegmentIndex(idx)
        },
      })
    } else if (isPlayerReady) {
      if (isLooping) {
        toggleLoop()
      }
      const firstSeg = activeLesson.sentences[0]
      const lastSeg = activeLesson.sentences[activeLesson.sentences.length - 1]
      activeSegmentIndexRef.current = 0
      setActiveSegmentIndex(0)
      setIsYouTubeFullPlaying(true)
      playSegment(firstSeg.startTime, lastSeg.endTime, 0)
    }
  }, [
    activeLesson,
    isPlayingFullLesson,
    activeIsAudio,
    audioPlayer,
    pauseSegment,
    getSegmentSpeakerIndex,
    isPlayerReady,
    isLooping,
    toggleLoop,
    playSegment,
  ])

  const handleTogglePhoneCallMode = useCallback(() => {
    const next = !audioPlayer.isPhoneCallMode
    audioPlayer.togglePhoneCallMode()
    const newPrefs = { ...preferences, isPhoneCallMode: next }
    setPreferences(newPrefs)
    storage.savePreferences(newPrefs)
  }, [audioPlayer, preferences])

  const handleChangePhoneCallLevel = useCallback(
    (level: PhoneCallLevel) => {
      audioPlayer.changePhoneCallLevel(level)
      const newPrefs = { ...preferences, phoneCallLevel: level }
      setPreferences(newPrefs)
      storage.savePreferences(newPrefs)
    },
    [audioPlayer, preferences]
  )

  const handleChangeAudioAccent = useCallback(
    (accent: VoiceAccent) => {
      audioPlayer.changeVoiceAccent(accent)
      const newPrefs = { ...preferences, ttsAccent: accent }
      setPreferences(newPrefs)
      storage.savePreferences(newPrefs)
      if (activeIsAudio && activeSegment) {
        void audioPlayer.playTextSegment({
          text: activeSegment.text,
          accent,
          speakerIndex: getSegmentSpeakerIndex(activeLesson, activeSegment),
        })
      }
    },
    [audioPlayer, preferences, activeIsAudio, activeSegment, activeLesson, getSegmentSpeakerIndex]
  )

  const handleToggleLoop = useCallback(() => {
    const next = !(activeIsAudio ? audioPlayer.isLooping : isLooping)
    if (activeIsAudio) {
      audioPlayer.toggleLoop()
    } else {
      toggleLoop()
    }
    const newPrefs = { ...preferences, isLooping: next }
    setPreferences(newPrefs)
    storage.savePreferences(newPrefs)
  }, [activeIsAudio, audioPlayer, isLooping, toggleLoop, preferences])

  const handleTogglePlayPause = useCallback(() => {
    if (activeIsAudio) {
      if (audioPlayer.isPlaying) {
        audioPlayer.stopAudio()
      } else if (activeSegment) {
        const prevSeg =
          hasAudioLeadIn && activeSegmentIndex > 0 && activeLesson
            ? activeLesson.sentences[activeSegmentIndex - 1]
            : undefined
        void audioPlayer.playTextSegment({
          text: activeSegment.text,
          leadInText: prevSeg?.text,
          speakerIndex: getSegmentSpeakerIndex(activeLesson, activeSegment),
          leadInSpeakerIndex: prevSeg
            ? getSegmentSpeakerIndex(activeLesson, prevSeg)
            : undefined,
        })
      }
    } else {
      togglePlayPause()
    }
  }, [
    activeIsAudio,
    audioPlayer,
    activeSegment,
    hasAudioLeadIn,
    activeSegmentIndex,
    activeLesson,
    getSegmentSpeakerIndex,
    togglePlayPause,
  ])

  // Pause video/audio whenever switching away from practice tab
  useEffect(() => {
    if (activeTab !== 'practice') {
      if (isPlaying) pauseSegment()
      if (audioPlayer.isPlaying) audioPlayer.stopAudio()
    }
  }, [activeTab, isPlaying, pauseSegment, audioPlayer.isPlaying, audioPlayer.stopAudio])

  // Pause video/audio when browser tab is hidden (user switches windows/tabs)
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.hidden) {
        if (isPlaying) pauseSegment()
        if (audioPlayer.isPlaying) audioPlayer.stopAudio()
      }
    }
    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange)
  }, [isPlaying, pauseSegment, audioPlayer.isPlaying, audioPlayer.stopAudio])

  // Automatically fetch official title if active YouTube video currently has a placeholder title
  useEffect(() => {
    if (
      activeLesson?.videoId &&
      !activeIsAudio &&
      (activeLesson.title.startsWith('YouTube: ') ||
        activeLesson.title === 'YouTube Video' ||
        activeLesson.title === 'Đang tải tiêu đề YouTube...' ||
        activeLesson.title === 'Loading YouTube title...')
    ) {
      fetchYouTubeVideoMetadata(activeLesson.videoId).then((meta) => {
        if (meta?.title) {
          updateVideoTitle(activeLesson.videoId, meta.title)
        }
      })
    }
  }, [activeLesson?.videoId, activeLesson?.title, activeIsAudio, updateVideoTitle])

  // Set active segment and auto-play YouTube segment or TTS Audio segment
  const handleSelectSegment = useCallback(
    (index: number) => {
      if (activeLesson && index >= 0 && index < activeLesson.sentences.length) {
        const progMap = allLessonsProgressRef.current[activeLesson.id]?.sentenceProgress
        const maxUnlocked = getMaxUnlockedIndex(activeLesson.sentences, progMap)
        if (index > maxUnlocked) {
          return
        }
        activeSegmentIndexRef.current = index
        setActiveSegmentIndex(index)
        const seg = activeLesson.sentences[index]
        if (!seg) return

        if (isAudioLesson(activeLesson)) {
          const prevSeg = hasAudioLeadIn && index > 0 ? activeLesson.sentences[index - 1] : undefined
          void audioPlayer.playTextSegment({
            text: seg.text,
            leadInText: prevSeg?.text,
            speakerIndex: getSegmentSpeakerIndex(activeLesson, seg),
            leadInSpeakerIndex: prevSeg
              ? getSegmentSpeakerIndex(activeLesson, prevSeg)
              : undefined,
          })
        } else if (isPlayerReady) {
          const leadIn = hasAudioLeadIn && index > 0 ? 1.0 : 0
          playSegment(seg.startTime, seg.endTime, leadIn)
        }
      }
    },
    [activeLesson, isPlayerReady, playSegment, hasAudioLeadIn, audioPlayer, getSegmentSpeakerIndex]
  )

  // Replay current segment with optional 1s lead-in
  const handleReplayCurrent = useCallback(() => {
    if (!activeSegment) return
    if (activeIsAudio) {
      const prevSeg =
        hasAudioLeadIn && activeSegmentIndex > 0 && activeLesson
          ? activeLesson.sentences[activeSegmentIndex - 1]
          : undefined
      void audioPlayer.playTextSegment({
        text: activeSegment.text,
        leadInText: prevSeg?.text,
        speakerIndex: getSegmentSpeakerIndex(activeLesson, activeSegment),
        leadInSpeakerIndex: prevSeg
          ? getSegmentSpeakerIndex(activeLesson, prevSeg)
          : undefined,
      })
    } else if (isPlayerReady) {
      const leadIn = hasAudioLeadIn && activeSegmentIndex > 0 ? 1.0 : 0
      playSegment(activeSegment.startTime, activeSegment.endTime, leadIn)
    }
  }, [
    activeSegment,
    activeIsAudio,
    isPlayerReady,
    playSegment,
    hasAudioLeadIn,
    activeSegmentIndex,
    activeLesson,
    audioPlayer,
    getSegmentSpeakerIndex,
  ])

  // Play previous segment explicitly for context comparison
  const handlePlayPreviousSegment = useCallback(() => {
    if (activeLesson && activeSegmentIndex > 0) {
      const prevSeg = activeLesson.sentences[activeSegmentIndex - 1]
      if (!prevSeg) return
      if (isAudioLesson(activeLesson)) {
        void audioPlayer.playTextSegment({
          text: prevSeg.text,
          speakerIndex: getSegmentSpeakerIndex(activeLesson, prevSeg),
        })
      } else if (isPlayerReady) {
        playSegment(prevSeg.startTime, prevSeg.endTime, 0)
      }
    }
  }, [
    activeLesson,
    activeSegmentIndex,
    isPlayerReady,
    playSegment,
    audioPlayer,
    getSegmentSpeakerIndex,
  ])

  // Select another lesson and automatically resume to the next uncompleted sentence
  const handleSelectLesson = (lessonId: string) => {
    hasUserManuallySelectedLessonRef.current = true
    audioPlayer.stopAudio()
    setActiveLessonId(lessonId)
    storage.saveActiveLessonId(lessonId)
    const targetLesson = videosList.find((v) => v.id === lessonId)
    const prog = allLessonsProgress[lessonId] || storage.loadLessonProgress(lessonId)
    const nextIdx = getResumeSegmentIndex(targetLesson, prog)
    setActiveSegmentIndex(nextIdx)
    setActiveTab('practice')
  }

  // Save a user-created Text-to-Audio lesson to local storage & Cloudflare D1
  const handleCreateAudioLesson = (lesson: Lesson) => {
    hasUserManuallySelectedLessonRef.current = true
    const updated = storage.addVideo(lesson)
    setVideosList(updated)
    setActiveLessonId(lesson.id)
    storage.saveActiveLessonId(lesson.id)
    setActiveSegmentIndex(0)
    activeSegmentIndexRef.current = 0
    setActiveTab('practice')
  }

  // Re-seed any missing preset B1-B2 audio lessons into library & D1
  const handleSeedDefaultAudioLessons = () => {
    const updated = storage.seedPresetAudioLessons(true)
    setVideosList(updated)
  }

  // Auto-fetch transcript state
  const [isAutoFetchingTranscript, setIsAutoFetchingTranscript] = useState(false)
  const [showQuickTranscriptModal, setShowQuickTranscriptModal] = useState(false)
  const [transcriptBannerMessage, setTranscriptBannerMessage] = useState<{
    type: 'loading' | 'success' | 'info' | 'error'
    message: string
    action?: {
      label: string
      onClick: () => void
    }
  } | null>(null)

  const handleAutoFetchTranscript = useCallback(
    async (targetLessonId?: string) => {
      const target = targetLessonId
        ? videosList.find((v) => v.id === targetLessonId)
        : activeLesson

      if (!target?.videoId) return

      setIsAutoFetchingTranscript(true)
      setTranscriptBannerMessage({
        type: 'loading',
        message: `Fetching YouTube subtitles for video (${target.videoId})...`,
      })

      try {
        const res = await apiClient.fetchYouTubeTranscript(target.videoId, 'en')
        if (res.success && res.sentences && res.sentences.length > 0) {
          const finalTitle =
            target.title.startsWith('YouTube: ') && res.title ? res.title : target.title
          const updated = videosList.map((v) => {
            if (v.id === target.id) {
              return {
                ...v,
                sentences: res.sentences!,
                title: finalTitle,
                transcriptSource: res.isAutoGenerated
                  ? 'YouTube (Auto-generated)'
                  : 'YouTube (Official)',
                isVerified: true,
              }
            }
            return v
          })

          setVideosList(updated)
          storage.saveVideos(updated)

          // Persist full lesson and segments to Cloudflare D1 database in background
          apiClient
            .createLesson({
              id: target.id,
              videoId: target.videoId,
              title: finalTitle,
              description: target.description,
              language: target.language,
              level: target.level,
              sentences: res.sentences,
            })
            .catch(() => { })

          setTranscriptBannerMessage({
            type: 'success',
            message: `🎉 Successfully loaded ${res.sentences.length} subtitle lines from YouTube! Ready for dictation practice.`,
          })

          setTimeout(() => {
            setTranscriptBannerMessage((cur) => (cur?.type === 'success' ? null : cur))
          }, 6000)
        } else {
          const isRateLimit =
            Boolean(res.error && (res.error.includes('429') || res.error.toLowerCase().includes('giới hạn') || res.error.toLowerCase().includes('rate limit')))
          setTranscriptBannerMessage({
            type: isRateLimit ? 'error' : 'info',
            message:
              res.error ||
              'This video does not have automatic subtitles on YouTube. Click "Paste transcript" to get started.',
            action: {
              label: '📋 Paste transcript now',
              onClick: () => setShowQuickTranscriptModal(true),
            },
          })
        }
      } catch (err) {
        const errorMsg =
          err instanceof Error ? err.message : 'Network error while loading subtitles from YouTube.'
        setTranscriptBannerMessage({
          type: 'error',
          message: errorMsg,
          action: {
            label: '📋 Paste transcript now',
            onClick: () => setShowQuickTranscriptModal(true),
          },
        })
      } finally {
        setIsAutoFetchingTranscript(false)
      }
    },
    [videosList, activeLesson]
  )

  const handleImportTranscript = useCallback(
    (segments: SentenceSegment[], sourceName?: string) => {
      if (!activeLesson) return

      const updated = videosList.map((v) => {
        if (v.id === activeLesson.id) {
          return {
            ...v,
            sentences: segments,
            transcriptSource: sourceName || 'User Custom',
            isVerified: true,
          }
        }
        return v
      })

      setVideosList(updated)
      storage.saveVideos(updated)
      setActiveSegmentIndex(0)

      // Persist full lesson and segments to Cloudflare D1
      apiClient
        .createLesson({
          id: activeLesson.id,
          videoId: activeLesson.videoId,
          title: activeLesson.title,
          description: activeLesson.description,
          language: activeLesson.language,
          level: activeLesson.level,
          sentences: segments,
        })
        .catch(() => { })

      setTranscriptBannerMessage({
        type: 'success',
        message: `🎉 Saved ${segments.length} subtitle lines to lesson!`,
      })

      setTimeout(() => {
        setTranscriptBannerMessage((cur) => (cur?.type === 'success' ? null : cur))
      }, 5000)
    },
    [activeLesson, videosList]
  )

  // Handle importing any YouTube video
  const handleImportVideo = (videoId: string, customTitle?: string) => {
    const videoItemId = `video-${videoId}`
    const existing = videosList.find(
      (v) => v.id === videoItemId || v.videoId === videoId
    )

    if (existing) {
      setActiveLessonId(existing.id)
      storage.saveActiveLessonId(existing.id)
      if (existing.sentences.length === 0) {
        setTimeout(() => {
          handleAutoFetchTranscript(existing.id)
        }, 100)
      }
      if (!customTitle && (existing.title.startsWith('YouTube: ') || existing.title === 'YouTube Video')) {
        fetchYouTubeVideoMetadata(videoId).then((meta) => {
          if (meta?.title) {
            updateVideoTitle(videoId, meta.title)
          }
        })
      }
    } else {
      const newVideo: Lesson = {
        id: videoItemId,
        title: customTitle || 'Loading YouTube title...',
        videoId,
        language: 'English',
        transcriptSource: 'YouTube Video',
        isVerified: true,
        level: 'Intermediate',
        description:
          'English listening practice video from YouTube.',
        sentences: [],
      }

      const updated = [newVideo, ...videosList]
      setVideosList(updated)
      storage.saveVideos(updated)
      setActiveLessonId(videoItemId)
      storage.saveActiveLessonId(videoItemId)

      // Persist new lesson directly to Cloudflare D1
      apiClient
        .createLesson({
          id: newVideo.id,
          videoId: newVideo.videoId,
          title: newVideo.title,
          description: newVideo.description,
          language: newVideo.language,
          level: newVideo.level,
          sentences: [],
        })
        .catch(() => { })

      // Fetch real YouTube title immediately via oEmbed / noembed
      if (!customTitle) {
        fetchYouTubeVideoMetadata(videoId).then((meta) => {
          if (meta?.title) {
            updateVideoTitle(videoId, meta.title)
          } else {
            updateVideoTitle(videoId, `YouTube: ${videoId}`)
          }
        })
      }

      // Automatically trigger transcript auto-fetch for the newly inserted video!
      setTimeout(() => {
        handleAutoFetchTranscript(videoItemId)
      }, 100)
    }

    setActiveSegmentIndex(0)
    setActiveTab('practice')
  }

  // Quick URL submit from Practice view
  const handleQuickImport = (e: React.FormEvent) => {
    e.preventDefault()
    setQuickImportError(null)

    const parsed = parseYouTubeUrl(quickUrlInput)
    if (!parsed.isValid || !parsed.videoId) {
      setQuickImportError(parsed.error || 'Please enter a valid YouTube URL.')
      return
    }

    handleImportVideo(parsed.videoId)
    setQuickUrlInput('')
  }

  const handleQuickPaste = async () => {
    try {
      const text = await navigator.clipboard.readText()
      if (text) {
        setQuickUrlInput(text)
        setQuickImportError(null)
      }
    } catch {
      // ignore
    }
  }

  // Add new sentence segment to active video
  const handleAddSegment = (segmentData: {
    startTime: number
    endTime: number
    text: string
    translation?: string
  }) => {
    if (!activeLesson) return

    const newSegment: SentenceSegment = {
      id: `seg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      startTime: segmentData.startTime,
      endTime: segmentData.endTime,
      text: segmentData.text,
      translation: segmentData.translation,
    }

    const updatedSentences = [...activeLesson.sentences, newSegment].sort(
      (a, b) => a.startTime - b.startTime
    )

    const updatedVideos = videosList.map((v) =>
      v.id === activeLesson.id ? { ...v, sentences: updatedSentences } : v
    )

    setVideosList(updatedVideos)
    storage.saveVideos(updatedVideos)

    const newIdx = updatedSentences.findIndex((s) => s.id === newSegment.id)
    if (newIdx >= 0) {
      setActiveSegmentIndex(newIdx)
    }
  }

  // Delete sentence segment from active video
  const handleDeleteSegment = (segmentId: string) => {
    if (!activeLesson) return

    const updatedSentences = activeLesson.sentences.filter(
      (s) => s.id !== segmentId
    )

    const updatedVideos = videosList.map((v) =>
      v.id === activeLesson.id ? { ...v, sentences: updatedSentences } : v
    )

    setVideosList(updatedVideos)
    storage.saveVideos(updatedVideos)
    setActiveSegmentIndex(0)
  }

  // Delete YouTube video from library
  const handleDeleteVideo = (videoIdOrId: string) => {
    const updated = storage.deleteVideo(videoIdOrId)
    setVideosList(updated)
    apiClient.deleteLesson(videoIdOrId).catch(() => { })

    if (activeLessonId === videoIdOrId || activeLesson?.videoId === videoIdOrId) {
      const nextId = selectHomeLessonId(updated, allLessonsProgress, null)
      setActiveLessonId(nextId)
      storage.saveActiveLessonId(nextId)
      const nextLesson = nextId ? updated.find((l) => l.id === nextId) : undefined
      const nextIdx = nextLesson ? getResumeSegmentIndex(nextLesson, allLessonsProgress[nextId]) : 0
      activeSegmentIndexRef.current = nextIdx
      setActiveSegmentIndex(nextIdx)
    }
  }

  // Save sentence progress to local storage & Cloudflare D1
  const handleSaveSentenceProgress = (progress: UserSentenceProgress) => {
    if (!activeLesson) return

    storage.saveActiveLessonId(activeLesson.id)
    storage.saveSentenceProgress(activeLesson.id, progress, progress.sentenceId)

    // Complete 1 listening segment in day = preserve & increment Daily Streak!
    if (progress.completed) {
      const streakResult = storage.recordDailyStreak()
      setStreakData(streakResult.streak)
      if (streakResult.justCompleted) {
        setStreakCelebration({
          show: true,
          streak: streakResult.streak.currentStreak,
          freezeUsed: streakResult.freezeUsed,
        })
      }
    }

    setAllLessonsProgress((prev) => {
      const current = prev[activeLesson.id] || {
        lessonId: activeLesson.id,
        sentenceProgress: {},
        lastSentenceId: progress.sentenceId,
        updatedAt: new Date().toISOString(),
      }
      const updated = {
        ...prev,
        [activeLesson.id]: {
          ...current,
          sentenceProgress: {
            ...current.sentenceProgress,
            [progress.sentenceId]: progress,
          },
          lastSentenceId: progress.sentenceId,
          updatedAt: new Date().toISOString(),
        },
      }
      allLessonsProgressRef.current = updated
      return updated
    })
  }

  // Vocabulary bookmarking with contextual POS, English-English definition, Vietnamese meaning, and sentence translation
  const handleBookmarkVocabulary = (
    word: string,
    contextSentence: string,
    timestamp: number,
    meaning?: string,
    contextSentenceTranslation?: string,
    englishDefinition?: string
  ) => {
    if (!activeLesson) return

    const resolvedMeaning = meaning?.trim() || lookupContextualWord(word) || undefined
    const now = new Date()

    const newItem: VocabularyItem = {
      id: `vocab-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      word,
      meaning: resolvedMeaning,
      englishDefinition: englishDefinition?.trim() || undefined,
      contextSentence,
      contextSentenceTranslation,
      timestamp,
      videoId: activeLesson.videoId,
      lessonTitle: activeLesson.title,
      savedAt: now.toISOString(),
      ...createInitialFSRSFields(now),
    }
    const updated = storage.addVocabulary(newItem)
    setVocabularyList(updated)
  }

  // Update a segment's Vietnamese translation in lesson
  const handleUpdateSegmentTranslation = useCallback(
    (segmentId: string, translation: string) => {
      if (!activeLesson || !translation) return
      const updatedSentences = activeLesson.sentences.map((s) =>
        s.id === segmentId ? { ...s, translation } : s
      )
      const updatedVideos = videosList.map((v) =>
        v.id === activeLesson.id ? { ...v, sentences: updatedSentences } : v
      )
      setVideosList(updatedVideos)
      storage.saveVideos(updatedVideos)
    },
    [activeLesson, videosList]
  )

  const handleUpdateVocabulary = (updatedItem: VocabularyItem, reviewLog?: VocabularyReviewLog) => {
    const updated = storage.updateVocabulary(updatedItem, reviewLog)
    setVocabularyList(updated)
  }

  const handleAddVocabulary = (item: VocabularyItem) => {
    const initialized: VocabularyItem =
      item.due && item.state !== undefined ? item : { ...createInitialFSRSFields(), ...item }
    const updated = storage.addVocabulary(initialized)
    setVocabularyList(updated)
  }

  const handleRemoveVocabulary = (id: string) => {
    const toDelete = vocabularyList.find((v) => v.id === id)
    const updated = storage.removeVocabulary(id)
    setVocabularyList(updated)
    apiClient.deleteVocabulary(id).catch(() => { })
    if (toDelete?.word) {
      apiClient.deleteVocabulary(toDelete.word).catch(() => { })
    }
  }

  const findBestMatchingSegmentIndex = (
    sentences: SentenceSegment[],
    timestamp: number,
    contextSentence?: string
  ): number => {
    if (!sentences || sentences.length === 0) return 0

    // 1. Prioritize matching context sentence text (breaking ties by closest timestamp)
    const cleanContext = contextSentence?.trim().toLowerCase()
    if (cleanContext) {
      const textMatches: number[] = []
      sentences.forEach((s, idx) => {
        const cleanSeg = s.text.trim().toLowerCase()
        if (cleanSeg === cleanContext || cleanSeg.includes(cleanContext) || cleanContext.includes(cleanSeg)) {
          textMatches.push(idx)
        }
      })
      if (textMatches.length > 0) {
        let bestIdx = textMatches[0]
        let minDiff = Math.abs(sentences[bestIdx].startTime - timestamp)
        for (let i = 1; i < textMatches.length; i++) {
          const idx = textMatches[i]
          const diff = Math.abs(sentences[idx].startTime - timestamp)
          if (diff < minDiff) {
            minDiff = diff
            bestIdx = idx
          }
        }
        return bestIdx
      }
    }

    // 2. Match exact startTime before interval bounds so boundary timestamps hit the new sentence
    const startMatchIdx = sentences.findIndex((s) => Math.abs(s.startTime - timestamp) < 0.5)
    if (startMatchIdx !== -1) return startMatchIdx

    // 3. Strict half-open interval [startTime, endTime)
    const rangeIdx = sentences.findIndex((s) => timestamp >= s.startTime && timestamp < s.endTime)
    if (rangeIdx !== -1) return rangeIdx

    // 4. Fallback to closest startTime
    let closestIdx = 0
    let minDiff = Infinity
    sentences.forEach((s, idx) => {
      const diff = Math.abs(s.startTime - timestamp)
      if (diff < minDiff) {
        minDiff = diff
        closestIdx = idx
      }
    })
    return closestIdx
  }

  const handleJumpToVocabTimestamp = (
    videoId: string,
    timestamp: number,
    contextSentence?: string
  ) => {
    const matchingVideo = videosList.find((l) => l.videoId === videoId || l.id === videoId)
    if (matchingVideo) {
      const isSameVideoAndVisible =
        activeTab === 'practice' && activeLesson?.videoId === matchingVideo.videoId && isPlayerReady

      storage.saveActiveLessonId(matchingVideo.id)
      setActiveLessonId(matchingVideo.id)

      const targetIndex = findBestMatchingSegmentIndex(
        matchingVideo.sentences,
        timestamp,
        contextSentence
      )

      // Ensure sentences up to targetIndex are unlocked so learner can practice/listen
      const currentProg = allLessonsProgressRef.current[matchingVideo.id]?.sentenceProgress || {}
      let needsProgressUpdate = false
      for (let i = 0; i <= targetIndex; i++) {
        const s = matchingVideo.sentences[i]
        if (!currentProg[s.id]?.completed && !currentProg[s.id]?.isRevealed) {
          needsProgressUpdate = true
          const unlockedProg: UserSentenceProgress = {
            sentenceId: s.id,
            userInput: '',
            score: 100,
            isRevealed: true,
            attempts: 1,
            completed: true,
            lastAttemptAt: new Date().toISOString(),
          }
          storage.saveSentenceProgress(matchingVideo.id, unlockedProg, s.id)
        }
      }

      if (needsProgressUpdate) {
        const updatedLessonProg = storage.loadLessonProgress(matchingVideo.id)
        if (updatedLessonProg) {
          setAllLessonsProgress((prev) => ({
            ...prev,
            [matchingVideo.id]: updatedLessonProg,
          }))
          allLessonsProgressRef.current = {
            ...allLessonsProgressRef.current,
            [matchingVideo.id]: updatedLessonProg,
          }
        }
      }

      activeSegmentIndexRef.current = targetIndex
      setActiveSegmentIndex(targetIndex)
      setActiveTab('practice')

      const targetSeg = matchingVideo.sentences[targetIndex]
      const startTime = targetSeg ? targetSeg.startTime : timestamp
      const endTime = targetSeg ? targetSeg.endTime : timestamp + 5

      if (isAudioLesson(matchingVideo)) {
        if (targetSeg) {
          void audioPlayer.playTextSegment({
            text: targetSeg.text,
            speakerIndex: getSegmentSpeakerIndex(matchingVideo, targetSeg),
          })
        }
      } else if (isSameVideoAndVisible) {
        playSegment(startTime, endTime, 0)
      } else {
        // Player will mount / reload for practice tab or new video; queue for onReady playback
        queueSegmentPlay(startTime, endTime, 0)
      }
    } else {
      queueSegmentPlay(timestamp, timestamp + 5, 0)
      handleImportVideo(videoId)
      setActiveTab('practice')
    }
  }

  // Reset progress
  const handleResetAllProgress = () => {
    storage.clearAllProgress()
    setAllLessonsProgress({})
    setVocabularyList([])
    if (!activeLessonId && videosList.length > 0) {
      setActiveLessonId(videosList[0].id)
      storage.saveActiveLessonId(videosList[0].id)
    }
    setActiveSegmentIndex(0)
  }

  // Change speed handler
  const handleSpeedChange = (speed: number) => {
    changeSpeed(speed)
    audioPlayer.changeSpeed(speed)
    const newPrefs = { ...preferences, playbackSpeed: speed }
    setPreferences(newPrefs)
    storage.savePreferences(newPrefs)
  }

  // Global key bindings:
  // - Space (when not typing in textarea/input): toggle play/pause
  // - Ctrl + Space or Alt + R: replay current segment
  // - Alt + L: toggle segment loop
  // - Alt + ArrowLeft / ArrowRight: prev / next segment
  // - ?: toggle keyboard shortcuts dialog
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

      // Space to toggle play/pause when not typing
      if (e.code === 'Space' && !isTyping) {
        e.preventDefault()
        handleTogglePlayPause()
        return
      }

      // Replay current segment
      if (
        (e.ctrlKey && e.code === 'Space') ||
        (e.altKey && e.key.toLowerCase() === 'r')
      ) {
        e.preventDefault()
        if (e.repeat) return
        handleReplayCurrent()
        return
      }

      // Alt + L: toggle loop mode
      if (e.altKey && e.key.toLowerCase() === 'l') {
        e.preventDefault()
        if (e.repeat) return
        handleToggleLoop()
        return
      }

      // Alt + Z: toggle Focus / Zen Mode
      if (e.altKey && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.repeat) return
        toggleFocusMode()
        return
      }

      // Alt + B: toggle Blind Listening Mode
      if (e.altKey && e.key.toLowerCase() === 'b') {
        e.preventDefault()
        if (e.repeat) return
        toggleBlindListening()
        return
      }

      // Alt + C: toggle YouTube subtitles / closed captions
      if (e.altKey && e.key.toLowerCase() === 'c') {
        e.preventDefault()
        if (e.repeat) return
        toggleSubtitles()
        return
      }

      // Alt + P: toggle 1-second audio lead-in context
      if (e.altKey && e.key.toLowerCase() === 'p') {
        e.preventDefault()
        if (e.repeat) return
        toggleAudioLeadIn()
        return
      }

      // Alt + J: Jump to current active uncompleted sentence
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

      // Esc to exit Focus Mode if active
      if (e.key === 'Escape' && isFocusMode) {
        e.preventDefault()
        setIsFocusMode(false)
        return
      }

      // Navigate sentences (Alt + Left / Alt + Right)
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
    handleSelectSegment,
    handleReplayCurrent,
    handleTogglePlayPause,
    handleToggleLoop,
    toggleFocusMode,
    toggleBlindListening,
    toggleSubtitles,
    toggleAudioLeadIn,
    isFocusMode,
  ])


  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#090d16] flex flex-col text-slate-800 dark:text-slate-100 transition-colors">
      {/* Top Navigation: Ultra-clean Zen Bar in Focus Mode, Full Navbar otherwise */}
      {isFocusMode ? (
        <header className="sticky top-0 z-40 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 px-4 sm:px-8 py-2.5 flex items-center justify-between text-xs transition-colors shadow-2xs">
          <div className="flex items-center gap-2.5">
            <span className="w-2.5 h-2.5 rounded-full bg-indigo-600 dark:bg-indigo-400 animate-pulse" />
            <div className="flex items-center gap-1.5 font-bold text-slate-900 dark:text-white">
              <Headphones className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
              <span>Zen Mode</span>
            </div>
            {activeLesson?.title && (
              <span className="text-slate-500 dark:text-slate-400 hidden sm:inline truncate max-w-sm">
                • {activeLesson.title}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={toggleBlindListening}
              title={isBlindListening ? 'Turn off video curtain (Alt + B)' : 'Turn on video curtain (Alt + B)'}
              className={`px-2.5 py-1 text-xs font-semibold rounded-lg border transition cursor-pointer flex items-center gap-1 ${isBlindListening
                  ? 'bg-violet-600 text-white border-violet-600 shadow-2xs'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:text-indigo-600 dark:hover:text-indigo-400'
                }`}
            >
              <EyeOff className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Blind Mode{isBlindListening ? ' (On)' : ''}</span>
            </button>
            <button
              type="button"
              onClick={toggleDarkMode}
              title={isDarkMode ? 'Switch to Light mode' : 'Switch to Dark mode'}
              className="p-1.5 text-slate-600 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-indigo-400 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg transition cursor-pointer"
            >
              {isDarkMode ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5 text-slate-600" />}
            </button>
            <button
              type="button"
              onClick={() => setIsFocusMode(false)}
              title="Exit Zen Mode (Alt + Z or Esc)"
              className="px-3 py-1 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold transition cursor-pointer flex items-center gap-1.5 shadow-2xs"
            >
              <Minimize2 className="w-3.5 h-3.5" />
              <span>Exit Zen</span>
            </button>
          </div>
        </header>
      ) : (
        <Navbar
          activeTab={activeTab}
          onSelectTab={setActiveTab}
          onOpenKeyboardShortcuts={() => setShowKeyboardShortcuts(true)}
          onOpenCloudSync={() => setShowCloudSyncModal(true)}
          vocabularyCount={dueVocabularyCount}
          isDarkMode={isDarkMode}
          onToggleDarkMode={toggleDarkMode}
          isFocusMode={isFocusMode}
          onToggleFocusMode={toggleFocusMode}
          streak={streakData}
          onOpenStreakModal={() => setShowDailyStreakModal(true)}
          onOpenAutoStartModal={() => setShowAutoStartModal(true)}
        />
      )}

      {/* Main Content Area */}
      <main className={`flex-1 w-full mx-auto px-4 sm:px-6 lg:px-8 transition-all ${
        isFocusMode ? 'max-w-4xl py-4 sm:py-6' : 'max-w-7xl py-5 sm:py-8'
      }`}>
        {/* VIEW 1: PRACTICE STUDIO (Kept mounted via CSS to avoid destroying YouTube iframe on tab switch) */}
        <div className={activeTab === 'practice' ? 'max-w-7xl mx-auto w-full px-2 sm:px-4 lg:px-6 space-y-4 sm:space-y-5' : 'hidden'}>
          {/* Active Video or Empty State */}
          {activeLesson ? (
            <>
              {/* Sleek Minimalist Lesson Header Bar (without technical YouTube ID) */}
              {!isFocusMode && (
                <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-3.5 sm:p-4 shadow-xs transition-colors space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 shrink-0" title="Đang học bài này" />
                      <h1 className="text-sm sm:text-base lg:text-lg font-bold text-slate-900 dark:text-white truncate" title={activeLesson.title}>
                        {activeLesson.title}
                      </h1>
                      <span className="sr-only">YouTube ID: {activeLesson.videoId}</span>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setShowQuickUrlBar((prev) => !prev)}
                        title="Dán link YouTube mới"
                        className="px-2.5 py-1.5 text-xs font-semibold text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-950/50 hover:bg-indigo-100 dark:hover:bg-indigo-900/50 rounded-xl transition cursor-pointer flex items-center gap-1 border border-indigo-200/60 dark:border-indigo-800/60"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>{showQuickUrlBar ? 'Đóng' : '+ Dán link'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setActiveTab('lessons')}
                        className="px-2.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200/80 dark:hover:bg-slate-700 rounded-xl transition cursor-pointer flex items-center gap-1 shadow-2xs border border-slate-200/80 dark:border-slate-700"
                      >
                        <Sliders className="w-3.5 h-3.5" />
                        <span>Đổi bài ({videosList.length})</span>
                      </button>

                      <a
                        href={`https://www.youtube.com/watch?v=${activeLesson.videoId}`}
                        target="_blank"
                        rel="noreferrer"
                        title="Watch on YouTube"
                        className="p-1.5 text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    </div>
                  </div>

                  {/* Expandable Quick YouTube Import Form */}
                  {showQuickUrlBar && (
                    <form
                      onSubmit={handleQuickImport}
                      className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row items-stretch gap-2 animate-fade-in"
                    >
                      <div className="relative flex-1">
                        <input
                          type="text"
                          value={quickUrlInput}
                          onChange={(e) => {
                            setQuickUrlInput(e.target.value)
                            if (quickImportError) setQuickImportError(null)
                          }}
                          placeholder="Paste any YouTube link (https://www.youtube.com/watch?v=..., youtu.be, shorts)..."
                          className="w-full pl-3 pr-16 py-2 text-xs sm:text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:bg-white dark:focus:bg-slate-900 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 outline-none text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 font-mono transition"
                        />
                        <button
                          type="button"
                          onClick={handleQuickPaste}
                          className="absolute right-2 top-1/2 -translate-y-1/2 px-2 py-0.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-indigo-400 bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 rounded-lg shadow-2xs transition"
                        >
                          Paste
                        </button>
                      </div>
                      <button
                        type="submit"
                        className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-xl shadow-xs transition flex items-center justify-center gap-1.5 shrink-0 cursor-pointer active:scale-98"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>Load Video</span>
                      </button>
                    </form>
                  )}

                  {quickImportError && (
                    <p className="text-xs text-rose-600 dark:text-rose-400">{quickImportError}</p>
                  )}
                </div>
              )}

              {/* Transcript Auto-fetch / Import Status Banner */}
              {transcriptBannerMessage && (
                <div
                  className={`p-3.5 sm:p-4 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs sm:text-sm animate-fade-in ${transcriptBannerMessage.type === 'loading'
                      ? 'bg-indigo-50 dark:bg-indigo-950/60 border-indigo-200 dark:border-indigo-800 text-indigo-900 dark:text-indigo-200'
                      : transcriptBannerMessage.type === 'success'
                        ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200 font-medium'
                        : transcriptBannerMessage.type === 'error'
                          ? 'bg-rose-50 dark:bg-rose-950/60 border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-200'
                          : 'bg-amber-50 dark:bg-amber-950/60 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200'
                    }`}
                >
                  <div className="flex items-start sm:items-center gap-2.5 flex-1">
                    {transcriptBannerMessage.type === 'loading' ? (
                      <Loader2 className="w-4 h-4 animate-spin text-indigo-600 dark:text-indigo-400 shrink-0 mt-0.5 sm:mt-0" />
                    ) : transcriptBannerMessage.type === 'success' ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5 sm:mt-0" />
                    ) : (
                      <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5 sm:mt-0" />
                    )}
                    <span className="leading-relaxed">{transcriptBannerMessage.message}</span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 self-end sm:self-auto">
                    {transcriptBannerMessage.action && (
                      <button
                        type="button"
                        onClick={transcriptBannerMessage.action.onClick}
                        className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-xs rounded-xl shadow-xs transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                      >
                        {transcriptBannerMessage.action.label}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setTranscriptBannerMessage(null)}
                      className="p-1 hover:opacity-70 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded cursor-pointer"
                      aria-label="Dismiss message"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )}

              {/* Responsive 2-Column Split Desktop Layout (12 cols) / 1-Column Mobile Layout */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-6 items-start">
                {/* Left Column (5/12 on Desktop): Audio/YouTube Player + Sentence List */}
                <div className="lg:col-span-5 space-y-4 lg:sticky lg:top-4">
                  {/* 1. Audio TTS Player OR YouTube Video Player */}
                  {activeIsAudio ? (
                    <AudioPlayerView
                      lessonTitle={activeLesson.title}
                      level={activeLesson.level}
                      isPlaying={audioPlayer.isPlaying}
                      isLoadingAudio={audioPlayer.isLoadingAudio}
                      isLooping={audioPlayer.isLooping}
                      isPhoneCallMode={audioPlayer.isPhoneCallMode}
                      phoneCallLevel={audioPlayer.phoneCallLevel}
                      usingFallbackSpeech={audioPlayer.usingFallbackSpeech}
                      fallbackAccentMissing={audioPlayer.fallbackAccentMissing}
                      activeSpeaker={
                        activeSegment
                          ? activeLessonSpeakers.bySegmentId[activeSegment.id]?.speaker ?? null
                          : null
                      }
                      activeSpeakerIndex={
                        activeSegment
                          ? activeLessonSpeakers.bySegmentId[activeSegment.id]?.speakerIndex ?? 0
                          : 0
                      }
                      speakerCount={activeLessonSpeakers.speakers.length}
                      audioError={audioPlayer.audioError}
                      currentSpeed={audioPlayer.playbackRate}
                      voiceAccent={audioPlayer.voiceAccent}
                      activeSegment={activeSegment || null}
                      totalDurationSeconds={
                        activeLesson.sentences.length > 0
                          ? activeLesson.sentences[activeLesson.sentences.length - 1].endTime
                          : 0
                      }
                      onPlaySegment={handleReplayCurrent}
                      onTogglePlayPause={handleTogglePlayPause}
                      onToggleLoop={handleToggleLoop}
                      onTogglePhoneCallMode={handleTogglePhoneCallMode}
                      onChangePhoneCallLevel={handleChangePhoneCallLevel}
                      onChangeSpeed={handleSpeedChange}
                      onChangeAccent={handleChangeAudioAccent}
                    />
                  ) : (
                    <YouTubePlayerView
                      containerId="listenflow-youtube-player-frame"
                      videoId={activeLesson.videoId}
                      isReady={isPlayerReady}
                      isPlaying={isPlaying}
                      isLooping={isLooping}
                      isBlindListening={isBlindListening}
                      showSubtitles={showSubtitles}
                      hasLeadIn={hasAudioLeadIn}
                      playerError={playerError}
                      currentSpeed={playbackRate}
                      activeSegment={activeSegment || null}
                      onPlaySegment={() => {
                        if (activeSegment) {
                          playSegment(activeSegment.startTime, activeSegment.endTime)
                        } else {
                          togglePlayPause()
                        }
                      }}
                      onTogglePlayPause={togglePlayPause}
                      onToggleLoop={handleToggleLoop}
                      onToggleBlindListening={toggleBlindListening}
                      onToggleSubtitles={toggleSubtitles}
                      onToggleLeadIn={toggleAudioLeadIn}
                      onReloadPlayer={reloadPlayer}
                      onSwitchVideo={() => setActiveTab('lessons')}
                      onChangeSpeed={handleSpeedChange}
                      onPreviousSegment={
                        activeLesson.sentences.length > 0 && activeSegmentIndex > 0
                          ? () => handleSelectSegment(activeSegmentIndex - 1)
                          : undefined
                      }
                      onNextSegment={
                        activeLesson.sentences.length > 0 &&
                        activeSegmentIndex < maxUnlockedIndex &&
                        activeSegmentIndex < activeLesson.sentences.length - 1
                          ? () => handleSelectSegment(activeSegmentIndex + 1)
                          : undefined
                      }
                      hasPreviousSegment={activeSegmentIndex > 0}
                      hasNextSegment={
                        activeLesson.sentences.length > 0 &&
                        activeSegmentIndex < maxUnlockedIndex &&
                        activeSegmentIndex < activeLesson.sentences.length - 1
                      }
                      showStepper={false}
                    />
                  )}

                  {/* Desktop Sentence List (5/12 side panel) */}
                  <div className="hidden lg:block">
                    <SentenceList
                      sentences={activeLesson.sentences}
                      activeSegmentIndex={activeSegmentIndex}
                      isPlaying={effectiveIsPlaying}
                      onSelectSegment={handleSelectSegment}
                      savedProgressMap={activeLessonProgress}
                      maxUnlockedIndex={maxUnlockedIndex}
                    />
                  </div>
                </div>

                {/* Right Column (7/12 on Desktop): Dictation Studio Hero + Mobile Sentence List */}
                <div className="lg:col-span-7 space-y-4">
                  {/* 2. Dictation Studio (Center Stage) */}
                  <DictationStudio
                    lesson={activeLesson}
                    activeSegmentIndex={activeSegmentIndex}
                    isPlayerReady={effectiveIsPlayerReady}
                    isPlaying={effectiveIsPlaying}
                    isLooping={effectiveIsLooping}
                    isPhoneCallMode={activeIsAudio ? audioPlayer.isPhoneCallMode : undefined}
                    phoneCallLevel={activeIsAudio ? audioPlayer.phoneCallLevel : undefined}
                    voiceAccent={activeIsAudio ? audioPlayer.voiceAccent : undefined}
                    onTogglePlayPause={handleTogglePlayPause}
                    onToggleLoop={handleToggleLoop}
                    onTogglePhoneCallMode={activeIsAudio ? handleTogglePhoneCallMode : undefined}
                    onChangePhoneCallLevel={activeIsAudio ? handleChangePhoneCallLevel : undefined}
                    onChangeAccent={activeIsAudio ? handleChangeAudioAccent : undefined}
                    onPlayPreviousSegment={handlePlayPreviousSegment}
                    onSelectSegment={handleSelectSegment}
                    onReplaySegment={handleReplayCurrent}
                    onSaveProgress={handleSaveSentenceProgress}
                    savedProgressMap={activeLessonProgress}
                    onBookmarkVocabulary={handleBookmarkVocabulary}
                    onAddSegment={handleAddSegment}
                    onImportTranscript={handleImportTranscript}
                    onDeleteSegment={handleDeleteSegment}
                    onAutoFetchTranscript={() => handleAutoFetchTranscript(activeLesson.id)}
                    onUpdateSegmentTranslation={handleUpdateSegmentTranslation}
                    isFetchingTranscript={isAutoFetchingTranscript}
                    getCurrentPlayerTime={getCurrentTime}
                    streak={streakData}
                    onOpenStreakModal={() => setShowDailyStreakModal(true)}
                    maxUnlockedIndex={maxUnlockedIndex}
                    isLessonFinished={activeLessonFinished}
                    onJumpToFullTranscript={handleJumpToFullTranscript}
                    isPlayingFullLesson={isPlayingFullLesson}
                    onPlayFullLesson={handlePlayFullLesson}
                    nextLessonTitle={nextSameLevelLesson?.title}
                    onNextLesson={
                      nextSameLevelLesson
                        ? () => handleSelectLesson(nextSameLevelLesson.id)
                        : undefined
                    }
                  />

                  {activeLessonFinished && (
                    <CompletedLessonTranscript
                      lesson={activeLesson}
                      activeSegmentIndex={activeSegmentIndex}
                      isPlaying={effectiveIsPlaying}
                      isPlayingFullLesson={isPlayingFullLesson}
                      savedProgressMap={activeLessonProgress}
                      onSelectSegment={handleSelectSegment}
                      onPlayFullLesson={handlePlayFullLesson}
                      nextLessonTitle={nextSameLevelLesson?.title}
                      onNextLesson={
                        nextSameLevelLesson
                          ? () => handleSelectLesson(nextSameLevelLesson.id)
                          : undefined
                      }
                      onBookmarkVocabulary={handleBookmarkVocabulary}
                    />
                  )}

                  {/* Mobile & Tablet Collapsible Sentence List (< lg) */}
                  <div className="lg:hidden">
                    <details className="group bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden transition-colors">
                      <summary className="p-3.5 sm:p-4 flex items-center justify-between cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50 transition select-none list-none">
                        <div className="flex items-center gap-2">
                          <ChevronRight className="w-4 h-4 text-slate-400 group-open:rotate-90 transition-transform duration-200 shrink-0" />
                          <h4 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
                            Danh sách câu luyện tập (Practice Sentences)
                          </h4>
                          <span className="text-[11px] font-semibold px-2 py-0.5 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 rounded-md">
                            {activeLesson.sentences.length} segments
                          </span>
                        </div>
                        <span className="text-xs text-indigo-600 dark:text-indigo-400 font-semibold group-open:hidden">
                          Xem tất cả ({activeLesson.sentences.length}) ↓
                        </span>
                        <span className="text-xs text-slate-400 group-open:inline hidden">
                          Thu gọn ↑
                        </span>
                      </summary>
                      <div className="border-t border-slate-100 dark:border-slate-800">
                        <SentenceList
                          sentences={activeLesson.sentences}
                          activeSegmentIndex={activeSegmentIndex}
                          isPlaying={effectiveIsPlaying}
                          onSelectSegment={handleSelectSegment}
                          savedProgressMap={activeLessonProgress}
                          maxUnlockedIndex={maxUnlockedIndex}
                        />
                      </div>
                    </details>
                  </div>
                </div>
              </div>
            </>
          ) : (
            /* Empty state when all lessons are completed or library has no lessons */
            <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-8 sm:p-12 text-center max-w-xl mx-auto space-y-5 transition-colors">
              <div
                className={`w-14 h-14 rounded-2xl flex items-center justify-center mx-auto shadow-sm ${
                  allLessonsCompleted
                    ? 'bg-emerald-50 dark:bg-emerald-950/70 text-emerald-600 dark:text-emerald-400'
                    : 'bg-indigo-50 dark:bg-indigo-950/70 text-indigo-600 dark:text-indigo-400'
                }`}
              >
                {allLessonsCompleted ? (
                  <CheckCircle2 className="w-7 h-7" />
                ) : (
                  <Video className="w-7 h-7" />
                )}
              </div>
              <div className="space-y-2">
                <h2 className="text-xl font-bold text-slate-900 dark:text-white">
                  Không còn bài để luyện
                </h2>
                <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 leading-relaxed max-w-md mx-auto">
                  {allLessonsCompleted
                    ? `Bạn đã hoàn thành tất cả ${videosList.length} bài trong thư viện. Hãy thêm bài nghe mới, dán link YouTube bên dưới, hoặc chọn lại bài cũ để ôn tập.`
                    : 'Hiện chưa có bài học nào trong thư viện. Dán link YouTube bên dưới hoặc mở tab Lessons để tạo bài nghe mới.'}
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setActiveTab('lessons')}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200/80 dark:hover:bg-slate-700 rounded-xl transition cursor-pointer inline-flex items-center gap-1.5 border border-slate-200/80 dark:border-slate-700"
                >
                  <Sliders className="w-3.5 h-3.5" />
                  <span>
                    {allLessonsCompleted
                      ? `Mở danh sách bài học (${videosList.length})`
                      : 'Mở tab Lessons'}
                  </span>
                </button>
              </div>

              {/* Paste URL form in empty state */}
              <form
                onSubmit={handleQuickImport}
                className="flex flex-col sm:flex-row items-stretch gap-2.5 pt-2"
              >
                <div className="relative flex-1">
                  <input
                    type="text"
                    value={quickUrlInput}
                    onChange={(e) => {
                      setQuickUrlInput(e.target.value)
                      if (quickImportError) setQuickImportError(null)
                    }}
                    placeholder="Paste any YouTube link (https://www.youtube.com/watch?v=..., youtu.be, shorts)..."
                    className="w-full pl-3.5 pr-16 py-2.5 text-xs sm:text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:bg-white dark:focus:bg-slate-900 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 outline-none text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 font-mono transition"
                  />
                  <button
                    type="button"
                    onClick={handleQuickPaste}
                    className="absolute right-2 top-1/2 -translate-y-1/2 px-2.5 py-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-indigo-400 bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 rounded-lg shadow-2xs transition"
                  >
                    Paste
                  </button>
                </div>
                <button
                  type="submit"
                  className="px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-xl shadow-xs transition flex items-center justify-center gap-1.5 shrink-0 cursor-pointer active:scale-98"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Load Video</span>
                </button>
              </form>

              {quickImportError && (
                <p className="text-xs text-rose-600 dark:text-rose-400">{quickImportError}</p>
              )}
            </div>
          )}
        </div>

        {/* VIEW 2: MY YOUTUBE VIDEOS & TEXT-TO-AUDIO STUDIO */}
        {activeTab === 'lessons' && (
          <LessonsView
            lessons={videosList}
            activeLessonId={activeLesson?.id || ''}
            onSelectLesson={handleSelectLesson}
            onImportCustomVideo={handleImportVideo}
            onCreateAudioLesson={handleCreateAudioLesson}
            onSeedDefaultAudioLessons={handleSeedDefaultAudioLessons}
            onDeleteVideo={handleDeleteVideo}
            allProgressMap={allLessonsProgress}
          />
        )}

        {/* VIEW 3: VOCABULARY */}
        {activeTab === 'vocabulary' && (
          <VocabularyView
            vocabularyList={vocabularyList}
            onRemoveVocabulary={handleRemoveVocabulary}
            onUpdateVocabulary={handleUpdateVocabulary}
            onAddVocabulary={handleAddVocabulary}
            onJumpToTimestamp={handleJumpToVocabTimestamp}
            activeLessonTitle={activeLesson?.title}
            activeVideoId={activeLesson?.videoId}
          />
        )}

        {/* VIEW 4: PROGRESS */}
        {activeTab === 'progress' && (
          <ProgressView
            lessons={videosList}
            allProgressMap={allLessonsProgress}
            onResetAllProgress={handleResetAllProgress}
            onNavigateToPractice={() => setActiveTab('practice')}
          />
        )}
      </main>

      {/* Hands-free Floating Keyboard Shortcuts HUD (Always accessible, minimal bottom dock) */}
      {activeTab === 'practice' && activeLesson && showFloatingHud && (
        <aside
          aria-label="Quick shortcut HUD"
          className="fixed bottom-4 sm:bottom-6 left-1/2 -translate-x-1/2 z-30 flex items-center pointer-events-auto animate-fade-in"
        >
          <div className="bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-slate-200/90 dark:border-slate-800 shadow-xl rounded-full px-3 py-1.5 sm:px-4 sm:py-2 flex items-center gap-2 sm:gap-3 text-xs text-slate-700 dark:text-slate-300">
            {/* Replay */}
            <button
              type="button"
              onClick={handleReplayCurrent}
              title="Replay segment (Ctrl+Space or Alt+R)"
              className="hover:text-indigo-600 dark:hover:text-indigo-400 transition cursor-pointer flex items-center gap-1 py-0.5 px-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <kbd className="px-1.5 py-0.5 text-[10px] font-mono font-bold bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded text-slate-800 dark:text-slate-200 shadow-2xs">Alt+R</kbd>
              <span className="hidden sm:inline">Replay</span>
            </button>

            <span className="w-px h-3.5 bg-slate-200 dark:bg-slate-800" />

            {/* Loop */}
            <button
              type="button"
              onClick={handleToggleLoop}
              title="Toggle segment loop (Alt+L)"
              className={`transition cursor-pointer flex items-center gap-1 py-0.5 px-1.5 rounded-lg ${effectiveIsLooping
                  ? 'text-emerald-700 dark:text-emerald-400 font-bold bg-emerald-50 dark:bg-emerald-950/60'
                  : 'hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
            >
              <kbd className="px-1.5 py-0.5 text-[10px] font-mono font-bold bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded text-slate-800 dark:text-slate-200 shadow-2xs">Alt+L</kbd>
              <span className="hidden sm:inline">Loop{effectiveIsLooping ? ' ✓' : ''}</span>
            </button>

            <span className="w-px h-3.5 bg-slate-200 dark:bg-slate-800" />

            {/* Blind Listening */}
            <button
              type="button"
              onClick={toggleBlindListening}
              title="Toggle video curtain - Blind Mode (Alt+B)"
              className={`transition cursor-pointer flex items-center gap-1 py-0.5 px-1.5 rounded-lg ${isBlindListening
                  ? 'text-violet-700 dark:text-violet-400 font-bold bg-violet-50 dark:bg-violet-950/60'
                  : 'hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
            >
              <kbd className="px-1.5 py-0.5 text-[10px] font-mono font-bold bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded text-slate-800 dark:text-slate-200 shadow-2xs">Alt+B</kbd>
              <span className="hidden sm:inline">Blind Mode{isBlindListening ? ' ✓' : ''}</span>
            </button>

            <span className="w-px h-3.5 bg-slate-200 dark:bg-slate-800" />

            {/* Subtitles (CC) */}
            <button
              type="button"
              onClick={toggleSubtitles}
              title="Toggle YouTube Subtitles (Alt+C)"
              className={`transition cursor-pointer flex items-center gap-1 py-0.5 px-1.5 rounded-lg ${showSubtitles
                  ? 'text-amber-700 dark:text-amber-400 font-bold bg-amber-50 dark:bg-amber-950/60'
                  : 'hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400'
                }`}
            >
              <kbd className="px-1.5 py-0.5 text-[10px] font-mono font-bold bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded text-slate-800 dark:text-slate-200 shadow-2xs">Alt+C</kbd>
              <span className="hidden sm:inline">Subtitles{showSubtitles ? ' ✓' : ' (Tắt)'}</span>
            </button>

            <span className="w-px h-3.5 bg-slate-200 dark:bg-slate-800" />

            {/* Sentence navigation */}
            <div className="hidden md:flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 text-[10px] font-mono font-bold bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded text-slate-800 dark:text-slate-200 shadow-2xs">Alt+←/→</kbd>
              <span>Segment</span>
            </div>

            <span className="hidden md:block w-px h-3.5 bg-slate-200 dark:bg-slate-800" />

            {/* Jump to active sentence */}
            <button
              type="button"
              onClick={() => {
                if (activeLesson && activeLesson.sentences.length > 0) {
                  const curIdx = activeSegmentIndexRef.current
                  const progressMap = allLessonsProgressRef.current[activeLesson.id]?.sentenceProgress || {}
                  const targetIdx = getMaxUnlockedIndex(activeLesson.sentences, progressMap)
                  if (targetIdx !== curIdx) {
                    handleSelectSegment(targetIdx)
                  }
                }
              }}
              title="Jump to current active sentence (Alt+J)"
              className="hover:text-indigo-600 dark:hover:text-indigo-400 transition cursor-pointer flex items-center gap-1 py-0.5 px-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <kbd className="px-1.5 py-0.5 text-[10px] font-mono font-bold bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded text-slate-800 dark:text-slate-200 shadow-2xs">Alt+J</kbd>
              <span className="hidden sm:inline">Jump</span>
            </button>

            <span className="w-px h-3.5 bg-slate-200 dark:bg-slate-800" />

            {/* Zen Mode */}
            <button
              type="button"
              onClick={toggleFocusMode}
              title="Toggle Zen Mode (Alt+Z)"
              className={`transition cursor-pointer flex items-center gap-1 py-0.5 px-1.5 rounded-lg ${isFocusMode
                  ? 'text-indigo-600 dark:text-indigo-400 font-bold bg-indigo-50 dark:bg-indigo-950/60'
                  : 'hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
            >
              <kbd className="px-1.5 py-0.5 text-[10px] font-mono font-bold bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded text-slate-800 dark:text-slate-200 shadow-2xs">Alt+Z</kbd>
              <span>{isFocusMode ? 'Exit Zen' : 'Zen'}</span>
            </button>

            {/* Shortcuts Dialog */}
            <button
              type="button"
              onClick={() => setShowKeyboardShortcuts(true)}
              title="Keyboard shortcuts"
              className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 ml-0.5 p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <kbd className="px-1 py-0.5 text-[10px] font-mono font-bold bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded text-slate-600 dark:text-slate-300">?</kbd>
            </button>

            {/* Dismiss button */}
            <button
              type="button"
              onClick={() => setShowFloatingHud(false)}
              title="Đóng thanh phím tắt nhanh"
              aria-label="Close shortcuts dock"
              className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 p-0.5 rounded cursor-pointer ml-1"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </aside>
      )}

      {/* Keyboard Shortcuts Dialog */}
      <KeyboardShortcutsModal
        isOpen={showKeyboardShortcuts}
        onClose={() => setShowKeyboardShortcuts(false)}
      />

      {/* Cloudflare D1 Sync Modal */}
      <CloudSyncModal
        isOpen={showCloudSyncModal}
        onClose={() => setShowCloudSyncModal(false)}
        onSyncComplete={refreshAllData}
      />

      {/* Quick Transcript Import Modal */}
      {activeLesson && (
        <TranscriptImportModal
          isOpen={showQuickTranscriptModal}
          onClose={() => setShowQuickTranscriptModal(false)}
          videoId={activeLesson.videoId}
          lessonTitle={activeLesson.title}
          initialTab="paste"
          onSaveTranscript={handleImportTranscript}
        />
      )}

      {/* Daily Streak Modal */}
      <DailyStreakModal
        isOpen={showDailyStreakModal}
        onClose={() => setShowDailyStreakModal(false)}
        streak={streakData}
        onStartPractice={() => setActiveTab('practice')}
        onResetStreak={() => {
          const reset = storage.resetStreak(true)
          setStreakData(reset)
        }}
      />

      {/* Windows Auto-Start Modal */}
      <AutoStartModal
        isOpen={showAutoStartModal}
        onClose={() => setShowAutoStartModal(false)}
      />

      {/* Daily Streak Celebration Toast */}
      {streakCelebration?.show && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-6 right-6 z-50 max-w-sm bg-slate-900 text-white p-4 rounded-2xl shadow-2xl border border-amber-500/40 flex items-start gap-3 animate-in slide-in-from-bottom duration-300"
        >
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-amber-500 to-orange-600 text-white flex items-center justify-center shrink-0 shadow-md">
            <span className="text-xl">🔥</span>
          </div>
          <div className="flex-1">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-bold uppercase tracking-wider text-amber-400">
                Daily Streak +1 🎉
              </h4>
              <button
                type="button"
                onClick={() => setStreakCelebration(null)}
                className="text-slate-400 hover:text-white text-xs cursor-pointer"
              >
                ✕
              </button>
            </div>
            <p className="text-xs font-semibold text-slate-100 mt-0.5">
              Bạn đã hoàn thành 1 đoạn nghe hôm nay! Chuỗi: {streakCelebration.streak} ngày liên tục.
            </p>
            {streakCelebration.freezeUsed && (
              <p className="text-[11px] text-cyan-300 mt-1 flex items-center gap-1">
                <span>❄️</span> Streak Freeze đã tự động bảo vệ chuỗi của bạn cho ngày hôm qua!
              </p>
            )}
          </div>
        </div>
      )}

      {/* Footer */}
      <footer className="mt-auto border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 py-6 transition-colors">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400">
          <div className="flex items-center gap-2">
            <span className="font-bold text-slate-700 dark:text-slate-300">ListenFlow</span>
            <span>•</span>
            <span>YouTube English Listening &amp; Dictation Practice</span>
          </div>
          <div className="flex items-center gap-4 text-slate-400 dark:text-slate-500">
            <span>Powered by official YouTube IFrame Player API</span>
            <span>•</span>
            <span>Cloud &amp; Offline Synchronized</span>
          </div>
        </div>
      </footer>
    </div>
  )
}

export default App
