// 네이버 블로그 발행 대기열 (naver_queue).
// 블로거 파이프라인의 drizzle 마이그레이션 체인과 분리하려고 여기서 직접 테이블을 만든다.
// 설계: docs/designs/naver-blog-automation.md
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

// am 07:30~09:15 생활 경제 / noon 12:00~13:15 부동산 / pm 18:00~19:45 생활 경제 / night 21:00~22:30 부동산 (12/11)
export type NaverSlot = 'am' | 'noon' | 'pm' | 'night';
export type NaverStatus =
  | 'ready'
  | 'publishing'
  | 'published'
  | 'failed'
  | 'verify_failed'
  | 'expired';

export interface NaverQueueRow {
  id: number;
  keyword: string;
  category: string;
  title: string;
  content_html: string;
  tags: string; // JSON string[]
  images: string; // JSON string[] (PNG 절대경로)
  source_id: string | null; // 정책브리핑 newsId
  source_url: string | null;
  status: NaverStatus;
  scheduled_slot: NaverSlot;
  run_date: string; // YYYY-MM-DD (KST, 생성일)
  retry_count: number;
  error: string | null;
  log_no: string | null;
  visibility: string | null;
  quality_score: number | null;
  created_at: string;
  published_at: string | null;
}

let _db: Database.Database | null = null;

export function openQueueDb(): Database.Database {
  if (_db) return _db;
  const dbPath = process.env.DATABASE_PATH || path.join(process.cwd(), 'data', 'blog.db');
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('busy_timeout = 5000');
  db.exec(`
    CREATE TABLE IF NOT EXISTS naver_queue (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      keyword TEXT NOT NULL,
      category TEXT NOT NULL,
      title TEXT NOT NULL,
      content_html TEXT NOT NULL,
      tags TEXT NOT NULL DEFAULT '[]',
      images TEXT NOT NULL DEFAULT '[]',
      source_id TEXT,
      source_url TEXT,
      status TEXT NOT NULL DEFAULT 'ready',
      scheduled_slot TEXT NOT NULL,
      run_date TEXT NOT NULL,
      retry_count INTEGER NOT NULL DEFAULT 0,
      error TEXT,
      log_no TEXT,
      visibility TEXT,
      quality_score INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      published_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_nq_run_slot ON naver_queue(run_date, scheduled_slot);
    CREATE INDEX IF NOT EXISTS idx_nq_status ON naver_queue(status);
  `);
  _db = db;
  return db;
}

/** KST 기준 YYYY-MM-DD */
export function kstDate(d: Date = new Date()): string {
  return new Date(d.getTime() + 9 * 3600_000).toISOString().slice(0, 10);
}

export function recentKeywords(days = 90): { keyword: string; source_id: string | null; title: string }[] {
  return openQueueDb()
    .prepare(
      // 발행되지 않고 만료된 원고(시험 글·기한 지난 원고)는 주제 중복 제외 대상에서 뺀다
      `SELECT keyword, source_id, title FROM naver_queue WHERE created_at >= datetime('now', ?) AND status != 'expired'`,
    )
    .all(`-${days} days`) as { keyword: string; source_id: string | null; title: string }[];
}

export function insertRow(row: Omit<NaverQueueRow, 'id' | 'status' | 'retry_count' | 'error' | 'log_no' | 'visibility' | 'created_at' | 'published_at'>): number {
  const r = openQueueDb()
    .prepare(
      `INSERT INTO naver_queue (keyword, category, title, content_html, tags, images, source_id, source_url, scheduled_slot, run_date, quality_score)
       VALUES (@keyword, @category, @title, @content_html, @tags, @images, @source_id, @source_url, @scheduled_slot, @run_date, @quality_score)`,
    )
    .run(row);
  return Number(r.lastInsertRowid);
}

export function updateRow(id: number, patch: Partial<NaverQueueRow>): void {
  const keys = Object.keys(patch);
  if (!keys.length) return;
  const set = keys.map((k) => `${k} = @${k}`).join(', ');
  openQueueDb().prepare(`UPDATE naver_queue SET ${set} WHERE id = @id`).run({ ...patch, id });
}

export function getRow(id: number): NaverQueueRow | undefined {
  return openQueueDb().prepare(`SELECT * FROM naver_queue WHERE id = ?`).get(id) as NaverQueueRow | undefined;
}

/** 오늘 생성분 중 해당 슬롯 행 (상태 무관) */
export function rowForSlot(runDate: string, slot: NaverSlot): NaverQueueRow | undefined {
  return openQueueDb()
    .prepare(`SELECT * FROM naver_queue WHERE run_date = ? AND scheduled_slot = ? ORDER BY id DESC LIMIT 1`)
    .get(runDate, slot) as NaverQueueRow | undefined;
}

/** 어제 이전 ready 행을 expired 로 바꾸고 건수 반환 */
export function expireStale(today: string): number {
  return openQueueDb()
    .prepare(`UPDATE naver_queue SET status = 'expired' WHERE status = 'ready' AND run_date < ?`)
    .run(today).changes;
}

export function rowsInStatus(status: NaverStatus): NaverQueueRow[] {
  return openQueueDb().prepare(`SELECT * FROM naver_queue WHERE status = ?`).all(status) as NaverQueueRow[];
}
