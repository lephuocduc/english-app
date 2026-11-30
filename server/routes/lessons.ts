import { Hono } from 'hono'
import { z } from 'zod'
import type { Env, Variables } from '../types'

export const lessonsRouter = new Hono<{ Bindings: Env; Variables: Variables }>()

const sentenceSchema = z.object({
  id: z.string().optional(),
  startTime: z.number().min(0, 'Start time must be non-negative'),
  endTime: z.number().min(0, 'End time must be non-negative'),
  text: z.string().min(1, 'Sentence text is required').trim(),
  translation: z.string().optional(),
  hint: z.string().optional(),
}).refine((data) => data.endTime >= data.startTime, {
  message: 'End time must be greater than or equal to start time',
  path: ['endTime'],
})

const createLessonSchema = z.object({
  id: z.string().optional(),
  videoId: z.string().min(1, 'YouTube Video ID is required').max(32).trim(),
  title: z.string().min(1, 'Title is required').max(200).trim(),
  description: z.string().max(1000).optional().default(''),
  language: z.string().max(10).default('en'),
  level: z.enum(['Beginner', 'Intermediate', 'Advanced']).default('Intermediate'),
  sentences: z.array(sentenceSchema).optional().default([]),
  restore: z.boolean().optional().default(false),
})

const updateLessonSchema = z.object({
  title: z.string().min(1).max(200).trim().optional(),
  description: z.string().max(1000).optional(),
  language: z.string().max(10).optional(),
  level: z.enum(['Beginner', 'Intermediate', 'Advanced']).optional(),
})

interface LessonRow {
  id: string
  user_id: string
  video_id: string
  title: string
  description: string | null
  language: string
  level: string | null
  created_at: string
  updated_at: string
}

interface SegmentRow {
  id: string
  lesson_id: string
  user_id: string
  start_time: number
  end_time: number
  text: string
  translation: string | null
  hint: string | null
  sequence_order: number
}

// GET / - List all lessons belonging to the authenticated user
lessonsRouter.get('/', async (c) => {
  const userId = c.get('userId')
  const db = c.env.DB

  try {
    const { results } = await db
      .prepare(
        `SELECT id, video_id as videoId, title, description, language, level, created_at as createdAt, updated_at as updatedAt 
         FROM lessons 
         WHERE user_id = ? 
         ORDER BY updated_at DESC`
      )
      .bind(userId)
      .all<LessonRow>()

    const { results: deletedRows } = await db
      .prepare('SELECT lesson_id as lessonId, video_id as videoId FROM deleted_lessons WHERE user_id = ?')
      .bind(userId)
      .all<{ lessonId: string; videoId: string | null }>()

    const deletedIdSet = new Set<string>()
    for (const row of deletedRows || []) {
      if (row.lessonId) deletedIdSet.add(row.lessonId)
      if (row.videoId) deletedIdSet.add(row.videoId)
    }
    const deletedIds = Array.from(deletedIdSet)

    const lessonRows = results || []
    if (lessonRows.length === 0) {
      return c.json({
        success: true,
        data: [],
        deletedIds,
      })
    }

    // Fetch all segments for this user's lessons to return full Lesson objects
    const { results: segments } = await db
      .prepare(
        `SELECT id, lesson_id as lessonId, start_time as startTime, end_time as endTime, text, translation, hint 
         FROM transcript_segments 
         WHERE user_id = ? 
         ORDER BY sequence_order ASC, start_time ASC`
      )
      .bind(userId)
      .all<SegmentRow & { lessonId: string }>()

    const segmentsByLesson: Record<string, {
      id: string
      startTime: number
      endTime: number
      text: string
      translation?: string
      hint?: string
    }[]> = {}

    for (const s of (segments || [])) {
      if (!segmentsByLesson[s.lessonId]) {
        segmentsByLesson[s.lessonId] = []
      }
      segmentsByLesson[s.lessonId].push({
        id: s.id,
        startTime: s.startTime !== undefined ? s.startTime : (s as unknown as { start_time: number }).start_time,
        endTime: s.endTime !== undefined ? s.endTime : (s as unknown as { end_time: number }).end_time,
        text: s.text,
        translation: s.translation || undefined,
        hint: s.hint || undefined,
      })
    }

    const data = lessonRows.map((lesson) => ({
      id: lesson.id,
      videoId: (lesson as unknown as { videoId?: string; video_id?: string }).videoId || (lesson as unknown as { video_id?: string }).video_id || '',
      title: lesson.title,
      description: lesson.description || '',
      language: lesson.language,
      level: lesson.level || 'Intermediate',
      createdAt: (lesson as unknown as { createdAt?: string; created_at?: string }).createdAt || (lesson as unknown as { created_at?: string }).created_at || '',
      updatedAt: (lesson as unknown as { updatedAt?: string; updated_at?: string }).updatedAt || (lesson as unknown as { updated_at?: string }).updated_at || '',
      sentences: segmentsByLesson[lesson.id] || [],
    }))

    return c.json({
      success: true,
      data,
      deletedIds,
    })
  } catch (err) {
    console.error('[API lessons:list error]', err)
    return c.json({ success: false, error: 'Failed to retrieve lessons' }, 500)
  }
})

