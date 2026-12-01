import type {
  StudyPreferences,
  UserLessonProgress,
  UserSentenceProgress,
  VocabularyItem,
  VocabularyReviewLog,
  YouTubeVideo,
  SentenceSegment,
  StreakData,
} from '../../types'
import { apiClient } from '../api/client'
import {
  createInitialStreak,
  evaluateStreakStatus,
  mergeStreakData,
  recordSegmentCompleted,
} from '../streak/streakManager'
import { normalizeSentenceBoundaries } from '../transcript/sentenceNormalizer.ts'
import {
  DEFAULT_B1_B2_AUDIO_LESSONS,
  RETIRED_PRESET_AUDIO_IDS,
} from '../../data/defaultAudioLessons'

export const isTestEnvironment = (): boolean =>
  Boolean(
    (typeof import.meta !== 'undefined' &&
      ((import.meta as unknown as { env?: { VITEST?: unknown; MODE?: string } }).env?.VITEST ||
        (import.meta as unknown as { env?: { MODE?: string } }).env?.MODE === 'test')) ||
      (globalThis as { process?: { env?: { VITEST?: unknown } } }).process?.env?.VITEST
  )

const STORAGE_KEYS = {
  PREFERENCES: 'listenflow_preferences_v1',
  LESSON_PROGRESS_PREFIX: 'listenflow_progress_',
  ACTIVE_LESSON_ID: 'listenflow_active_lesson_id_v1',
  VIDEOS: 'listenflow_youtube_videos_v2',
  STREAK: 'listenflow_daily_streak_v1',
  DELETED_VIDEOS: 'listenflow_deleted_videos_v1',
}

// In-memory vocabulary storage (100% Cloud-First architecture: Cloudflare D1 is the sole source of truth)
let memoryVocabulary: VocabularyItem[] = []
const memoryDeletedVocab = new Set<string>()

export const DUMMY_TEST_IDS = new Set([
  'abcdefghijk',
  'lesson-test',
  'video-456',
  'vid12345678',
  'video-test-2',
  'video-123',
  'sWGGuVp6DkQ',
  'sWG6uVp6DkQ',
  'video-sWGGuVp6DkQ',
  'video-sWG6uVp6DkQ',
  ...RETIRED_PRESET_AUDIO_IDS,
])

// Automatically purge legacy localStorage keys and dummy test video IDs
if (typeof window !== 'undefined' && window.localStorage) {
  try {
    window.localStorage.removeItem('listenflow_vocabulary_v1')
    window.localStorage.removeItem('listenflow_deleted_vocab_v1')

    const activeId = window.localStorage.getItem(STORAGE_KEYS.ACTIVE_LESSON_ID)
    if (activeId && DUMMY_TEST_IDS.has(activeId)) {
      window.localStorage.removeItem(STORAGE_KEYS.ACTIVE_LESSON_ID)
    }

    const rawVideos = window.localStorage.getItem(STORAGE_KEYS.VIDEOS)
    if (rawVideos) {
      const parsed = JSON.parse(rawVideos)
      if (Array.isArray(parsed)) {
        const cleaned = parsed.filter(
          (v: any) => v && !DUMMY_TEST_IDS.has(v.id) && !DUMMY_TEST_IDS.has(v.videoId)
        )
        if (cleaned.length !== parsed.length) {
          window.localStorage.setItem(STORAGE_KEYS.VIDEOS, JSON.stringify(cleaned))
        }
      }
    }
  } catch {
    // ignore
  }
}

const DEFAULT_PREFERENCES: StudyPreferences = {
  playbackSpeed: 1.0,
  autoReplayCount: 1,
  volume: 100,
  showInstantHint: false,
  isDarkMode: false,
  isBlindListening: false,
  isFocusMode: false,
  showSubtitles: false,
  hasAudioLeadIn: false,
  isPhoneCallMode: true,
  phoneCallLevel: 1,
  isLooping: true,
  ttsAccent: 'en-GB',
}

/**
 * Checks if localStorage is available and functioning
 */
function isLocalStorageAvailable(): boolean {
  try {
    const testKey = '__listenflow_test__'
    window.localStorage.setItem(testKey, testKey)
    window.localStorage.removeItem(testKey)
    return true
  } catch {
    return false
  }
}

/**
 * Safely saves item to localStorage with quota error protection
 */
