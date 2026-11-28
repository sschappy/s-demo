-- 多用户支持：引入 users 表，并给提醒与推送订阅加上归属人。
--
-- 兼容旧数据：owner_id 允许为 NULL。迁移完成后运行
--   npm run add-user
-- 创建第一个用户时，脚本会把所有 owner_id 为 NULL 的旧数据划给该用户。
-- 这样「先迁移、后建号」的顺序不会丢数据。
--
-- 为什么不在这里直接补齐 owner_id：
--   迁移执行时还没有任何用户，无法知道该归给谁。

-- 用户。label 仅用于你自己辨认「这行是给谁的」，不对外暴露。
CREATE TABLE IF NOT EXISTS users (
  id         TEXT PRIMARY KEY,
  -- 唯一短标识，如 wife / friend-a。允许你按它找回落了谁
  label      TEXT NOT NULL UNIQUE,
  -- PBKDF2 派生结果，格式见 shared/passphrase.ts
  pass_hash  TEXT NOT NULL,
  -- 停用后无法登录，但历史数据保留。用于朋友不再使用时
  disabled   INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

-- reminders：归属人
ALTER TABLE reminders ADD COLUMN owner_id TEXT;

-- push_subscriptions：归属人
--
-- 这一列是「推送泄漏」的修复核心：cron 派发时必须按 owner 筛订阅，
-- 否则 A 的纪念日会弹到 B 的手机上。
ALTER TABLE push_subscriptions ADD COLUMN owner_id TEXT;

-- 列表查询：按 owner 过滤 + 排序
CREATE INDEX IF NOT EXISTS idx_reminders_owner ON reminders (owner_id, active, created_at);

-- 调度派发：按 owner 取订阅
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_owner ON push_subscriptions (owner_id);