// GET /:id - Get a specific lesson by ID (with ownership check)
lessonsRouter.get('/:id', async (c) => {
  const userId = c.get('userId')
  const lessonId = c.req.param('id')
  const db = c.env.DB

  try {
    // 1. Fetch lesson
    const lesson = await db
      .prepare(
        `SELECT id, user_id, video_id as videoId, title, description, language, level, created_at as createdAt, updated_at as updatedAt 
         FROM lessons 
         WHERE id = ?`
      )
      .bind(lessonId)
      .first<LessonRow>()

    if (!lesson) {
      return c.json({ success: false, error: 'Lesson not found' }, 404)
    }

    // Ownership check: ensure lesson belongs to authenticated user
    if (lesson.user_id !== userId) {
      return c.json({ success: false, error: 'Forbidden: You do not have permission to access this lesson' }, 403)
    }

    // 2. Fetch associated transcript segments
    const { results: segments } = await db
      .prepare(
        `SELECT id, start_time as startTime, end_time as endTime, text, translation, hint 
         FROM transcript_segments 
         WHERE lesson_id = ? AND user_id = ? 
         ORDER BY sequence_order ASC, start_time ASC`
      )
      .bind(lessonId, userId)
      .all<SegmentRow>()

    return c.json({
      success: true,
      data: {
        id: lesson.id,
        videoId: lesson.video_id || (lesson as unknown as { videoId: string }).videoId,
        title: lesson.title,
        description: lesson.description || '',
        language: lesson.language,
        level: lesson.level || 'Intermediate',
        createdAt: lesson.created_at || (lesson as unknown as { createdAt: string }).createdAt,
        updatedAt: lesson.updated_at || (lesson as unknown as { updatedAt: string }).updatedAt,
        sentences: (segments || []).map((s) => ({
          id: s.id,
          startTime: s.start_time !== undefined ? s.start_time : (s as unknown as { startTime: number }).startTime,
          endTime: s.end_time !== undefined ? s.end_time : (s as unknown as { endTime: number }).endTime,
          text: s.text,
          translation: s.translation || undefined,
          hint: s.hint || undefined,
        })),
      },
    })
  } catch (err) {
    console.error('[API lessons:get error]', err)
    return c.json({ success: false, error: 'Failed to retrieve lesson' }, 500)
  }
})

// POST / - Create a new saved lesson
lessonsRouter.post('/', async (c) => {
  const userId = c.get('userId')
  const db = c.env.DB

  let body: unknown
  try {
    body = await c.req.json()
  } catch {
    return c.json({ success: false, error: 'Invalid JSON request body' }, 400)
  }

  const parseResult = createLessonSchema.safeParse(body)
  if (!parseResult.success) {
    return c.json(
      {
        success: false,
        error: 'Validation failed',
        details: parseResult.error.flatten(),
      },
      400
    )
  }

  const data = parseResult.data
  const lessonId = data.id || `lesson-${crypto.randomUUID()}`

  try {
    // Prevent stale devices from resurrecting a lesson deleted on another device unless restore=true
    if (data.restore) {
      await db
        .prepare('DELETE FROM deleted_lessons WHERE user_id = ? AND (lesson_id = ? OR video_id = ?)')
        .bind(userId, lessonId, data.videoId)
        .run()
    } else {
      const tombstone = await db
        .prepare(
          'SELECT lesson_id FROM deleted_lessons WHERE user_id = ? AND (lesson_id = ? OR video_id = ?) LIMIT 1'
        )
        .bind(userId, lessonId, data.videoId)
        .first<{ lesson_id: string }>()
      if (tombstone) {
        return c.json(
          {
            success: true,
            skippedDeleted: true,
            data: {
              id: lessonId,
              videoId: data.videoId,
              title: data.title,
              description: data.description,
              language: data.language,
              level: data.level,
              sentenceCount: 0,
            },
          },
          200
        )
      }
    }

    // Parameterized query to insert or update lesson (idempotent upsert)
    await db
      .prepare(
        `INSERT INTO lessons (id, user_id, video_id, title, description, language, level, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
         ON CONFLICT(id) DO UPDATE SET
           title = excluded.title,
           description = COALESCE(excluded.description, lessons.description),
           language = excluded.language,
           level = excluded.level,
           updated_at = datetime('now')`
      )
      .bind(
        lessonId,
        userId,
        data.videoId,
        data.title,
        data.description || null,
        data.language,
        data.level
      )
      .run()

    // Insert segments if provided
    if (data.sentences && data.sentences.length > 0) {
      const segmentStatements = data.sentences.map((seg, idx) => {
        const segId = seg.id || `seg-${crypto.randomUUID()}`
        return db
          .prepare(
            `INSERT INTO transcript_segments (id, lesson_id, user_id, start_time, end_time, text, translation, hint, sequence_order, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
             ON CONFLICT(id) DO UPDATE SET
               start_time = excluded.start_time,
               end_time = excluded.end_time,
               text = excluded.text,
               translation = excluded.translation,
               hint = excluded.hint,
               sequence_order = excluded.sequence_order`
          )
          .bind(
            segId,
            lessonId,
            userId,
            seg.startTime,
            seg.endTime,
            seg.text,
            seg.translation || null,
            seg.hint || null,
            idx
          )
      })

      await db.batch(segmentStatements)
    }

    return c.json(
      {
        success: true,
        data: {
          id: lessonId,
          videoId: data.videoId,
          title: data.title,
          description: data.description,
          language: data.language,
          level: data.level,
          sentenceCount: data.sentences?.length || 0,
        },
      },
      201
    )
  } catch (err) {
    console.error('[API lessons:create error]', err)
    return c.json({ success: false, error: 'Failed to create lesson' }, 500)
  }
})