function safeSetItem(key: string, value: unknown): boolean {
  if (!isLocalStorageAvailable()) return false
  try {
    const serialized = JSON.stringify(value)
    window.localStorage.setItem(key, serialized)
    return true
  } catch (err) {
    console.warn(`[ListenFlow Storage] Failed to write key "${key}":`, err)
    return false
  }
}

/**
 * Safely gets and parses an item from localStorage
 */
function safeGetItem<T>(key: string, validator: (val: unknown) => val is T): T | null {
  if (!isLocalStorageAvailable()) return null
  try {
    const item = window.localStorage.getItem(key)
    if (!item) return null
    const parsed = JSON.parse(item)
    if (validator(parsed)) {
      return parsed
    }
    console.warn(`[ListenFlow Storage] Invalid data schema for key "${key}". Resetting.`)
    return null
  } catch (err) {
    console.warn(`[ListenFlow Storage] Failed to read or parse key "${key}":`, err)
    return null
  }
}

// Type Guards for schema validation
function isStudyPreferences(val: unknown): val is StudyPreferences {
  if (!val || typeof val !== 'object') return false
  const p = val as Partial<StudyPreferences>
  return (
    typeof p.playbackSpeed === 'number' &&
    typeof p.autoReplayCount === 'number' &&
    typeof p.volume === 'number'
  )
}

function isUserLessonProgress(val: unknown): val is UserLessonProgress {
  if (!val || typeof val !== 'object') return false
  const p = val as Partial<UserLessonProgress>
  return (
    typeof p.lessonId === 'string' &&
    typeof p.sentenceProgress === 'object' &&
    p.sentenceProgress !== null &&
    typeof p.updatedAt === 'string'
  )
}

function isYouTubeVideoList(val: unknown): val is YouTubeVideo[] {
  if (!Array.isArray(val)) return false
  return val.every(
    (item) =>
      item &&
      typeof item === 'object' &&
      typeof (item as Partial<YouTubeVideo>).id === 'string' &&
      typeof (item as Partial<YouTubeVideo>).videoId === 'string'
  )
}

function isStreakData(val: unknown): val is StreakData {
  if (!val || typeof val !== 'object') return false
  const s = val as Partial<StreakData>
  return (
    typeof s.currentStreak === 'number' &&
    typeof s.longestStreak === 'number' &&
    Array.isArray(s.freezeUsedDates) &&
    typeof s.totalDaysActive === 'number'
  )
}

