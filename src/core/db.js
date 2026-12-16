import { mkdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { logger } from "../lib/logger.js";
import { groupConfigCache } from "./cache.js";

mkdirSync("data", { recursive: true });

export const db = new DatabaseSync("data/kayzen.db");
let dbClosed = false;

// Optimasi performa & ketahanan concurrency SQLite untuk banyak grup sekaligus
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  PRAGMA busy_timeout = 5000;

  CREATE TABLE IF NOT EXISTS groups (
    chat_id TEXT PRIMARY KEY,
    title TEXT DEFAULT '',
    welcome_enabled INTEGER DEFAULT 1,
    welcome_text TEXT DEFAULT '<b>Selamat datang, {mention}</b> ✨\n\nSenang kamu bergabung di <b>{chatname}</b>.',
    welcome_media TEXT DEFAULT '',
    welcome_buttons TEXT DEFAULT '[]',
    last_welcome_id INTEGER DEFAULT 0,
    clean_welcome INTEGER DEFAULT 1,
    clean_service INTEGER DEFAULT 0,
    rules_text TEXT DEFAULT 'Belum ada aturan grup yang ditetapkan.',
    fsub_enabled INTEGER DEFAULT 0,
    fsub_mode TEXT DEFAULT 'delete',
    fsub_channels TEXT DEFAULT '[]',
    updated_at INTEGER DEFAULT (unixepoch())
  );

  CREATE TABLE IF NOT EXISTS blacklist (
    target_id TEXT PRIMARY KEY,
    type TEXT NOT NULL, -- 'user' atau 'group'
    reason TEXT DEFAULT '',
    created_at INTEGER DEFAULT (unixepoch())
  );
`);

function safeJsonParse(raw, fallback, fieldName = "json") {
  try {
    return JSON.parse(raw || JSON.stringify(fallback));
  } catch (err) {
    logger.warn("DB", `Data JSON rusak pada kolom ${fieldName}, fallback ke default`, err);
    return fallback;
  }
}

function parseGroupRow(row) {
  if (!row) return null;
  return {
    ...row,
    welcome_enabled: Boolean(row.welcome_enabled),
    clean_welcome: Boolean(row.clean_welcome),
    clean_service: Boolean(row.clean_service),
    fsub_enabled: Boolean(row.fsub_enabled),
    welcome_buttons: safeJsonParse(row.welcome_buttons, [], "welcome_buttons"),
    fsub_channels: safeJsonParse(row.fsub_channels, [], "fsub_channels"),
  };
}

export function getGroupConfig(chatId, title = "") {
  const key = String(chatId);
  const cached = groupConfigCache.get(key);
  if (cached) return cached;

  let row = db.prepare("SELECT * FROM groups WHERE chat_id = ?").get(key);

  if (!row) {
    db.prepare("INSERT INTO groups (chat_id, title) VALUES (?, ?)").run(key, title);
    row = db.prepare("SELECT * FROM groups WHERE chat_id = ?").get(key);
  }

  const parsed = parseGroupRow(row);
  groupConfigCache.set(key, parsed);
  return parsed;
}

const ALLOWED_COLUMNS = new Set([
  "title",
  "welcome_enabled",
  "welcome_text",
  "welcome_media",
  "welcome_buttons",
  "last_welcome_id",
  "clean_welcome",
  "clean_service",
  "rules_text",
  "fsub_enabled",
  "fsub_mode",
  "fsub_channels",
]);

export function updateGroupConfig(chatId, updates) {
  const key = String(chatId);
  // Pastikan row grup sudah ada
  getGroupConfig(key);

  const entries = Object.entries(updates).filter(([col]) => ALLOWED_COLUMNS.has(col));
  if (entries.length === 0) return getGroupConfig(key);

  const setClauses = [];
  const values = [];

  for (const [col, rawVal] of entries) {
    setClauses.push(`${col} = ?`);
    if (typeof rawVal === "boolean") {
      values.push(rawVal ? 1 : 0);
    } else if (Array.isArray(rawVal) || (typeof rawVal === "object" && rawVal !== null)) {
      values.push(JSON.stringify(rawVal));
    } else {
      values.push(rawVal);
    }
  }

  setClauses.push("updated_at = unixepoch()");
  values.push(key);

  db.prepare(`UPDATE groups SET ${setClauses.join(", ")} WHERE chat_id = ?`).run(...values);

  // Hapus cache lama biar langsung ambil data terbaru
  groupConfigCache.delete(key);
  return getGroupConfig(key);
}

export function isBlacklisted(targetId) {
  const row = db
    .prepare("SELECT target_id FROM blacklist WHERE target_id = ?")
    .get(String(targetId));
  return Boolean(row);
}

export function closeDb() {
  if (dbClosed) return;
  dbClosed = true;
  try {
    db.close();
    logger.ok("DB", "Koneksi SQLite ditutup dengan aman");
  } catch (err) {
    logger.warn("DB", "Gagal menutup SQLite secara bersih", err);
  }
}