// PUT /:id - Update lesson metadata
lessonsRouter.put('/:id', async (c) => {
  const userId = c.get('userId')
  const lessonId = c.req.param('id')
  const db = c.env.DB

  let body: unknown
  try {
    body = await c.req.json()
  } catch {
    return c.json({ success: false, error: 'Invalid JSON request body' }, 400)
  }

  const parseResult = updateLessonSchema.safeParse(body)
  if (!parseResult.success) {
    return c.json(
      {
        success: false,
        error: 'Validation failed',
        details: parseResult.error.flatten(),
      },
      400
    )
  }

  try {
    // 1. Verify existence & ownership
    const existing = await db
      .prepare('SELECT user_id FROM lessons WHERE id = ?')
      .bind(lessonId)
      .first<{ user_id: string }>()

    if (!existing) {
      return c.json({ success: false, error: 'Lesson not found' }, 404)
    }

    if (existing.user_id !== userId) {
      return c.json({ success: false, error: 'Forbidden: You do not own this lesson' }, 403)
    }

    const { title, description, language, level } = parseResult.data

    await db
      .prepare(
        `UPDATE lessons 
         SET title = COALESCE(?, title),
             description = COALESCE(?, description),
             language = COALESCE(?, language),
             level = COALESCE(?, level),
             updated_at = datetime('now')
         WHERE id = ? AND user_id = ?`
      )
      .bind(
        title !== undefined ? title : null,
        description !== undefined ? description : null,
        language !== undefined ? language : null,
        level !== undefined ? level : null,
        lessonId,
        userId
      )
      .run()

    return c.json({
      success: true,
      message: 'Lesson updated successfully',
    })
  } catch (err) {
    console.error('[API lessons:update error]', err)
    return c.json({ success: false, error: 'Failed to update lesson' }, 500)
  }
})

// DELETE /:id - Delete a lesson, record cross-device cloud tombstone, and cascade delete items
lessonsRouter.delete('/:id', async (c) => {
  const userId = c.get('userId')
  const lessonIdOrVideoId = decodeURIComponent(c.req.param('id')).trim()
  const db = c.env.DB

  try {
    // Verify existence & ownership (match by lesson id first, then by video_id for current user)
    let existing = await db
      .prepare('SELECT id, user_id, video_id FROM lessons WHERE id = ?')
      .bind(lessonIdOrVideoId)
      .first<{ id: string; user_id: string; video_id: string }>()

    if (!existing) {
      existing = await db
        .prepare('SELECT id, user_id, video_id FROM lessons WHERE video_id = ? AND user_id = ?')
        .bind(lessonIdOrVideoId, userId)
        .first<{ id: string; user_id: string; video_id: string }>()
    }

    if (!existing) {
      // If already tombstoned for this user, treat idempotently as success
      const alreadyDeleted = await db
        .prepare(
          'SELECT lesson_id FROM deleted_lessons WHERE user_id = ? AND (lesson_id = ? OR video_id = ?) LIMIT 1'
        )
        .bind(userId, lessonIdOrVideoId, lessonIdOrVideoId)
        .first<{ lesson_id: string }>()
      if (alreadyDeleted) {
        return c.json({
          success: true,
          message: 'Lesson already deleted',
        })
      }
      return c.json({ success: false, error: 'Lesson not found' }, 404)
    }

    if (existing.user_id !== userId) {
      return c.json({ success: false, error: 'Forbidden: You do not own this lesson' }, 403)
    }

    await db.batch([
      db.prepare('DELETE FROM lessons WHERE id = ? AND user_id = ?').bind(existing.id, userId),
      db
        .prepare(
          `INSERT INTO deleted_lessons (user_id, lesson_id, video_id, deleted_at)
           VALUES (?, ?, ?, datetime('now'))
           ON CONFLICT(user_id, lesson_id) DO UPDATE SET
             video_id = COALESCE(excluded.video_id, deleted_lessons.video_id),
             deleted_at = datetime('now')`
        )
        .bind(userId, existing.id, existing.video_id || null),
    ])

    return c.json({
      success: true,
      message: 'Lesson deleted successfully',
    })
  } catch (err) {
    console.error('[API lessons:delete error]', err)
    return c.json({ success: false, error: 'Failed to delete lesson' }, 500)
  }
})