// Public Storage API
export const storage = {
  loadPreferences(): StudyPreferences {
    const loaded = safeGetItem(STORAGE_KEYS.PREFERENCES, isStudyPreferences)
    return loaded ? { ...DEFAULT_PREFERENCES, ...loaded } : DEFAULT_PREFERENCES
  },

  savePreferences(prefs: StudyPreferences): void {
    safeSetItem(STORAGE_KEYS.PREFERENCES, prefs)
  },

  loadStreak(): StreakData {
    const loaded = safeGetItem(STORAGE_KEYS.STREAK, isStreakData)
    const raw = loaded || createInitialStreak()
    const evaluated = evaluateStreakStatus(raw, new Date())
    // If evaluated status modified fields (e.g. freeze consumed), persist it
    if (
      evaluated.freezeUsedDates.length !== raw.freezeUsedDates.length ||
      evaluated.currentStreak !== raw.currentStreak ||
      evaluated.lastActiveDate !== raw.lastActiveDate ||
      evaluated.todayCompleted !== raw.todayCompleted
    ) {
      this.saveStreak(evaluated)
    }
    return evaluated
  },

  saveStreak(streak: StreakData): void {
    safeSetItem(STORAGE_KEYS.STREAK, streak)
  },

  recordDailyStreak(): { streak: StreakData; justCompleted: boolean; freezeUsed: boolean } {
    const current = this.loadStreak()
    const result = recordSegmentCompleted(current, new Date())
    this.saveStreak(result.streak)

    // Only notify Cloudflare D1 when today's streak actually advanced (prevents redundant calls per sentence)
    if (result.justCompleted && typeof window !== 'undefined' && typeof fetch === 'function') {
      apiClient.recordStreak().catch(() => { })
    }

    return result
  },

  resetStreak(keepTodayIfCompleted = true): StreakData {
    const current = this.loadStreak()
    const fresh = createInitialStreak()
    const next: StreakData =
      keepTodayIfCompleted && current.todayCompleted
        ? recordSegmentCompleted(fresh, new Date()).streak
        : fresh
    this.saveStreak(next)

    if (typeof window !== 'undefined' && typeof fetch === 'function') {
      apiClient.syncStreak(next, true).catch(() => { })
    }

    return next
  },

  loadLessonProgress(lessonId: string): UserLessonProgress | null {
    return safeGetItem(
      `${STORAGE_KEYS.LESSON_PROGRESS_PREFIX}${lessonId}`,
      isUserLessonProgress
    )
  },

  saveSentenceProgress(
    lessonId: string,
    sentenceProgress: UserSentenceProgress,
    lastSentenceId: string
  ): void {
    const current = this.loadLessonProgress(lessonId) || {
      lessonId,
      sentenceProgress: {},
      lastSentenceId,
      updatedAt: new Date().toISOString(),
    }

    current.sentenceProgress[sentenceProgress.sentenceId] = sentenceProgress
    current.lastSentenceId = lastSentenceId
    current.updatedAt = new Date().toISOString()

    safeSetItem(`${STORAGE_KEYS.LESSON_PROGRESS_PREFIX}${lessonId}`, current)

    // Synchronize to Cloudflare D1 in background
    if (typeof window !== 'undefined' && typeof fetch === 'function') {
      apiClient
        .saveSentenceProgress(lessonId, sentenceProgress.sentenceId, {
          userInput: sentenceProgress.userInput,
          score: sentenceProgress.score,
          isRevealed: sentenceProgress.isRevealed,
          attemptsCount: sentenceProgress.attempts,
          completed: sentenceProgress.completed,
        })
        .catch(() => { })
    }
  },

  loadActiveLessonId(): string | null {
    if (!isLocalStorageAvailable()) return null
    try {
      const id = window.localStorage.getItem(STORAGE_KEYS.ACTIVE_LESSON_ID)
      if (id && DUMMY_TEST_IDS.has(id)) {
        window.localStorage.removeItem(STORAGE_KEYS.ACTIVE_LESSON_ID)
        return null
      }
      return id
    } catch {
      return null
    }
  },

  saveActiveLessonId(lessonId: string): void {
    if (!isLocalStorageAvailable()) return
    try {
      window.localStorage.setItem(STORAGE_KEYS.ACTIVE_LESSON_ID, lessonId)
    } catch {
      // ignore
    }
  },

  loadVocabulary(): VocabularyItem[] {
    return memoryVocabulary
  },

  saveVocabulary(items: VocabularyItem[]): void {
    memoryVocabulary = items
  },

  loadDeletedVocab(): Set<string> {
    return new Set(memoryDeletedVocab)
  },

  addDeletedVocabTombstone(id: string, word?: string): void {
    if (id) memoryDeletedVocab.add(id)
    if (word) memoryDeletedVocab.add(word.trim().toLowerCase())
  },

  removeDeletedVocabTombstone(id: string, word?: string): void {
    if (id) memoryDeletedVocab.delete(id)
    if (word) memoryDeletedVocab.delete(word.trim().toLowerCase())
  },

  clearVocabularyMemory(): void {
    memoryVocabulary = []
    memoryDeletedVocab.clear()
  },

  addVocabulary(item: VocabularyItem): VocabularyItem[] {
    this.removeDeletedVocabTombstone(item.id, item.word)
    const current = this.loadVocabulary()
    // Avoid duplicate words in same lesson
    const filtered = current.filter(
      (v) => !(v.word.toLowerCase() === item.word.toLowerCase() && v.videoId === item.videoId)
    )
    const updated = [item, ...filtered]
    this.saveVocabulary(updated)

    // Save directly to Cloudflare D1
    if (typeof window !== 'undefined' && typeof fetch === 'function') {
      apiClient.saveVocabulary(item).catch(() => { })
    }

    return updated
  },

  updateVocabulary(updatedItem: VocabularyItem, reviewLog?: VocabularyReviewLog): VocabularyItem[] {
    const current = this.loadVocabulary()
    const targetWord = updatedItem.word.trim().toLowerCase()
    const targetVid = (updatedItem.videoId || '').trim()
    const index = current.findIndex(
      (item) =>
        item.id === updatedItem.id ||
        (item.word.trim().toLowerCase() === targetWord &&
          (item.videoId || '').trim() === targetVid)
    )
    let updated: VocabularyItem[]
    if (index >= 0) {
      updated = [...current]
      updated[index] = { ...current[index], ...updatedItem }
    } else {
      updated = [updatedItem, ...current]
    }
    this.saveVocabulary(updated)

    // Save directly to Cloudflare D1 (including FSRS fields and optional review_logs entry)
    if (typeof window !== 'undefined' && typeof fetch === 'function') {
      apiClient.saveVocabulary(updatedItem, reviewLog).catch(() => { })
    }

    return updated
  },

  updateMultipleVocabulary(items: VocabularyItem[]): VocabularyItem[] {
    const current = this.loadVocabulary()
    const idMap = new Map(items.map((it) => [it.id, it]))
    const wordKeyMap = new Map(
      items.map((it) => [
        `${it.word.trim().toLowerCase()}:::${(it.videoId || '').trim()}`,
        it,
      ])
    )
    const updated = current.map((it) => {
      const matchById = idMap.get(it.id)
      if (matchById) return { ...it, ...matchById }
      const matchByWord = wordKeyMap.get(
        `${it.word.trim().toLowerCase()}:::${(it.videoId || '').trim()}`
      )
      if (matchByWord) return { ...it, ...matchByWord }
      return it
    })
    this.saveVocabulary(updated)

    // Save directly to Cloudflare D1
    if (typeof window !== 'undefined' && typeof fetch === 'function') {
      items.forEach((it) => apiClient.saveVocabulary(it).catch(() => { }))
    }

    return updated
  },

  removeVocabulary(id: string): VocabularyItem[] {
    const current = this.loadVocabulary()
    const toDelete = current.find((item) => item.id === id)
    const updated = current.filter((item) => item.id !== id)
    this.saveVocabulary(updated)

    // Save in-memory tombstone for current session
    this.addDeletedVocabTombstone(id, toDelete?.word)

    // Delete directly from Cloudflare D1
    if (typeof window !== 'undefined' && typeof fetch === 'function') {
      apiClient.deleteVocabulary(id).catch(() => { })
      if (toDelete?.word) {
        apiClient.deleteVocabulary(toDelete.word).catch(() => { })
      }
    }

    return updated
  },

  clearAllProgress(): void {
    memoryVocabulary = []
    memoryDeletedVocab.clear()
    if (!isLocalStorageAvailable()) return
    try {
      const keysToRemove: string[] = []
      for (let i = 0; i < window.localStorage.length; i++) {
        const key = window.localStorage.key(i)
        if (key && (key.startsWith('listenflow_') || key.startsWith(STORAGE_KEYS.LESSON_PROGRESS_PREFIX))) {
          keysToRemove.push(key)
        }
      }
      keysToRemove.forEach((k) => window.localStorage.removeItem(k))
    } catch (err) {
      console.warn('Failed to clear storage:', err)
    }
  },

  loadVideos(): YouTubeVideo[] | null {
    const loaded = safeGetItem(STORAGE_KEYS.VIDEOS, isYouTubeVideoList)
    if (!loaded) return null
    return loaded
      .filter((item) => !DUMMY_TEST_IDS.has(item.id) && !DUMMY_TEST_IDS.has(item.videoId))
      .map((item) => ({
        ...item,
        voiceAccent:
          item.voiceAccent ||
          (item.id.startsWith('lesson-audio-itops-') ? 'en-GB' : item.voiceAccent),
        title: item.title || `YouTube: ${item.videoId}`,
        sentences: normalizeSentenceBoundaries(Array.isArray(item.sentences) ? item.sentences : []),
      }))
  },

  saveVideos(videos: YouTubeVideo[]): void {
    safeSetItem(STORAGE_KEYS.VIDEOS, videos)
  },

  addVideo(video: YouTubeVideo): YouTubeVideo[] {
    const current = this.loadVideos() || []
    const existingIndex = current.findIndex(
      (v) => v.id === video.id || v.videoId === video.videoId
    )
    let updated: YouTubeVideo[]
    if (existingIndex >= 0) {
      updated = [...current]
      updated[existingIndex] = { ...current[existingIndex], ...video }
    } else {
      updated = [video, ...current]
    }
    this.saveVideos(updated)

    // Mirror to Cloudflare D1 API in background if online (explicit user add restores if previously deleted)
    const deletedSet = this.loadDeletedVideos()
    if (deletedSet.has(video.id) || deletedSet.has(video.videoId)) {
      deletedSet.delete(video.id)
      deletedSet.delete(video.videoId)
      safeSetItem(STORAGE_KEYS.DELETED_VIDEOS, Array.from(deletedSet))
    }

    if (typeof window !== 'undefined' && typeof fetch === 'function') {
      apiClient
        .createLesson({
          id: video.id,
          videoId: video.videoId,
          title: video.title,
          description: video.description,
          language: video.language,
          level: video.level,
          sentences: video.sentences,
          restore: true,
        })
        .catch(() => { })
    }

    return updated
  },

  loadDeletedVideos(): Set<string> {
    const raw = safeGetItem<string[]>(
      STORAGE_KEYS.DELETED_VIDEOS,
      (val): val is string[] => Array.isArray(val)
    )
    return new Set(Array.isArray(raw) ? raw : [])
  },

  addDeletedVideo(idOrVideoId: string): void {
    if (!idOrVideoId) return
    const current = this.loadDeletedVideos()
    current.add(idOrVideoId)
    safeSetItem(STORAGE_KEYS.DELETED_VIDEOS, Array.from(current))
  },

  deleteVideo(videoIdOrId: string): YouTubeVideo[] {
    const current = this.loadVideos() || []
    const toDelete = current.find(
      (v) => v.id === videoIdOrId || v.videoId === videoIdOrId
    )
    const updated = current.filter(
      (v) => v.id !== videoIdOrId && v.videoId !== videoIdOrId
    )
    this.saveVideos(updated)

    // Tombstone this video so it is never resurrected by syncWithCloud
    this.addDeletedVideo(videoIdOrId)
    if (toDelete?.id) this.addDeletedVideo(toDelete.id)
    if (toDelete?.videoId) this.addDeletedVideo(toDelete.videoId)

    // Mirror to Cloudflare D1 API in background
    if (typeof window !== 'undefined' && typeof fetch === 'function') {
      apiClient.deleteLesson(videoIdOrId).catch(() => { })
      if (toDelete && toDelete.id !== videoIdOrId) {
        apiClient.deleteLesson(toDelete.id).catch(() => { })
      }
    }

    return updated
  },

  updateVideoSegments(videoIdOrId: string, sentences: SentenceSegment[]): YouTubeVideo[] {
    const current = this.loadVideos() || []
    let updatedVideo: YouTubeVideo | undefined
    const updated = current.map((v) => {
      if (v.id === videoIdOrId || v.videoId === videoIdOrId) {
        updatedVideo = { ...v, sentences }
        return updatedVideo
      }
      return v
    })
    this.saveVideos(updated)

    // Mirror to Cloudflare D1 API in background
    if (typeof window !== 'undefined' && typeof fetch === 'function' && updatedVideo) {
      apiClient.addSegments(updatedVideo.id, sentences).catch(() => { })
    }

    return updated
  },

  /**
   * Ensures the 10 preset B1-B2 Text-to-Audio lessons are saved locally and mirrored to D1.
   * When force = false, respects lessons explicitly deleted by the user.
   */
  seedPresetAudioLessons(force = false): YouTubeVideo[] {
    const current = this.loadVideos() || []
    const deletedVideos = this.loadDeletedVideos()
    const existingIds = new Set(current.map((v) => v.id))
    const existingVideoIds = new Set(current.map((v) => v.videoId))

    const toAdd: YouTubeVideo[] = []
    for (const preset of DEFAULT_B1_B2_AUDIO_LESSONS) {
      if (existingIds.has(preset.id) || existingVideoIds.has(preset.videoId)) {
        continue
      }
      if (!force && (deletedVideos.has(preset.id) || deletedVideos.has(preset.videoId))) {
        continue
      }
      if (force && (deletedVideos.has(preset.id) || deletedVideos.has(preset.videoId))) {
        deletedVideos.delete(preset.id)
        deletedVideos.delete(preset.videoId)
        safeSetItem(STORAGE_KEYS.DELETED_VIDEOS, Array.from(deletedVideos))
      }
      toAdd.push(preset)
      if (typeof window !== 'undefined' && typeof fetch === 'function') {
        apiClient
          .createLesson({
            id: preset.id,
            videoId: preset.videoId,
            title: preset.title,
            description: preset.description,
            language: preset.language,
            level: preset.level,
            sentences: preset.sentences,
            restore: force,
          })
          .catch(() => { })
      }
    }

    if (toAdd.length === 0) {
      return current
    }

    const updated = [...current, ...toAdd]
    this.saveVideos(updated)
    return updated
  },

  async syncWithCloud(): Promise<{
    lessonsCount: number
    vocabCount: number
    progressCount: number
  }> {
    if (typeof window === 'undefined' || typeof fetch !== 'function') {
      return { lessonsCount: 0, vocabCount: 0, progressCount: 0 }
    }

    try {
      const [lessonsMeta, cloudVocab] = await Promise.all([
        apiClient.listLessonsWithMeta(),
        apiClient.listVocabulary(),
      ])
      const cloudLessons = lessonsMeta.lessons
      const cloudDeletedIds = lessonsMeta.deletedIds

      const local = this.loadVideos() || []
      const deletedVideos = this.loadDeletedVideos()
      if (cloudDeletedIds.length > 0) {
        let changed = false
        for (const delId of cloudDeletedIds) {
          if (delId && !deletedVideos.has(delId)) {
            deletedVideos.add(delId)
            changed = true
          }
        }
        if (changed) {
          safeSetItem(STORAGE_KEYS.DELETED_VIDEOS, Array.from(deletedVideos))
        }
      }
      const mergedMap = new Map<string, YouTubeVideo>()

      // 1. Seed with cloud lessons (excluding dummy IDs and deleted tombstones)
      for (const cl of cloudLessons) {
        if (
          DUMMY_TEST_IDS.has(cl.id) ||
          DUMMY_TEST_IDS.has(cl.videoId) ||
          deletedVideos.has(cl.id) ||
          deletedVideos.has(cl.videoId)
        ) {
          apiClient.deleteLesson(cl.id).catch(() => { })
          continue
        }
        mergedMap.set(cl.id, {
          ...cl,
          sentences: normalizeSentenceBoundaries(Array.isArray(cl.sentences) ? cl.sentences : []),
        })
      }

      // 2. Merge local lessons, skipping any lesson deleted on this or another device
      for (const l of local) {
        if (deletedVideos.has(l.id) || deletedVideos.has(l.videoId)) {
          continue
        }
        const existing =
          mergedMap.get(l.id) ||
          Array.from(mergedMap.values()).find((x) => x.videoId === l.videoId)

        if (existing) {
          const rawBetterSentences =
            l.sentences && l.sentences.length > (existing.sentences?.length || 0)
              ? l.sentences
              : existing.sentences || []
          const betterSentences = normalizeSentenceBoundaries(rawBetterSentences)
          const betterTitle =
            l.title &&
              !l.title.startsWith('YouTube: ') &&
              !l.title.startsWith('video-') &&
              l.title !== 'Đang tải tiêu đề YouTube...'
              ? l.title
              : existing.title

          const mergedItem: YouTubeVideo = {
            ...existing,
            ...l,
            title: betterTitle,
            sentences: betterSentences,
          }
          mergedMap.set(mergedItem.id, mergedItem)

          // If local had sentences but cloud didn't, push to cloud
          if (l.sentences && l.sentences.length > (existing.sentences?.length || 0)) {
            apiClient
              .createLesson({
                id: mergedItem.id,
                videoId: mergedItem.videoId,
                title: mergedItem.title,
                description: mergedItem.description,
                language: mergedItem.language,
                level: mergedItem.level,
                sentences: betterSentences,
              })
              .catch(() => { })
          }
        } else {
          const normalized: YouTubeVideo = {
            ...l,
            sentences: Array.isArray(l.sentences) ? l.sentences : [],
          }
          mergedMap.set(normalized.id, normalized)
          apiClient
            .createLesson({
              id: normalized.id,
              videoId: normalized.videoId,
              title: normalized.title,
              description: normalized.description,
              language: normalized.language,
              level: normalized.level,
              sentences: normalized.sentences,
            })
            .catch(() => { })
        }
      }

      if (!isTestEnvironment()) {
        for (const preset of DEFAULT_B1_B2_AUDIO_LESSONS) {
          if (
            !mergedMap.has(preset.id) &&
            !Array.from(mergedMap.values()).some((x) => x.videoId === preset.videoId) &&
            !deletedVideos.has(preset.id) &&
            !deletedVideos.has(preset.videoId)
          ) {
            mergedMap.set(preset.id, preset)
            apiClient
              .createLesson({
                id: preset.id,
                videoId: preset.videoId,
                title: preset.title,
                description: preset.description,
                language: preset.language,
                level: preset.level,
                sentences: preset.sentences,
              })
              .catch(() => { })
          }
        }
      }

      const merged = Array.from(mergedMap.values())
      this.saveVideos(merged)

      const localV = this.loadVocabulary() || []
      const deletedTombstones = this.loadDeletedVocab()

      // 1. Filter out any cloud vocabulary that has been deleted locally
      const validCloudVocab = cloudVocab.filter(
        (c) =>
          !deletedTombstones.has(c.id) &&
          !deletedTombstones.has(c.word.trim().toLowerCase())
      )

      // Background cleanup: ensure server deletes any tombstones
      if (deletedTombstones.size > 0) {
        for (const tombstone of deletedTombstones) {
          apiClient.deleteVocabulary(tombstone).catch(() => { })
        }
      }

      // 2. Merge local vocabulary with valid cloud vocabulary
      // A word is logically identified by: word.trim().toLowerCase() + videoId, or by ID
      const getVocabKey = (item: { word: string; videoId?: string }) =>
        `${item.word.trim().toLowerCase()}:::${(item.videoId || '').trim()}`

      const vocabMap = new Map<string, VocabularyItem>()
      const idToKeyMap = new Map<string, string>()

      // Step A: Seed with valid cloud vocabulary (deduplicating any duplicate cloud records)
      for (const c of validCloudVocab) {
        if (!c.word || !c.word.trim()) continue
        const key = getVocabKey(c)
        const existing = vocabMap.get(key)
        if (!existing) {
          vocabMap.set(key, c)
          if (c.id) idToKeyMap.set(c.id, key)
        } else {
          const mergedCloud: VocabularyItem = {
            ...existing,
            ...c,
            meaning: c.meaning || existing.meaning,
            contextSentence: c.contextSentence || existing.contextSentence,
            contextSentenceTranslation:
              c.contextSentenceTranslation || existing.contextSentenceTranslation,
            lessonTitle: c.lessonTitle || existing.lessonTitle,
          }
          vocabMap.set(key, mergedCloud)
          if (c.id) idToKeyMap.set(c.id, key)
        }
      }

      // Step B: Overlay local vocabulary items
      // CRITICAL: Local SRS progress (mastered, dueDate, repetitions, interval, easeFactor, lastReviewedAt)
      // and translations MUST PREVAIL over stripped cloud items so that page refresh never resets review state!
      for (const v of localV) {
        const isDeleted =
          deletedTombstones.has(v.id) ||
          deletedTombstones.has(v.word.trim().toLowerCase())
        if (isDeleted || !v.word || !v.word.trim()) continue

        const key = getVocabKey(v)
        const matchedKey = vocabMap.has(key)
          ? key
          : v.id
            ? idToKeyMap.get(v.id)
            : undefined
        const cloudMatch = matchedKey ? vocabMap.get(matchedKey) : undefined

        if (cloudMatch) {
          // If cloud has newer review timestamp, use cloud FSRS progress, otherwise local wins
          const cloudRevAt = cloudMatch.last_review || cloudMatch.lastReviewedAt || ''
          const localRevAt = v.last_review || v.lastReviewedAt || ''
          const isCloudSrsNewer = Boolean(cloudRevAt && (!localRevAt || cloudRevAt > localRevAt))
          const srsSource = isCloudSrsNewer ? cloudMatch : v
          const fallbackSrs = isCloudSrsNewer ? v : cloudMatch

          const targetKey = matchedKey || key
          const mergedItem: VocabularyItem = {
            ...cloudMatch,
            ...v,
            meaning: v.meaning || cloudMatch.meaning || '',
            englishDefinition: v.englishDefinition || cloudMatch.englishDefinition || undefined,
            contextSentence: v.contextSentence || cloudMatch.contextSentence || '',
            contextSentenceTranslation:
              v.contextSentenceTranslation || cloudMatch.contextSentenceTranslation,
            lessonTitle: v.lessonTitle || cloudMatch.lessonTitle || '',
            videoId: v.videoId || cloudMatch.videoId || '',
            id: v.id || cloudMatch.id,
            savedAt: v.savedAt || cloudMatch.savedAt || new Date().toISOString(),

            // STRICT FSRS SYNC: Whichever device had the most recent review takes precedence
            mastered: srsSource.mastered ?? fallbackSrs.mastered ?? false,
            interval: srsSource.interval ?? fallbackSrs.interval,
            easeFactor: srsSource.easeFactor ?? fallbackSrs.easeFactor,
            repetitions: srsSource.repetitions ?? fallbackSrs.repetitions,
            dueDate: srsSource.dueDate || fallbackSrs.dueDate,
            lastReviewedAt: srsSource.lastReviewedAt || fallbackSrs.lastReviewedAt,
            due: srsSource.due || fallbackSrs.due,
            stability: srsSource.stability ?? fallbackSrs.stability,
            difficulty: srsSource.difficulty ?? fallbackSrs.difficulty,
            elapsed_days: srsSource.elapsed_days ?? fallbackSrs.elapsed_days,
            scheduled_days: srsSource.scheduled_days ?? fallbackSrs.scheduled_days,
            reps: srsSource.reps ?? fallbackSrs.reps,
            lapses: srsSource.lapses ?? fallbackSrs.lapses,
            learning_steps: srsSource.learning_steps ?? fallbackSrs.learning_steps,
            state: srsSource.state ?? fallbackSrs.state,
            last_review: srsSource.last_review ?? fallbackSrs.last_review,
          }
          vocabMap.set(targetKey, mergedItem)

          // If local has progress or differences that need to be uploaded to cloud
          const isDifferentFromCloud =
            (mergedItem.due || '') !== (cloudMatch.due || '') ||
            (mergedItem.dueDate || '') !== (cloudMatch.dueDate || '') ||
            Boolean(mergedItem.mastered) !== Boolean(cloudMatch.mastered) ||
            (mergedItem.scheduled_days ?? mergedItem.interval ?? 0) !==
              (cloudMatch.scheduled_days ?? cloudMatch.interval ?? 0) ||
            (mergedItem.reps ?? mergedItem.repetitions ?? 0) !==
              (cloudMatch.reps ?? cloudMatch.repetitions ?? 0) ||
            (mergedItem.state ?? 0) !== (cloudMatch.state ?? 0) ||
            (mergedItem.last_review || mergedItem.lastReviewedAt || '') !== cloudRevAt

          if (!isCloudSrsNewer && (isDifferentFromCloud || Boolean(localRevAt))) {
            apiClient.saveVocabulary(mergedItem).catch(() => { })
          }
        } else {
          // Word exists locally but not in cloud: keep it and sync to cloud
          vocabMap.set(key, v)
          if (v.id) idToKeyMap.set(v.id, key)
          apiClient.saveVocabulary(v).catch(() => { })
        }
      }

      const mergedV = Array.from(vocabMap.values())
      this.saveVocabulary(mergedV)

      // Sync progress across lessons
      let progressCount = 0
      for (const l of merged) {
        // Upload local progress to cloud
        const localProg = this.loadLessonProgress(l.id)
        if (localProg?.sentenceProgress) {
          for (const [segId, sp] of Object.entries(localProg.sentenceProgress)) {
            apiClient
              .saveSentenceProgress(l.id, segId, {
                userInput: sp.userInput,
                score: sp.score,
                isRevealed: sp.isRevealed,
                attemptsCount: sp.attempts,
                completed: sp.completed,
              })
              .catch(() => { })
            progressCount++
          }
        }

        // Fetch cloud progress and merge
        const cloudProg = await apiClient.getLessonProgress(l.id)
        if (cloudProg?.sentenceProgress && Object.keys(cloudProg.sentenceProgress).length > 0) {
          const current = this.loadLessonProgress(l.id) || {
            lessonId: l.id,
            sentenceProgress: {},
            lastSentenceId: cloudProg.lastSentenceId,
            updatedAt: new Date().toISOString(),
          }
          current.sentenceProgress = {
            ...cloudProg.sentenceProgress,
            ...current.sentenceProgress,
          }
          safeSetItem(`${STORAGE_KEYS.LESSON_PROGRESS_PREFIX}${l.id}`, current)
          progressCount += Object.keys(cloudProg.sentenceProgress).length
        }
      }

      // Sync Daily Streak with cloud (preserving the latest lastActiveDate to avoid same-day double-counting)
      try {
        const cloudStreak = await apiClient.getStreak()
        if (cloudStreak) {
          const localStreak = this.loadStreak()
          const evaluated = mergeStreakData(localStreak, cloudStreak, new Date())
          this.saveStreak(evaluated)
          apiClient.syncStreak(evaluated).catch(() => { })
        }
      } catch {
        // ignore streak sync errors
      }

      return {
        lessonsCount: merged.length,
        vocabCount: mergedV.length,
        progressCount,
      }
    } catch {
      return { lessonsCount: 0, vocabCount: 0, progressCount: 0 }
    }
  },
}
