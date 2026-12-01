import React, { useState, useEffect, useRef, useMemo } from 'react'
import {
  Check,
  Eye,
  EyeOff,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  Repeat,
  Sparkles,
  BookmarkPlus,
  Volume2,
  Info,
  Award,
  ArrowRight,
  CheckCircle2,
  Plus,
  Trash2,
  FileText,
  Loader2,
  Clipboard,
  Compass,
  MoreVertical,
  Lock,
  Play,
  Pause,
  Square,
  Phone,
  PhoneCall,
} from 'lucide-react'
import confetti from 'canvas-confetti'
import type {
  Lesson,
  PhoneCallLevel,
  SentenceSegment,
  ScoreResult,
  UserSentenceProgress,
  StreakData,
  VoiceAccent,
} from '../../types'
import { PHONE_MODE_PRESETS } from '../../lib/audio/ttsAudioPlayer'
import { scoreDictation } from '../../lib/scoring/scorer'
import { extractWordOutcomesFromAlignment } from '../../lib/adaptive/adaptiveEngine'
import { hiddenAdaptiveStore } from '../../lib/adaptive/hiddenAdaptiveStore'
import { parseUniversalTranscript } from '../../lib/transcript/transcriptParser'
import { TranscriptImportModal } from '../transcript/TranscriptImportModal'
import { apiClient } from '../../lib/api/client'
import { translateToVietnamese, cleanWord } from '../../lib/translation/translator'
import { getMaxUnlockedIndex } from '../../lib/dictation/resumeManager'
import { getBrokenSentencePrefix } from '../../lib/transcript/sentenceNormalizer'

interface DictationStudioProps {
  lesson: Lesson
  activeSegmentIndex: number
  isPlayerReady: boolean
  isPlaying?: boolean
  isLooping?: boolean
  hasLeadIn?: boolean
  isPhoneCallMode?: boolean
  phoneCallLevel?: PhoneCallLevel
  voiceAccent?: VoiceAccent
  maxUnlockedIndex?: number
  onTogglePlayPause?: () => void
  onToggleLoop?: () => void
  onTogglePhoneCallMode?: () => void
  onChangePhoneCallLevel?: (level: PhoneCallLevel) => void
  onChangeAccent?: (accent: VoiceAccent) => void
  onToggleLeadIn?: () => void
  onPlayPreviousSegment?: () => void
  onSelectSegment: (index: number) => void
  onReplaySegment: () => void
  onSaveProgress: (progress: UserSentenceProgress) => void
  savedProgressMap: Record<string, UserSentenceProgress>
  onBookmarkVocabulary?: (
    word: string,
    contextSentence: string,
    timestamp: number,
    meaning?: string,
    contextSentenceTranslation?: string,
    englishDefinition?: string
  ) => void
  onAddSegment?: (segment: { startTime: number; endTime: number; text: string; translation?: string }) => void
  onImportTranscript?: (segments: SentenceSegment[], sourceName?: string) => void
  onDeleteSegment?: (segmentId: string) => void
  onAutoFetchTranscript?: () => Promise<void>
  onUpdateSegmentTranslation?: (segmentId: string, translation: string) => void
  isFetchingTranscript?: boolean
  getCurrentPlayerTime?: () => number
  streak?: StreakData
  onOpenStreakModal?: () => void
  isLessonFinished?: boolean
  onJumpToFullTranscript?: () => void
  isPlayingFullLesson?: boolean
  onPlayFullLesson?: () => void
  nextLessonTitle?: string
  onNextLesson?: () => void
}

