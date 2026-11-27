-- Web Push 验证所需的最小 schema
--
-- 只有一个表：推送订阅。
-- 不含 reminders / notifications / cron_runs —— 那些属于业务项目。
--
-- 注意：SQLite 只认 `--` 注释，`#` 会报
--   "unrecognized token: #" (SQLITE_ERROR 7500)

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id         TEXT PRIMARY KEY,
  endpoint   TEXT NOT NULL UNIQUE,
  p256dh     TEXT NOT NULL,
  auth       TEXT NOT NULL,
  user_agent TEXT,
  created_at TEXT NOT NULL
);

-- 按 endpoint 查找（订阅上报是 upsert，靠这个唯一约束保证幂等）
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_endpoint
  ON push_subscriptions (endpoint);