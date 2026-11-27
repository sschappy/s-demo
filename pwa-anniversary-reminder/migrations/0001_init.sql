-- 纪念日提醒 PWA 的初始 schema
-- 目标：Cloudflare D1（SQLite 方言）

-- 提醒定义
CREATE TABLE IF NOT EXISTS reminders (
  id              TEXT PRIMARY KEY,
  title           TEXT NOT NULL,
  note            TEXT,

  -- 'solar' | 'lunar'
  calendar_type   TEXT NOT NULL CHECK (calendar_type IN ('solar', 'lunar')),

  -- 起始日期。lunar 时 month 为负表示闰月
  year            INTEGER NOT NULL,
  month           INTEGER NOT NULL,
  day             INTEGER NOT NULL,

  -- 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly'
  repeat_type     TEXT NOT NULL CHECK (repeat_type IN ('none', 'daily', 'weekly', 'monthly', 'yearly')),
  repeat_interval INTEGER NOT NULL DEFAULT 1 CHECK (repeat_interval >= 1),

  -- 'HH:mm'
  time_of_day     TEXT NOT NULL,
  timezone        TEXT NOT NULL DEFAULT 'Asia/Shanghai',

  -- JSON 数组，如 [0,1440,4320]
  advance_minutes TEXT NOT NULL DEFAULT '[0]',

  active          INTEGER NOT NULL DEFAULT 1,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_reminders_active ON reminders (active);

-- 推送订阅（每台设备一条）
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id         TEXT PRIMARY KEY,
  endpoint   TEXT NOT NULL UNIQUE,
  p256dh     TEXT NOT NULL,
  auth       TEXT NOT NULL,
  user_agent TEXT,
  created_at TEXT NOT NULL
);

-- 已物化的待推送通知
-- 幂等键：UNIQUE(reminder_id, occurrence_at, advance_minutes)
CREATE TABLE IF NOT EXISTS notifications (
  id              TEXT PRIMARY KEY,
  reminder_id     TEXT NOT NULL REFERENCES reminders(id) ON DELETE CASCADE,
  occurrence_at   INTEGER NOT NULL,   -- UTC 毫秒
  advance_minutes INTEGER NOT NULL,
  fire_at         INTEGER NOT NULL,   -- UTC 毫秒
  sent_at         INTEGER,            -- 非 NULL 表示已推送
  attempts        INTEGER NOT NULL DEFAULT 0,
  last_error      TEXT,
  created_at      TEXT NOT NULL,
  UNIQUE (reminder_id, occurrence_at, advance_minutes)
);

-- 定时任务的核心查询：找 fire_at 已到但还没发的
CREATE INDEX IF NOT EXISTS idx_notifications_pending
  ON notifications (fire_at)
  WHERE sent_at IS NULL;

-- 补货时按提醒查已有通知
CREATE INDEX IF NOT EXISTS idx_notifications_reminder
  ON notifications (reminder_id, occurrence_at);

-- 记录每次 cron 运行，便于排查「为什么没推送」
CREATE TABLE IF NOT EXISTS cron_runs (
  id           TEXT PRIMARY KEY,
  started_at   INTEGER NOT NULL,
  finished_at  INTEGER,
  picked       INTEGER NOT NULL DEFAULT 0,
  sent         INTEGER NOT NULL DEFAULT 0,
  failed       INTEGER NOT NULL DEFAULT 0,
  refilled     INTEGER NOT NULL DEFAULT 0,
  note         TEXT
);

CREATE INDEX IF NOT EXISTS idx_cron_runs_started ON cron_runs (started_at);