export const DictationStudio: React.FC<DictationStudioProps> = ({
  lesson,
  activeSegmentIndex,
  isPlayerReady: _isPlayerReady,
  isPlaying = false,
  isLooping = false,
  isPhoneCallMode = false,
  phoneCallLevel = 1,
  voiceAccent = 'en-GB',
  maxUnlockedIndex: propMaxUnlocked,
  onTogglePlayPause,
  onToggleLoop,
  onTogglePhoneCallMode,
  onChangePhoneCallLevel,
  onChangeAccent,
  onPlayPreviousSegment,
  onSelectSegment,
  onReplaySegment,
  onSaveProgress,
  savedProgressMap,
  onBookmarkVocabulary,
  onAddSegment,
  onImportTranscript,
  onDeleteSegment,
  onAutoFetchTranscript,
  onUpdateSegmentTranslation,
  isFetchingTranscript = false,
  getCurrentPlayerTime,
  streak: _streak,
  onOpenStreakModal: _onOpenStreakModal,
  isLessonFinished,
  onJumpToFullTranscript,
  isPlayingFullLesson = false,
  onPlayFullLesson,
  nextLessonTitle,
  onNextLesson,
}) => {
  const currentSegment: SentenceSegment | undefined = lesson?.sentences?.[activeSegmentIndex]
  const saved = currentSegment ? savedProgressMap[currentSegment.id] : undefined

  const [userInput, setUserInput] = useState<string>(() => saved?.userInput || '')
  const [scoreResult, setScoreResult] = useState<ScoreResult | null>(() => {
    if (saved?.userInput?.trim() && currentSegment) {
      return scoreDictation(currentSegment.text, saved.userInput)
    }
    return null
  })
  const [isRevealed, setIsRevealed] = useState<boolean>(() => saved?.isRevealed || false)
  const [selectedWordToBookmark, setSelectedWordToBookmark] = useState<string | null>(null)
  const [bookmarkSuccess, setBookmarkSuccess] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  // Previous sentence context state
  const previousSegment: SentenceSegment | null =
    activeSegmentIndex > 0 && lesson?.sentences ? lesson.sentences[activeSegmentIndex - 1] : null
  const [isPrevContextCollapsed, setIsPrevContextCollapsed] = useState(false)
  const [prevTranslation, setPrevTranslation] = useState<string>(
    () => previousSegment?.translation || ''
  )

  useEffect(() => {
    if (!previousSegment) {
      setPrevTranslation('')
      return
    }
    if (previousSegment.translation) {
      setPrevTranslation(previousSegment.translation)
      return
    }
    let active = true
    translateToVietnamese(previousSegment.text)
      .then((trans) => {
        if (active && trans) {
          setPrevTranslation(trans)
          if (onUpdateSegmentTranslation) {
            onUpdateSegmentTranslation(previousSegment.id, trans)
          }
        }
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [previousSegment?.id, previousSegment?.text, previousSegment?.translation, onUpdateSegmentTranslation])

  // Highest sentence index unlocked for sequential listening
  const maxUnlocked = useMemo(() => {
    return typeof propMaxUnlocked === 'number'
      ? propMaxUnlocked
      : getMaxUnlockedIndex(lesson?.sentences, savedProgressMap)
  }, [propMaxUnlocked, lesson?.sentences, savedProgressMap])

  // Extract preceding incomplete clause if this segment continues a split sentence
  const precedingSplitPrefix = useMemo(() => {
    return getBrokenSentencePrefix(lesson?.sentences || [], activeSegmentIndex)
  }, [lesson?.sentences, activeSegmentIndex])

  const fullDisplaySentence = useMemo(() => {
    if (!currentSegment) return ''
    return precedingSplitPrefix
      ? `${precedingSplitPrefix} ${currentSegment.text}`
      : currentSegment.text
  }, [precedingSplitPrefix, currentSegment])

  // Translation states for active sentence and vocabulary
  const [segmentTranslation, setSegmentTranslation] = useState<string>(
    () => currentSegment?.translation || ''
  )
  const [isTranslatingSegment, setIsTranslatingSegment] = useState(false)
  const [wordTranslation, setWordTranslation] = useState<string>('')
  const [wordEnglishDef, setWordEnglishDef] = useState<string>('')
  const [contextTranslation, setContextTranslation] = useState<string>('')
  const [isTranslatingVocab, setIsTranslatingVocab] = useState(false)

  // Sync segment translation when active sentence changes
  useEffect(() => {
    setSegmentTranslation(currentSegment?.translation || '')
    setIsTranslatingSegment(false)
  }, [currentSegment?.id, currentSegment?.translation])

  // Automatically fetch contextual POS + English-English + Vietnamese meaning for selected word in this exact sentence
  useEffect(() => {
    if (!selectedWordToBookmark || !currentSegment) {
      setWordTranslation('')
      setWordEnglishDef('')
      setContextTranslation('')
      return
    }

    const cleaned = cleanWord(selectedWordToBookmark)
    if (!cleaned) return

    let isCurrent = true
    setIsTranslatingVocab(true)
    setWordTranslation('')
    setWordEnglishDef('')

    const knownSentenceTrans = currentSegment.translation || segmentTranslation
    const sentencePromise = knownSentenceTrans
      ? Promise.resolve(knownSentenceTrans)
      : translateToVietnamese(fullDisplaySentence)

    const contextualPromise = apiClient
      .defineWordInContext(cleaned, currentSegment.text)
      .catch(() => null)

    Promise.all([contextualPromise, sentencePromise])
      .then(async ([ctxDef, sTrans]) => {
        if (!isCurrent) return
        let resolvedMeaning = ''
        if (ctxDef?.vietnameseMeaning) {
          resolvedMeaning = ctxDef.pos
            ? `(${ctxDef.pos}) ${ctxDef.vietnameseMeaning}`
            : ctxDef.vietnameseMeaning
        } else {
          resolvedMeaning = (await translateToVietnamese(cleaned)) || ''
        }
        if (!isCurrent) return
        setWordTranslation(resolvedMeaning)
        setWordEnglishDef(ctxDef?.englishDefinition || '')
        setContextTranslation(sTrans || '')
        if (sTrans && !segmentTranslation) {
          setSegmentTranslation(sTrans)
          if (onUpdateSegmentTranslation) {
            onUpdateSegmentTranslation(currentSegment.id, sTrans)
          }
        }
      })
      .catch(() => { })
      .finally(() => {
        if (isCurrent) setIsTranslatingVocab(false)
      })

    return () => {
      isCurrent = false
    }
  }, [selectedWordToBookmark, currentSegment, fullDisplaySentence, segmentTranslation, onUpdateSegmentTranslation])

  // When switching to another sentence, reset the typing input to blank and focus
  useEffect(() => {
    setUserInput('')
    setScoreResult(null)
    setIsRevealed(false)
    setSelectedWordToBookmark(null)
    setBookmarkSuccess(false)

    const timer = setTimeout(() => {
      textareaRef.current?.focus({ preventScroll: true })
    }, 80)
    return () => clearTimeout(timer)
  }, [activeSegmentIndex, lesson.id])

  // Shared helper to translate the complete sentence (including preceding split words if needed)
  const autoTranslateCurrentSentence = async (force = false) => {
    if (!currentSegment) return
    if (!force && (segmentTranslation || currentSegment.translation)) return

    setIsTranslatingSegment(true)
    try {
      const trans = await translateToVietnamese(fullDisplaySentence)
      if (trans) {
        setSegmentTranslation(trans)
        if (onUpdateSegmentTranslation) {
          onUpdateSegmentTranslation(currentSegment.id, trans)
        }
      }
    } catch (err) {
      console.warn('Auto translation error:', err)
    } finally {
      setIsTranslatingSegment(false)
    }
  }

  // Handle checking the learner's answer (scores strictly against currentSegment.text)
  const handleCheckAnswer = () => {
    if (!currentSegment) return

    const result = scoreDictation(currentSegment.text, userInput)
    setScoreResult(result)
    setIsRevealed(true)

    void autoTranslateCurrentSentence(false)

    if (result.score === 100) {
      try {
        confetti({
          particleCount: 50,
          spread: 60,
          origin: { y: 0.8 },
        })
      } catch {
        // ignore if canvas unavailable
      }
    }

    const existingProgress = savedProgressMap[currentSegment.id]
    const previousAttempts = existingProgress?.attempts || 0
    const nowIso = new Date().toISOString()
    const isFirstGradedAttempt =
      existingProgress?.firstAttemptScore === undefined && previousAttempts === 0
    const progress: UserSentenceProgress = {
      sentenceId: currentSegment.id,
      userInput,
      score: result.score,
      firstAttemptScore: isFirstGradedAttempt
        ? result.score
        : existingProgress?.firstAttemptScore,
      firstAttemptAt: isFirstGradedAttempt
        ? nowIso
        : existingProgress?.firstAttemptAt,
      isRevealed: true,
      attempts: previousAttempts + 1,
      completed: result.score >= 80,
      lastAttemptAt: nowIso,
    }
    onSaveProgress(progress)

    // Silently update hidden adaptive learning database (Weak Words, Mastered Words, Recent 5 Lessons)
    const wordOutcomes = extractWordOutcomesFromAlignment(result.alignments)
    if (lesson?.id) {
      hiddenAdaptiveStore.recordGradedCheck({
        lessonId: lesson.id,
        lessonTitle: lesson.title,
        segmentId: currentSegment.id,
        score: result.score,
        alignments: result.alignments,
        isFirstAttempt: isFirstGradedAttempt,
        nowIso,
      })
    }

    // Persist attempt, metrics, and silent adaptive outcomes to Cloudflare D1
    if (typeof window !== 'undefined' && typeof fetch === 'function' && lesson?.id) {
      apiClient
        .recordAttempt({
          lessonId: lesson.id,
          segmentId: currentSegment.id,
          userInput,
          score: result.score,
          accuracy: result.accuracy,
          correctCount: result.correctCount,
          missingCount: result.missingCount,
          incorrectCount: result.incorrectCount,
          extraCount: result.extraCount,
          expectedText: currentSegment.text,
          wordOutcomes,
        })
        .catch(() => { })
    }
  }

  // Handle retry: clears answer, resets score, replays audio, and focuses input
  const handleRetry = () => {
    setUserInput('')
    setScoreResult(null)
    setIsRevealed(false)
    onReplaySegment()
    setTimeout(() => {
      textareaRef.current?.focus({ preventScroll: true })
    }, 60)
  }

  // Toggle revealing expected answer - automatically translates to Vietnamese if needed
  const handleToggleReveal = async () => {
    const nextRevealed = !isRevealed
    setIsRevealed(nextRevealed)

    if (currentSegment) {
      const prev = savedProgressMap[currentSegment.id] || {
        sentenceId: currentSegment.id,
        completed: false,
        score: null,
        attempts: 0,
        userInput: '',
      }
      onSaveProgress({ ...prev, isRevealed: nextRevealed })

      if (nextRevealed) {
        await autoTranslateCurrentSentence(false)
      }
    }
  }

  const handleManualTranslateSentence = async () => {
    await autoTranslateCurrentSentence(true)
  }

  // Navigation handlers
  const handlePrev = () => {
    if (activeSegmentIndex > 0) {
      onSelectSegment(activeSegmentIndex - 1)
    }
  }

  const handleNext = () => {
    // Only allow advancing if next sentence is unlocked (sequential study)
    if (activeSegmentIndex < maxUnlocked) {
      onSelectSegment(activeSegmentIndex + 1)
    }
  }

  // Keyboard shortcut listener within typing area
  // Note: Global shortcuts (Alt+ArrowLeft, Alt+ArrowRight, Alt+L, Alt+R, Ctrl+Space)
  // bubble naturally to window in App.tsx to prevent duplicate double-step triggers.
  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter without Shift -> Submit answer
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleCheckAnswer()
    }
  }

  const handleSaveWord = (word: string) => {
    if (!currentSegment || !onBookmarkVocabulary) return
    const cleaned = cleanWord(word)
    onBookmarkVocabulary(
      cleaned,
      currentSegment.text,
      currentSegment.startTime,
      wordTranslation.trim() || undefined,
      contextTranslation.trim() || undefined,
      wordEnglishDef.trim() || undefined
    )
    setBookmarkSuccess(true)
    setTimeout(() => setBookmarkSuccess(false), 2500)
  }

  const [showAddSegmentModal, setShowAddSegmentModal] = useState(false)
  const [showTranscriptImportModal, setShowTranscriptImportModal] = useState(false)
  const [showMoreMenu, setShowMoreMenu] = useState(false)
  const moreMenuRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target as Node)) {
        setShowMoreMenu(false)
      }
    }
    if (showMoreMenu) {
      document.addEventListener('mousedown', handleClickOutside)
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
    }
  }, [showMoreMenu])

  const [newStartTime, setNewStartTime] = useState<string>('0')
  const [newEndTime, setNewEndTime] = useState<string>('5')
  const [newText, setNewText] = useState<string>('')
  const [newTranslation, setNewTranslation] = useState<string>('')

  const handleCaptureStartTime = () => {
    if (getCurrentPlayerTime) {
      const time = Math.floor(getCurrentPlayerTime())
      setNewStartTime(String(time))
      if (parseFloat(newEndTime) <= time) {
        setNewEndTime(String(time + 5))
      }
    }
  }

  const handleCaptureEndTime = () => {
    if (getCurrentPlayerTime) {
      const time = Math.ceil(getCurrentPlayerTime())
      setNewEndTime(String(time))
    }
  }

  const handleCreateSegment = (e: React.FormEvent) => {
    e.preventDefault()
    const start = parseFloat(newStartTime)
    const end = parseFloat(newEndTime)
    if (isNaN(start) || isNaN(end) || end <= start) {
      alert('End time must be greater than start time.')
      return
    }
    if (!newText.trim()) {
      alert('Please enter the English sentence for the segment.')
      return
    }

    if (onAddSegment) {
      onAddSegment({
        startTime: start,
        endTime: end,
        text: newText.trim(),
        translation: newTranslation.trim() || undefined,
      })
      setNewText('')
      setNewTranslation('')
      setShowAddSegmentModal(false)
    }
  }

  // If lesson has no sentences (custom YouTube video without pre-cut segments)
  if (!currentSegment || lesson.sentences.length === 0) {
    return (
      <div className="bg-white rounded-3xl border border-slate-200 p-6 sm:p-8 shadow-sm space-y-6 animate-fade-in">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-100">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center font-bold shadow-2xs">
              <Sparkles className="w-6 h-6" />
            </div>
            <div>
              <h3 className="text-base sm:text-lg font-bold text-slate-900">
                YouTube Sentence Dictation
              </h3>
              <p className="text-xs text-slate-500">
                Video is ready. Import subtitles or transcript to begin sentence-by-sentence dictation and instant feedback.
              </p>
            </div>
          </div>
        </div>

        {/* Action cards: Auto-fetch vs Manual Paste */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Option 1: Auto-fetch from YouTube */}
          <div className="p-5 rounded-2xl bg-gradient-to-br from-indigo-50/80 via-white to-indigo-50/30 border border-indigo-100 flex flex-col justify-between space-y-4 hover:shadow-md transition">
            <div className="space-y-2">
              <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-xs">
                <Sparkles className="w-5 h-5" />
              </div>
              <h4 className="text-sm font-bold text-indigo-950">
                1. Auto-fetch subtitles from YouTube
              </h4>
              <p className="text-xs text-slate-600 leading-relaxed">
                Automatically extract official or auto-generated (ASR) subtitles with timestamped sentences.
              </p>
            </div>
            <button
              type="button"
              disabled={isFetchingTranscript}
              onClick={() => {
                if (onAutoFetchTranscript) {
                  onAutoFetchTranscript()
                } else {
                  setShowTranscriptImportModal(true)
                }
              }}
              className="w-full py-2.5 px-4 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-bold rounded-xl shadow-xs transition flex items-center justify-center gap-2 cursor-pointer"
            >
              {isFetchingTranscript ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Fetching YouTube subtitles...</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  <span>Auto-fetch Subtitles Now</span>
                </>
              )}
            </button>
          </div>

          {/* Option 2: Paste transcript / SRT file */}
          <div className="p-5 rounded-2xl bg-gradient-to-br from-sky-50/80 via-white to-sky-50/30 border border-sky-100 flex flex-col justify-between space-y-4 hover:shadow-md transition">
            <div className="space-y-2">
              <div className="w-9 h-9 rounded-xl bg-sky-600 text-white flex items-center justify-center shadow-xs">
                <FileText className="w-5 h-5" />
              </div>
              <h4 className="text-sm font-bold text-sky-950">
                2. Paste transcript or SRT / VTT file
              </h4>
              <p className="text-xs text-slate-600 leading-relaxed">
                Copy transcript from YouTube (&quot;Show transcript&quot;) or upload your own .srt, .vtt subtitle file.
              </p>
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <button
                type="button"
                onClick={async () => {
                  try {
                    const text = await navigator.clipboard.readText()
                    if (text && onImportTranscript) {
                      const res = parseUniversalTranscript(text)
                      if (res.success && res.segments.length > 0) {
                        onImportTranscript(res.segments, 'Quick Paste from Clipboard')
                        return
                      }
                    }
                  } catch {
                    // ignore
                  }
                  setShowTranscriptImportModal(true)
                }}
                className="flex-1 py-2.5 px-3 bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold rounded-xl shadow-xs transition flex items-center justify-center gap-1.5 cursor-pointer"
                title="Automatically read clipboard and import transcript"
              >
                <Clipboard className="w-4 h-4" />
                <span>Paste from Clipboard (1-click)</span>
              </button>
              <button
                type="button"
                onClick={() => setShowTranscriptImportModal(true)}
                className="py-2.5 px-3 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs font-semibold rounded-xl transition flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <FileText className="w-4 h-4 text-slate-500" />
                <span>Upload / Paste</span>
              </button>
            </div>
          </div>
        </div>

        {/* Manual Segment Addition Option */}
        <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-xs text-slate-600">
            Or manually add sentence segments with custom timestamps:
          </div>
          {onAddSegment && (
            <button
              type="button"
              onClick={() => {
                if (getCurrentPlayerTime) {
                  const t = Math.floor(getCurrentPlayerTime())
                  setNewStartTime(String(t))
                  setNewEndTime(String(t + 5))
                }
                setShowAddSegmentModal((prev) => !prev)
              }}
              className="px-3.5 py-1.5 bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 text-xs font-semibold rounded-lg shadow-2xs transition cursor-pointer self-start sm:self-auto"
            >
              <Plus className="w-3.5 h-3.5 inline mr-1" />
              Add Custom Segment
            </button>
          )}
        </div>

        {/* Add segment inline form */}
        {showAddSegmentModal && onAddSegment && (
          <form onSubmit={handleCreateSegment} className="p-4 sm:p-5 bg-indigo-50/70 border border-indigo-200 rounded-2xl space-y-3.5 animate-fade-in">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-bold text-indigo-900 flex items-center gap-1.5">
                <Plus className="w-4 h-4" /> Add Sentence Segment to Video
              </h4>
              <button
                type="button"
                onClick={() => setShowAddSegmentModal(false)}
                className="text-xs text-slate-500 hover:text-slate-800"
              >
                Close
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">Start time (seconds):</label>
                <div className="flex gap-1.5">
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    value={newStartTime}
                    onChange={(e) => setNewStartTime(e.target.value)}
                    className="flex-1 px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg outline-none focus:border-indigo-500 font-mono"
                    required
                  />
                  {getCurrentPlayerTime && (
                    <button
                      type="button"
                      onClick={handleCaptureStartTime}
                      className="px-2.5 py-1.5 text-[11px] font-medium bg-white hover:bg-slate-50 border border-slate-200 rounded-lg text-indigo-700 shadow-2xs transition"
                      title="Capture current video timestamp"
                    >
                      ⏱ Video Time
                    </button>
                  )}
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">End time (seconds):</label>
                <div className="flex gap-1.5">
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    value={newEndTime}
                    onChange={(e) => setNewEndTime(e.target.value)}
                    className="flex-1 px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg outline-none focus:border-indigo-500 font-mono"
                    required
                  />
                  {getCurrentPlayerTime && (
                    <button
                      type="button"
                      onClick={handleCaptureEndTime}
                      className="px-2.5 py-1.5 text-[11px] font-medium bg-white hover:bg-slate-50 border border-slate-200 rounded-lg text-indigo-700 shadow-2xs transition"
                      title="Capture current video timestamp"
                    >
                      ⏱ Video Time
                    </button>
                  )}
                </div>
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">Expected English text:</label>
              <input
                type="text"
                value={newText}
                onChange={(e) => setNewText(e.target.value)}
                placeholder="e.g. Today I want to tell you three stories from my life."
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg outline-none focus:border-indigo-500 text-slate-900"
                required
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">Vietnamese translation (optional):</label>
              <input
                type="text"
                value={newTranslation}
                onChange={(e) => setNewTranslation(e.target.value)}
                placeholder="e.g. Hôm nay tôi muốn kể cho các bạn nghe ba câu chuyện..."
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg outline-none focus:border-indigo-500 text-slate-900"
              />
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowAddSegmentModal(false)}
                className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-lg transition"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-lg shadow-xs transition"
              >
                Save Segment
              </button>
            </div>
          </form>
        )}

        {/* Freeform dictation scratchpad */}
        <div className="space-y-2 pt-2 border-t border-slate-100">
          <label htmlFor="freeform-dictation-notes" className="block text-xs font-semibold text-slate-700">
            Freeform Dictation Notes:
          </label>
          <textarea
            id="freeform-dictation-notes"
            rows={4}
            value={userInput}
            onChange={(e) => setUserInput(e.target.value)}
            placeholder="Type what you hear as you watch the YouTube video..."
            className="w-full p-3.5 text-sm bg-white border border-slate-300 rounded-xl focus:border-indigo-600 focus:ring-2 focus:ring-indigo-100 transition outline-none text-slate-900 leading-relaxed placeholder-slate-400"
          />
          <div className="flex justify-between items-center text-xs text-slate-500">
            <span>{userInput.trim() ? `${userInput.trim().split(/\s+/).length} words` : '0 words'}</span>
            <button
              type="button"
              onClick={() => setUserInput('')}
              className="text-xs text-slate-500 hover:text-slate-800 underline cursor-pointer"
            >
              Clear notes
            </button>
          </div>
        </div>

        {/* Transcript Import Modal */}
        {showTranscriptImportModal && (
          <TranscriptImportModal
            isOpen={showTranscriptImportModal}
            onClose={() => setShowTranscriptImportModal(false)}
            videoId={lesson.videoId}
            lessonTitle={lesson.title}
            onSaveTranscript={(segments, sourceName) => {
              if (onImportTranscript) {
                onImportTranscript(segments, sourceName)
              }
            }}
          />
        )}
      </div>
    )
  }

  const totalSentences = lesson.sentences.length
  const completedCount = lesson.sentences.filter(
    (s) => (savedProgressMap[s.id]?.score ?? 0) >= 80
  ).length
  const progressPercent = Math.round((completedCount / totalSentences) * 100)
  const lessonDone =
    typeof isLessonFinished === 'boolean'
      ? isLessonFinished
      : totalSentences > 0 &&
        lesson.sentences.every((s) => {
          const p = savedProgressMap[s.id]
          return Boolean(p?.completed || (p?.score ?? 0) >= 80 || p?.isRevealed)
        })

  return (
    <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm flex flex-col divide-y divide-slate-100 dark:divide-slate-800 transition-colors">
      {/* Studio Header: Sentence navigation & progress indicator */}
      <div className="p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="inline-flex items-center justify-center w-8 h-8 rounded-xl bg-indigo-50 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300 font-bold text-xs border border-indigo-100 dark:border-indigo-800 shadow-2xs">
            {activeSegmentIndex + 1}
          </span>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Sentence {activeSegmentIndex + 1} of {totalSentences}
              </h3>
              {savedProgressMap[currentSegment.id]?.completed && (
                <span className="px-2 py-0.5 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 text-[11px] font-semibold rounded-md border border-emerald-200 dark:border-emerald-800 flex items-center gap-1">
                  <Check className="w-3 h-3" /> Completed
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Lesson progress: {completedCount}/{totalSentences} sentences ({progressPercent}%)
            </p>
          </div>
        </div>

        {/* Prev / Next & Management Buttons */}
        <div className="flex items-center gap-1.5 sm:gap-2">
          {/* Quick jump back to current active sentence if reviewing previous ones */}
          {activeSegmentIndex < maxUnlocked && (
            <button
              type="button"
              onClick={() => onSelectSegment(maxUnlocked)}
              title={`Tiếp tục bài học tại câu #${maxUnlocked + 1} (Alt + J)`}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/70 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 rounded-xl border border-indigo-200/80 dark:border-indigo-800 shadow-2xs transition active:scale-95 cursor-pointer whitespace-nowrap"
            >
              <Compass className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
              <span>Tiếp tục câu hiện tại (#{maxUnlocked + 1})</span>
            </button>
          )}

          {lessonDone && onPlayFullLesson && (
            <button
              type="button"
              onClick={onPlayFullLesson}
              aria-pressed={isPlayingFullLesson}
              title={
                isPlayingFullLesson
                  ? 'Dừng phát toàn bộ bài nghe'
                  : 'Nghe liền mạch toàn bộ bài từ đầu đến cuối (1 lần)'
              }
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-xl border shadow-2xs transition active:scale-95 cursor-pointer whitespace-nowrap ${
                isPlayingFullLesson
                  ? 'text-white bg-rose-600 hover:bg-rose-700 border-rose-600'
                  : 'text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/70 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 border-indigo-200/80 dark:border-indigo-800'
              }`}
            >
              {isPlayingFullLesson ? (
                <>
                  <Square className="w-3.5 h-3.5 fill-current" />
                  <span>Dừng nghe full</span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>Nghe full bài</span>
                </>
              )}
            </button>
          )}

          {lessonDone && onJumpToFullTranscript && (
            <button
              type="button"
              onClick={onJumpToFullTranscript}
              title="Xem toàn bộ transcript của bài học"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/70 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 rounded-xl border border-emerald-200/80 dark:border-emerald-800 shadow-2xs transition active:scale-95 cursor-pointer whitespace-nowrap"
            >
              <FileText className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              <span>Full Transcript</span>
            </button>
          )}

          {lessonDone && onNextLesson && (
            <button
              type="button"
              onClick={onNextLesson}
              title={
                nextLessonTitle
                  ? `Chuyển nhanh sang bài cùng level: ${nextLessonTitle}`
                  : 'Chuyển nhanh sang bài tiếp theo cùng level'
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl shadow-2xs transition active:scale-95 cursor-pointer whitespace-nowrap"
            >
              <span>Bài tiếp theo</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}

          {/* Stepper Navigation: Previous / Next sentence */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={handlePrev}
              disabled={activeSegmentIndex === 0}
              className="p-2 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30 disabled:hover:bg-transparent rounded-lg border border-slate-200 dark:border-slate-700 transition cursor-pointer disabled:cursor-not-allowed shadow-2xs focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:outline-none"
              title="Previous sentence"
              aria-label="Previous sentence"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={handleNext}
              disabled={activeSegmentIndex >= maxUnlocked}
              className="p-2 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30 disabled:hover:bg-transparent rounded-lg border border-slate-200 dark:border-slate-700 transition cursor-pointer disabled:cursor-not-allowed shadow-2xs focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:outline-none"
              title={
                activeSegmentIndex >= maxUnlocked
                  ? "Chỉ được nghe theo tuần tự - Hoàn thành câu hiện tại để mở khóa câu kế tiếp"
                  : "Next sentence"
              }
              aria-label="Next sentence"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          {/* More options dropdown menu (Subtitles, Add Segment, Delete Segment) */}
          {(onImportTranscript || onAddSegment || onDeleteSegment) && (
            <div className="relative" ref={moreMenuRef}>
              <button
                type="button"
                onClick={() => setShowMoreMenu((prev) => !prev)}
                className="p-2 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700 transition cursor-pointer shadow-2xs"
                title="Tùy chọn khác (Subtitles, Thêm/Xóa đoạn)"
                aria-label="Tùy chọn khác"
              >
                <MoreVertical className="w-4 h-4" />
              </button>

              {showMoreMenu && (
                <div className="absolute right-0 top-full mt-1.5 w-52 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg py-1.5 z-30 animate-fade-in text-xs divide-y divide-slate-100 dark:divide-slate-700/60">
                  <div className="py-1">
                    {onImportTranscript && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowMoreMenu(false)
                          setShowTranscriptImportModal(true)
                        }}
                        className="w-full text-left px-3.5 py-2 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 flex items-center gap-2.5 cursor-pointer font-medium"
                      >
                        <FileText className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                        <span>Quản lý phụ đề (Subtitles)</span>
                      </button>
                    )}
                    {onAddSegment && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowMoreMenu(false)
                          if (getCurrentPlayerTime) {
                            const t = Math.floor(getCurrentPlayerTime())
                            setNewStartTime(String(t))
                            setNewEndTime(String(t + 5))
                          }
                          setShowAddSegmentModal(true)
                        }}
                        className="w-full text-left px-3.5 py-2 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 flex items-center gap-2.5 cursor-pointer font-medium"
                      >
                        <Plus className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                        <span>Thêm đoạn mới (Add Segment)</span>
                      </button>
                    )}
                  </div>
                  {onDeleteSegment && currentSegment && (
                    <div className="py-1">
                      <button
                        type="button"
                        onClick={() => {
                          setShowMoreMenu(false)
                          if (window.confirm('Bạn có chắc chắn muốn xóa đoạn nghe này không?')) {
                            onDeleteSegment(currentSegment.id)
                          }
                        }}
                        className="w-full text-left px-3.5 py-2 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-rose-600 dark:text-rose-400 flex items-center gap-2.5 cursor-pointer font-medium"
                      >
                        <Trash2 className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                        <span>Xóa đoạn nghe này</span>
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Add segment inline form when opened in active sentence view */}
      {showAddSegmentModal && onAddSegment && (
        <form onSubmit={handleCreateSegment} className="p-4 sm:p-5 bg-indigo-50/70 dark:bg-indigo-950/40 border-b border-indigo-200 dark:border-indigo-800 space-y-3.5 animate-fade-in">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-bold text-indigo-900 dark:text-indigo-200 flex items-center gap-1.5">
              <Plus className="w-4 h-4" /> Add New Sentence Segment
            </h4>
            <button
              type="button"
              onClick={() => setShowAddSegmentModal(false)}
              className="text-xs text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
            >
              Close
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">Start time (seconds):</label>
              <div className="flex gap-1.5">
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  value={newStartTime}
                  onChange={(e) => setNewStartTime(e.target.value)}
                  className="flex-1 px-3 py-1.5 text-xs bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg outline-none focus:border-indigo-500 font-mono text-slate-900 dark:text-white"
                  required
                />
                {getCurrentPlayerTime && (
                  <button
                    type="button"
                    onClick={handleCaptureStartTime}
                    className="px-2.5 py-1.5 text-[11px] font-medium bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 rounded-lg text-indigo-700 dark:text-indigo-300 shadow-2xs transition"
                    title="Capture current video timestamp"
                  >
                    ⏱ Video Time
                  </button>
                )}
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">End time (seconds):</label>
              <div className="flex gap-1.5">
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  value={newEndTime}
                  onChange={(e) => setNewEndTime(e.target.value)}
                  className="flex-1 px-3 py-1.5 text-xs bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg outline-none focus:border-indigo-500 font-mono text-slate-900 dark:text-white"
                  required
                />
                {getCurrentPlayerTime && (
                  <button
                    type="button"
                    onClick={handleCaptureEndTime}
                    className="px-2.5 py-1.5 text-[11px] font-medium bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 rounded-lg text-indigo-700 dark:text-indigo-300 shadow-2xs transition"
                    title="Capture current video timestamp"
                  >
                    ⏱ Video Time
                  </button>
                )}
              </div>
            </div>
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">Expected English text:</label>
            <input
              type="text"
              value={newText}
              onChange={(e) => setNewText(e.target.value)}
              placeholder="e.g. Today I want to tell you three stories from my life."
              className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg outline-none focus:border-indigo-500 text-slate-900 dark:text-white"
              required
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">Vietnamese translation (optional):</label>
            <input
              type="text"
              value={newTranslation}
              onChange={(e) => setNewTranslation(e.target.value)}
              placeholder="e.g. Hôm nay tôi muốn kể cho các bạn nghe ba câu chuyện..."
              className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg outline-none focus:border-indigo-500 text-slate-900 dark:text-white"
            />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setShowAddSegmentModal(false)}
              className="px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-lg shadow-xs transition"
            >
              Save Segment
            </button>
          </div>
        </form>
      )}

      {/* Progress Bar */}
      <div className="w-full bg-slate-100 dark:bg-slate-800 h-1.5">
        <div
          className="bg-indigo-600 h-1.5 transition-all duration-300"
          style={{ width: `${((activeSegmentIndex + 1) / totalSentences) * 100}%` }}
        />
      </div>

      {/* Active Segment Typing Studio */}
      <div className="p-4 sm:p-5 space-y-4">
        {/* Audio Prompt & Listen trigger */}
        {(() => {
          const expectedWords = currentSegment ? currentSegment.text.trim().split(/\s+/).filter(Boolean) : []
          const expectedWordCount = expectedWords.length
          const userWords = userInput.trim().split(/\s+/).filter(Boolean)
          const userWordCount = userWords.length

          return (
            <>
              {/* Previous Sentence Context Card (Helps understand & predict current sentence flow) */}
              {previousSegment && (
                <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3 sm:p-3.5 shadow-2xs transition-all space-y-1.5 mb-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-indigo-700 dark:text-indigo-300 uppercase tracking-wide">
                        <Sparkles className="w-3.5 h-3.5 text-indigo-500" />
                        <span>Câu trước đó (Context #{activeSegmentIndex}):</span>
                      </span>
                      {savedProgressMap[previousSegment.id]?.completed && (
                        <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 px-1.5 py-0.2 rounded border border-emerald-200/60 dark:border-emerald-800/60">
                          <Check className="w-2.5 h-2.5" /> Đã nghe
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1">
                      {onPlayPreviousSegment && (
                        <button
                          type="button"
                          onClick={onPlayPreviousSegment}
                          title={`Nghe lại câu trước (#${activeSegmentIndex})`}
                          className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-indigo-300 hover:bg-white dark:hover:bg-slate-700 rounded-lg transition border border-transparent hover:border-slate-200 dark:hover:border-slate-700 cursor-pointer"
                        >
                          <Volume2 className="w-3 h-3 text-indigo-500" />
                          <span className="hidden sm:inline">Nghe câu trước</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setIsPrevContextCollapsed((v) => !v)}
                        className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 rounded-md transition"
                        title={isPrevContextCollapsed ? 'Mở rộng ngữ cảnh' : 'Thu gọn ngữ cảnh'}
                        aria-label="Toggle previous context"
                      >
                        <ChevronRight className={`w-3.5 h-3.5 transition-transform ${isPrevContextCollapsed ? '' : 'rotate-90'}`} />
                      </button>
                    </div>
                  </div>

                  {!isPrevContextCollapsed && (
                    <div className="space-y-1 text-xs animate-fade-in pl-1">
                      <p className="text-slate-800 dark:text-slate-200 font-medium italic select-text leading-relaxed border-l-2 border-indigo-400 dark:border-indigo-500 pl-2.5">
                        &ldquo;{previousSegment.text}&rdquo;
                      </p>
                      {(previousSegment.translation || prevTranslation) && (
                        <p className="text-slate-500 dark:text-slate-400 text-[11px] leading-relaxed pl-2.5">
                          🇻🇳 {previousSegment.translation || prevTranslation}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Sleek Dictation Input Header */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <label
                      htmlFor="dictation-input"
                      className="block text-xs font-bold text-slate-800 dark:text-slate-200"
                    >
                      Your answer:
                    </label>
                    {expectedWordCount > 0 && (
                      <span
                        className={`text-[11px] font-mono font-semibold px-2 py-0.5 rounded-md border ${
                          userWordCount === expectedWordCount
                            ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                            : userWordCount > expectedWordCount
                              ? 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                        }`}
                      >
                        Typed: {userWordCount} / {expectedWordCount} words
                      </span>
                    )}
                    {/* Accessible text for screen readers & tests */}
                    {expectedWordCount > 0 && (
                      <span className="sr-only">
                        This sentence has {expectedWordCount} words.
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {onTogglePlayPause && (
                      <button
                        type="button"
                        onClick={onTogglePlayPause}
                        title={isPlaying ? 'Pause audio' : 'Play current sentence'}
                        className={`px-2.5 py-0.5 text-xs font-semibold rounded-lg border shadow-2xs transition active:scale-95 cursor-pointer flex items-center gap-1 ${
                          isPlaying
                            ? 'bg-indigo-600 hover:bg-indigo-700 text-white border-indigo-600'
                            : 'bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800'
                        }`}
                      >
                        {isPlaying ? (
                          <>
                            <Pause className="w-3 h-3" />
                            <span>Pause</span>
                          </>
                        ) : (
                          <>
                            <Play className="w-3 h-3 fill-current" />
                            <span>Play</span>
                          </>
                        )}
                      </button>
                    )}

                    {onTogglePhoneCallMode && (
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={onTogglePhoneCallMode}
                          aria-pressed={isPhoneCallMode}
                          title={`Phone Mode (${(PHONE_MODE_PRESETS[phoneCallLevel] || PHONE_MODE_PRESETS[1]).label})`}
                          className={`px-2 py-0.5 text-xs font-semibold rounded-lg border shadow-2xs transition active:scale-95 cursor-pointer flex items-center gap-1 ${
                            isPhoneCallMode
                              ? 'bg-amber-500 hover:bg-amber-600 text-white border-amber-500'
                              : 'bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                          }`}
                        >
                          {isPhoneCallMode ? (
                            <PhoneCall className="w-3 h-3" />
                          ) : (
                            <Phone className="w-3 h-3 text-slate-500 dark:text-slate-400" />
                          )}
                          <span>Phone</span>
                        </button>

                        {isPhoneCallMode && onChangePhoneCallLevel && (
                          <div
                            role="group"
                            aria-label="Quick Phone Mode level"
                            className="inline-flex items-center bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 rounded-lg p-0.5"
                          >
                            {([1, 2, 3] as PhoneCallLevel[]).map((lv) => (
                              <button
                                key={lv}
                                type="button"
                                onClick={() => onChangePhoneCallLevel(lv)}
                                aria-pressed={phoneCallLevel === lv}
                                title={PHONE_MODE_PRESETS[lv].label}
                                className={`px-1.5 py-0.2 text-[10px] font-bold rounded transition cursor-pointer ${
                                  phoneCallLevel === lv
                                    ? 'bg-amber-600 text-white'
                                    : 'text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/50'
                                }`}
                              >
                                {lv}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {onChangeAccent && (
                      <div
                        role="group"
                        aria-label="Quick voice accent selector"
                        className="inline-flex items-center bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg p-0.5"
                      >
                        {(
                          [
                            { value: 'en-GB', label: 'UK', title: 'Giọng Anh-Anh (UK — mặc định)' },
                            { value: 'en-US', label: 'US', title: 'Giọng Anh-Mỹ (US)' },
                            { value: 'en-AU', label: 'AU', title: 'Giọng Anh-Úc (AU)' },
                          ] as { value: VoiceAccent; label: string; title: string }[]
                        ).map((opt) => (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => onChangeAccent(opt.value)}
                            aria-pressed={voiceAccent === opt.value}
                            title={opt.title}
                            className={`px-1.5 py-0.2 text-[10px] font-bold rounded transition cursor-pointer ${
                              voiceAccent === opt.value
                                ? 'bg-indigo-600 text-white shadow-2xs'
                                : 'text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-700'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    )}

                    {onToggleLoop && (
                      <button
                        type="button"
                        onClick={onToggleLoop}
                        title={isLooping ? 'Disable sentence loop (Alt + L)' : 'Enable sentence loop (Alt + L)'}
                        className={`px-2 py-0.5 text-xs font-semibold rounded-lg border shadow-2xs transition active:scale-95 cursor-pointer flex items-center gap-1 ${
                          isLooping
                            ? 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-600'
                            : 'bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                        }`}
                      >
                        <Repeat className={`w-3 h-3 ${isLooping ? 'text-white' : 'text-slate-500 dark:text-slate-400'}`} />
                        <span>Loop{isLooping ? ': On' : ''}</span>
                      </button>
                    )}

                    <span className="text-[11px] text-slate-400 dark:text-slate-500 font-mono hidden sm:inline-flex items-center gap-1.5 ml-1">
                      <span>Enter ↵ Check</span>
                    </span>
                  </div>
                </div>

                <div className="relative">
                  <textarea
                    id="dictation-input"
                    ref={textareaRef}
                    rows={3}
                    value={userInput}
                    onChange={(e) => setUserInput(e.target.value)}
                    onKeyDown={handleKeyDown}
                    placeholder={`Type what you hear (${expectedWordCount} words)... (Press Enter to check answer)`}
                    className="w-full p-4 text-base sm:text-lg font-medium bg-white dark:bg-slate-950 border-2 border-slate-200 dark:border-slate-700/80 rounded-2xl focus:border-indigo-600 dark:focus:border-indigo-400 focus:ring-4 focus:ring-indigo-500/10 dark:focus:ring-indigo-400/20 transition outline-none text-slate-900 dark:text-white leading-relaxed disabled:bg-slate-100 dark:disabled:bg-slate-900 placeholder-slate-400 dark:placeholder-slate-500 tracking-wide"
                  />
                  {userInput.trim() && (
                    <span className="absolute bottom-2.5 right-3 text-[11px] text-slate-400 dark:text-slate-500 font-mono">
                      {userWordCount} / {expectedWordCount} words
                    </span>
                  )}
                </div>
              </div>
            </>
          )
        })()}

        {/* Action Buttons Row */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex items-center gap-2">
            {/* Submit / Check Answer */}
            <button
              type="button"
              onClick={handleCheckAnswer}
              disabled={!userInput.trim()}
              className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 dark:disabled:bg-slate-800 text-white text-xs sm:text-sm font-semibold rounded-xl shadow-xs transition active:scale-98 flex items-center gap-1.5 cursor-pointer disabled:cursor-not-allowed focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:outline-none"
            >
              <Check className="w-4 h-4" />
              <span>Check Answer</span>
            </button>

            {/* Retry button */}
            <button
              type="button"
              onClick={handleRetry}
              disabled={!userInput && !scoreResult}
              className="px-3 py-2 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-40 text-slate-700 dark:text-slate-300 text-xs sm:text-sm font-medium rounded-xl border border-slate-200 dark:border-slate-700 transition flex items-center gap-1.5 cursor-pointer disabled:cursor-not-allowed shadow-2xs focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:outline-none"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Retry</span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            {/* Show / Hide Expected Answer */}
            <button
              type="button"
              onClick={handleToggleReveal}
              className="px-3 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 text-xs sm:text-sm font-medium rounded-xl transition flex items-center gap-1.5 cursor-pointer focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:outline-none"
            >
              {isRevealed ? (
                <>
                  <EyeOff className="w-3.5 h-3.5" /> Hide Answer
                </>
              ) : (
                <>
                  <Eye className="w-3.5 h-3.5" /> Show Answer
                </>
              )}
            </button>
          </div>
        </div>

        {/* Revealed Expected Transcript Box */}
        {isRevealed && (
          <div className="p-4 bg-indigo-50/60 dark:bg-indigo-950/40 border border-indigo-200/80 dark:border-indigo-800/80 rounded-xl space-y-2.5 animate-fade-in">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-indigo-900 dark:text-indigo-200 uppercase tracking-wider flex items-center gap-1">
                  <Sparkles className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" /> Official Transcript:
                </span>
                {precedingSplitPrefix && (
                  <span
                    className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-indigo-100/90 dark:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200/70 dark:border-indigo-700/60"
                    title="Chữ mờ là phần câu trước đó được nối để dịch trọn nghĩa (không tính khi chấm điểm)"
                  >
                    + Ngữ cảnh câu trước (chữ mờ không tính điểm)
                  </span>
                )}
              </div>
              <span className="text-[11px] text-indigo-700 dark:text-indigo-300 font-medium">
                {lesson.transcriptSource}
              </span>
            </div>
            <p className="text-sm font-medium text-slate-900 dark:text-white leading-relaxed select-text">
              {precedingSplitPrefix && (
                <span
                  data-testid="split-sentence-prefix"
                  className="text-slate-500 dark:text-slate-400 font-normal"
                  title="Các từ trước đó do câu bị ngắt giữa chừng (không tính vào điểm chấm)"
                >
                  {precedingSplitPrefix}{' '}
                </span>
              )}
              <span>{currentSegment.text}</span>
            </p>

            {/* Vietnamese Translation */}
            <div className="border-t border-indigo-100 dark:border-indigo-900/60 pt-2 space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-indigo-900 dark:text-indigo-200 uppercase tracking-wide flex items-center gap-1">
                  🇻🇳 Vietnamese Translation:
                </span>
                {isTranslatingSegment && (
                  <span className="text-[11px] text-indigo-600 dark:text-indigo-400 flex items-center gap-1 font-medium">
                    <Loader2 className="w-3 h-3 animate-spin" /> Translating to Vietnamese...
                  </span>
                )}
              </div>
              {segmentTranslation || currentSegment.translation ? (
                <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-300 font-medium leading-relaxed bg-white/80 dark:bg-slate-900/90 p-2.5 rounded-lg border border-indigo-100/80 dark:border-slate-800 shadow-2xs">
                  {segmentTranslation || currentSegment.translation}
                </p>
              ) : isTranslatingSegment ? (
                <p className="text-xs text-indigo-500 dark:text-indigo-400 italic">Loading translation...</p>
              ) : (
                <button
                  type="button"
                  onClick={handleManualTranslateSentence}
                  className="text-xs text-indigo-600 dark:text-indigo-400 hover:text-indigo-800 dark:hover:text-indigo-300 underline font-semibold cursor-pointer"
                >
                  Translate this sentence to Vietnamese
                </button>
              )}
            </div>
          </div>
        )}

        {/* Word-Level Similarity Score & Detailed Results Summary */}
        {scoreResult && (
          <div className="mt-4 bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-2xl p-4 sm:p-5 space-y-4 transition-colors">
            {/* Top Score Banner & Tier */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-700 pb-4">
              <div className="flex items-center gap-3">
                <div
                  className={`w-12 h-12 rounded-2xl flex items-center justify-center font-bold text-base shadow-xs ${scoreResult.score >= 80
                      ? 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                      : scoreResult.score >= 50
                        ? 'bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800'
                        : 'bg-rose-100 dark:bg-rose-950/70 text-rose-800 dark:text-rose-300 border border-rose-200 dark:border-rose-800'
                    }`}
                >
                  <Award className="w-6 h-6" />
                </div>
                <div>
                  <div className="flex items-baseline gap-2">
                    <span className="text-2xl font-black text-slate-900 dark:text-white tracking-tight">
                      {scoreResult.score}%
                    </span>
                    <span className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                      Word Similarity
                    </span>
                    {scoreResult.score >= 80 && (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-[11px] font-bold">
                        Passed
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-700 dark:text-slate-300 font-medium mt-0.5">
                    {scoreResult.feedbackText}
                  </p>
                </div>
              </div>

              {/* Stats badges */}
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="px-2.5 py-1 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800 rounded-lg font-bold shadow-2xs">
                  Correct: {scoreResult.correctCount}
                </span>
                {scoreResult.missingCount > 0 && (
                  <span className="px-2.5 py-1 bg-slate-100 dark:bg-slate-700 text-slate-800 dark:text-slate-200 border border-slate-300 dark:border-slate-600 rounded-lg font-bold shadow-2xs">
                    Missing: {scoreResult.missingCount}
                  </span>
                )}
                {scoreResult.incorrectCount > 0 && (
                  <span className="px-2.5 py-1 bg-rose-50 dark:bg-rose-950/60 text-rose-800 dark:text-rose-300 border border-rose-300 dark:border-rose-800 rounded-lg font-bold shadow-2xs">
                    Incorrect: {scoreResult.incorrectCount}
                  </span>
                )}
                {scoreResult.extraCount > 0 && (
                  <span className="px-2.5 py-1 bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-800 rounded-lg font-bold shadow-2xs">
                    Extra: {scoreResult.extraCount}
                  </span>
                )}
              </div>
            </div>

            {/* Word Alignment Visual Breakdown */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-800 dark:text-slate-200 block">
                  Detailed Word Alignment:
                </span>
                {/* Visual Legend */}
                <div className="flex items-center gap-3 text-[11px] text-slate-600 dark:text-slate-400">
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-emerald-500 inline-block" /> Correct
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-rose-500 inline-block" /> Incorrect
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-slate-400 inline-block" /> Missing
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-amber-500 inline-block" /> Extra
                  </span>
                </div>
              </div>

              <div
                role="region"
                aria-label="Word alignment comparison results"
                className="flex flex-wrap gap-2 items-center bg-white dark:bg-slate-900 p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 min-h-14 shadow-2xs"
              >
                {scoreResult.alignments.map((item) => {
                  if (item.status === 'correct') {
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setSelectedWordToBookmark(item.expectedWord || '')}
                        title="Correct word! Click to save to vocabulary"
                        aria-label={`Correct word: ${item.expectedWord}`}
                        className="px-2.5 py-1 bg-emerald-50 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800 rounded-lg text-xs font-semibold hover:bg-emerald-100 dark:hover:bg-emerald-900/60 transition cursor-pointer shadow-2xs focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:outline-none"
                      >
                        {item.expectedWord}
                      </button>
                    )
                  }
                  if (item.status === 'incorrect') {
                    return (
                      <span
                        key={item.id}
                        aria-label={`Incorrect word: ${item.userWord}, expected: ${item.expectedWord}`}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-rose-50 dark:bg-rose-950/70 border border-rose-300 dark:border-rose-800 rounded-lg text-xs shadow-2xs"
                      >
                        <span className="line-through text-rose-600 dark:text-rose-400 font-medium">
                          {item.userWord}
                        </span>
                        <span className="text-slate-400 dark:text-slate-500">→</span>
                        <button
                          type="button"
                          onClick={() => setSelectedWordToBookmark(item.expectedWord || '')}
                          title="Expected word. Click to save to vocabulary"
                          className="font-bold text-rose-900 dark:text-rose-200 underline hover:text-indigo-700 dark:hover:text-indigo-300 cursor-pointer focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:outline-none"
                        >
                          {item.expectedWord}
                        </button>
                      </span>
                    )
                  }
                  if (item.status === 'missing') {
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setSelectedWordToBookmark(item.expectedWord || '')}
                        title="Missing word. Click to save to vocabulary"
                        aria-label={`Missing word: ${item.expectedWord}`}
                        className="px-2.5 py-1 border border-dashed border-slate-400 dark:border-slate-600 text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/80 rounded-lg text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-700 transition cursor-pointer shadow-2xs focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:outline-none"
                      >
                        [+ {item.expectedWord}]
                      </button>
                    )
                  }
                  if (item.status === 'extra') {
                    return (
                      <span
                        key={item.id}
                        title="Extra word"
                        aria-label={`Extra word: ${item.userWord}`}
                        className="px-2.5 py-1 bg-amber-50 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-800 line-through rounded-lg text-xs font-medium shadow-2xs"
                      >
                        {item.userWord}
                      </span>
                    )
                  }
                  return null
                })}
              </div>

              {/* Word Bookmark helper banner with word translation, video example sentence, and translated sentence */}
              {selectedWordToBookmark && (
                <div className="p-3.5 bg-gradient-to-r from-indigo-50 dark:from-indigo-950/60 via-white dark:via-slate-900 to-indigo-50/60 dark:to-indigo-950/40 border border-indigo-200 dark:border-indigo-800 rounded-xl text-xs space-y-2.5 shadow-2xs animate-fade-in">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-indigo-100 dark:border-indigo-800/80 pb-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <BookmarkPlus className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                      <span className="font-bold text-slate-900 dark:text-white text-sm">
                        &quot;{cleanWord(selectedWordToBookmark)}&quot;
                      </span>
                      {isTranslatingVocab && !wordTranslation ? (
                        <span className="text-[11px] text-indigo-600 dark:text-indigo-400 flex items-center gap-1 font-medium">
                          <Loader2 className="w-3 h-3 animate-spin" /> Đang dịch theo ngữ cảnh...
                        </span>
                      ) : wordTranslation ? (
                        <span className="px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 font-semibold text-xs">
                          Anh - Việt: {wordTranslation}
                        </span>
                      ) : null}
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setSelectedWordToBookmark(null)}
                        className="text-xs text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 px-2 py-1"
                      >
                        Close
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSaveWord(selectedWordToBookmark)}
                        className="px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg font-bold text-xs shadow-2xs transition cursor-pointer flex items-center gap-1.5 active:scale-95"
                      >
                        <BookmarkPlus className="w-3.5 h-3.5" />
                        <span>Save to Vocabulary</span>
                      </button>
                    </div>
                  </div>

                  {wordEnglishDef && (
                    <div className="px-2.5 py-1.5 bg-indigo-50/70 dark:bg-indigo-950/40 text-indigo-950 dark:text-indigo-200 border border-indigo-200/70 dark:border-indigo-800/70 rounded-lg text-xs">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400 mr-1.5">
                        Anh - Anh:
                      </span>
                      <span>{wordEnglishDef}</span>
                    </div>
                  )}

                  {/* Video context example sentence and its translation */}
                  <div className="bg-slate-50/80 dark:bg-slate-800/80 p-2.5 rounded-lg border border-slate-200/70 dark:border-slate-700 space-y-1 text-slate-700 dark:text-slate-300">
                    <div className="flex items-start gap-1.5">
                      <span className="font-bold text-indigo-900 dark:text-indigo-300 text-[10px] uppercase shrink-0 mt-0.5">
                        Context from video:
                      </span>
                      <span className="font-medium text-slate-900 dark:text-white italic">
                        &quot;{currentSegment.text}&quot;
                      </span>
                    </div>
                    <div className="flex items-start gap-1.5 text-slate-600 dark:text-slate-400">
                      <span className="font-bold text-emerald-900 dark:text-emerald-300 text-[10px] uppercase shrink-0 mt-0.5">
                        Sentence meaning:
                      </span>
                      {isTranslatingVocab && !contextTranslation ? (
                        <span className="text-slate-400 dark:text-slate-500 italic flex items-center gap-1">
                          <Loader2 className="w-3 h-3 animate-spin" /> Translating example sentence...
                        </span>
                      ) : (
                        <span className="font-normal italic">
                          &quot;{contextTranslation || segmentTranslation || currentSegment.translation || 'No translation available'}&quot;
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {bookmarkSuccess && (
                <p className="text-xs text-emerald-600 dark:text-emerald-400 font-semibold flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Saved to Vocabulary!
                </p>
              )}
            </div>

            {/* Results Summary Action Workflow: Retry & Next Sentence */}
            <div className="pt-2 border-t border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleRetry}
                  className="px-4 py-2 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs sm:text-sm font-semibold rounded-xl border border-slate-300 dark:border-slate-700 shadow-2xs transition active:scale-95 flex items-center gap-2 cursor-pointer focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:outline-none"
                >
                  <RotateCcw className="w-4 h-4 text-slate-600 dark:text-slate-400" />
                  <span>Retry Sentence</span>
                </button>

                <button
                  type="button"
                  onClick={onReplaySegment}
                  className="px-3 py-2 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-indigo-700 dark:text-indigo-300 text-xs sm:text-sm font-medium rounded-xl border border-indigo-200 dark:border-indigo-800 transition flex items-center gap-1.5 cursor-pointer shadow-2xs focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:outline-none"
                  title="Replay audio segment to compare"
                >
                  <Volume2 className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                  <span>Replay to Compare</span>
                </button>
              </div>

              {activeSegmentIndex < totalSentences - 1 ? (
                <button
                  type="button"
                  onClick={handleNext}
                  disabled={activeSegmentIndex >= maxUnlocked}
                  title={
                    activeSegmentIndex >= maxUnlocked
                      ? "Chỉ được nghe theo tuần tự - Đạt từ 80% hoặc xem đáp án để mở khóa câu kế tiếp"
                      : "Next Sentence"
                  }
                  className={`px-5 py-2.5 text-xs sm:text-sm font-bold rounded-xl shadow-md transition active:scale-95 flex items-center gap-2 focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:outline-none ${
                    activeSegmentIndex >= maxUnlocked
                      ? 'bg-slate-200 dark:bg-slate-800 text-slate-500 dark:text-slate-400 cursor-not-allowed opacity-60 shadow-none'
                      : scoreResult.score >= 80
                        ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-emerald-500/20 cursor-pointer'
                        : 'bg-indigo-600 hover:bg-indigo-700 text-white shadow-indigo-500/20 cursor-pointer'
                  }`}
                >
                  {activeSegmentIndex >= maxUnlocked ? (
                    <>
                      <Lock className="w-4 h-4 text-slate-500" />
                      <span>Hoàn thành câu để tiếp tục</span>
                    </>
                  ) : (
                    <>
                      <span>Next Sentence</span>
                      <ArrowRight className="w-4 h-4" />
                      <kbd className="hidden sm:inline px-1.5 py-0.5 text-[10px] font-mono bg-black/20 text-white rounded">Enter ➔</kbd>
                    </>
                  )}
                </button>
              ) : (
                lessonDone && (
                  <div className="flex flex-wrap items-center gap-2">
                    {onPlayFullLesson && (
                      <button
                        type="button"
                        onClick={onPlayFullLesson}
                        aria-pressed={isPlayingFullLesson}
                        className={`px-4 py-2.5 text-white text-xs sm:text-sm font-bold rounded-xl shadow-md transition active:scale-95 flex items-center gap-2 cursor-pointer focus-visible:ring-2 focus-visible:outline-none ${
                          isPlayingFullLesson
                            ? 'bg-rose-600 hover:bg-rose-700 shadow-rose-500/20 focus-visible:ring-rose-500'
                            : 'bg-indigo-600 hover:bg-indigo-700 shadow-indigo-500/20 focus-visible:ring-indigo-500'
                        }`}
                      >
                        {isPlayingFullLesson ? (
                          <>
                            <Square className="w-4 h-4 fill-current" />
                            <span>Dừng nghe full</span>
                          </>
                        ) : (
                          <>
                            <Play className="w-4 h-4 fill-current" />
                            <span>Nghe full bài (1 lần)</span>
                          </>
                        )}
                      </button>
                    )}
                    {onJumpToFullTranscript && (
                      <button
                        type="button"
                        onClick={onJumpToFullTranscript}
                        className="px-4 py-2.5 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-xs sm:text-sm font-bold rounded-xl shadow-xs transition active:scale-95 flex items-center gap-2 cursor-pointer focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:outline-none"
                      >
                        <FileText className="w-4 h-4" />
                        <span>Xem Full Transcript</span>
                      </button>
                    )}
                    {onNextLesson && (
                      <button
                        type="button"
                        onClick={onNextLesson}
                        title={
                          nextLessonTitle
                            ? `Chuyển nhanh sang bài cùng level: ${nextLessonTitle}`
                            : 'Chuyển nhanh sang bài tiếp theo cùng level'
                        }
                        className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-bold rounded-xl shadow-md shadow-emerald-500/20 transition active:scale-95 flex items-center gap-2 cursor-pointer focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:outline-none"
                      >
                        <span>Bài tiếp theo</span>
                        <ArrowRight className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                )
              )}
            </div>

            {/* Non-pronunciation disclaimer */}
            <div className="flex items-start gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 pt-1">
              <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-slate-400 dark:text-slate-500" />
              <span>
                Word similarity score reflects typing accuracy; it does not measure or evaluate pronunciation.
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Transcript Import Modal */}
      {showTranscriptImportModal && (
        <TranscriptImportModal
          isOpen={showTranscriptImportModal}
          onClose={() => setShowTranscriptImportModal(false)}
          videoId={lesson.videoId}
          lessonTitle={lesson.title}
          onSaveTranscript={(segments, sourceName) => {
            if (onImportTranscript) {
              onImportTranscript(segments, sourceName)
            }
          }}
        />
      )}
    </div>
  )
}
