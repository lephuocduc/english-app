-- Migration: 0009_add_deleted_lessons_tombstones.sql
-- Store deleted lesson tombstones in Cloudflare D1 so deletions sync reliably across all devices
-- and prevent stale devices or preset seeding from resurrecting deleted lessons.

CREATE TABLE IF NOT EXISTS deleted_lessons (
  user_id TEXT NOT NULL,
  lesson_id TEXT NOT NULL,
  video_id TEXT,
  deleted_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, lesson_id)
);

CREATE INDEX IF NOT EXISTS idx_deleted_lessons_user_video
  ON deleted_lessons(user_id, video_id);
