import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { D1Database, D1PreparedStatement, D1Result, D1ExecResult } from '../types'

/**
 * Creates an in-memory SQLite database simulating Cloudflare D1
 * using Node 24 native node:sqlite engine.
 */
export function createTestD1Database(withSeed = false): D1Database {
  const sqlite = new DatabaseSync(':memory:')

  // Enable foreign keys
  sqlite.exec('PRAGMA foreign_keys = ON;')

  // Run migrations
  const migration1Path = join(process.cwd(), 'migrations', '0001_initial.sql')
  sqlite.exec(readFileSync(migration1Path, 'utf8'))

  const migration2Path = join(process.cwd(), 'migrations', '0002_add_srs_columns.sql')
  sqlite.exec(readFileSync(migration2Path, 'utf8'))

  const migration3Path = join(process.cwd(), 'migrations', '0003_add_streak_table.sql')
  sqlite.exec(readFileSync(migration3Path, 'utf8'))

  const migration6Path = join(process.cwd(), 'migrations', '0006_add_fsrs_and_review_logs.sql')
  sqlite.exec(readFileSync(migration6Path, 'utf8'))

  const migration7Path = join(process.cwd(), 'migrations', '0007_add_hidden_adaptive_memory.sql')
  sqlite.exec(readFileSync(migration7Path, 'utf8'))

  const migration8Path = join(process.cwd(), 'migrations', '0008_add_ending_s_tracking.sql')
  sqlite.exec(readFileSync(migration8Path, 'utf8'))

  const migration9Path = join(process.cwd(), 'migrations', '0009_add_deleted_lessons_tombstones.sql')
  sqlite.exec(readFileSync(migration9Path, 'utf8'))

  const migration10Path = join(process.cwd(), 'migrations', '0010_add_vocab_english_definition.sql')
  sqlite.exec(readFileSync(migration10Path, 'utf8'))

  if (withSeed) {
    const seedPath = join(process.cwd(), 'migrations', 'seed.sql')
    const seedSql = readFileSync(seedPath, 'utf8')
    sqlite.exec(seedSql)
  }

  function createPreparedStatement(query: string, boundValues: unknown[] = []): D1PreparedStatement {
    return {
      bind(...values: unknown[]) {
        return createPreparedStatement(query, values)
      },
      async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
        const stmt = sqlite.prepare(query)
        // Convert boolean to 1 or 0, undefined to null
        const sanitized = boundValues.map((v) => {
          if (typeof v === 'boolean') return v ? 1 : 0
          if (v === undefined) return null
          return v
        })
        const row = stmt.get(...sanitized) as Record<string, unknown> | undefined
        if (!row) return null
        if (colName && typeof colName === 'string') {
          return (row[colName] as unknown as T) ?? null
        }
        return row as unknown as T
      },
      async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
        const stmt = sqlite.prepare(query)
        const sanitized = boundValues.map((v) => {
          if (typeof v === 'boolean') return v ? 1 : 0
          if (v === undefined) return null
          return v
        })
        const results = stmt.all(...sanitized) as T[]
        return {
          results: results || [],
          success: true,
        }
      },
      async run<T = Record<string, unknown>>(): Promise<D1Result<T>> {
        const stmt = sqlite.prepare(query)
        const sanitized = boundValues.map((v) => {
          if (typeof v === 'boolean') return v ? 1 : 0
          if (v === undefined) return null
          return v
        })
        const info = stmt.run(...sanitized)
        return {
          results: [],
          success: true,
          meta: {
            changes: info.changes,
            last_row_id: info.lastInsertRowid,
          },
        }
      },
    }
  }

  return {
    prepare(query: string): D1PreparedStatement {
      return createPreparedStatement(query)
    },
    async batch<T = Record<string, unknown>>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
      // Execute within transaction
      sqlite.exec('BEGIN TRANSACTION')
      try {
        const results: D1Result<T>[] = []
        for (const s of statements) {
          const res = await s.run<T>()
          results.push(res)
        }
        sqlite.exec('COMMIT')
        return results
      } catch (err) {
        sqlite.exec('ROLLBACK')
        throw err
      }
    },
    async exec(query: string): Promise<D1ExecResult> {
      sqlite.exec(query)
      return { count: 1, duration: 0 }
    },
  }
}
