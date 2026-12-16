import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { logger } from "../lib/logger.js";
import { groupConfigCache } from "./cache.js";

const DATA_DIR = "data";
const DB_PATH = path.join(DATA_DIR, "kayzen.db");
const TEMP_SNAPSHOT_PREFIX = "tmp-snapshot-";

mkdirSync(DATA_DIR, { recursive: true });

// Bersihkan sisa file temp snapshot bila proses sebelumnya sempat terhenti mendadak
function cleanupStaleSnapshots() {
  try {
    for (const file of readdirSync(DATA_DIR)) {
      if (file.startsWith(TEMP_SNAPSHOT_PREFIX) && file.endsWith(".db")) {
        rmSync(path.join(DATA_DIR, file), { force: true });
      }
    }
  } catch (err) {
    logger.warn("DB", "Gagal membersihkan sisa file temp snapshot", err);
  }
}

cleanupStaleSnapshots();

export const db = new DatabaseSync(DB_PATH);
let dbClosed = false;

// Optimasi performa & ketahanan concurrency SQLite untuk banyak grup sekaligus
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  PRAGMA busy_timeout = 5000;
`);

/**
 * Daftar migrasi skema berurutan menggunakan PRAGMA user_version bawaan SQLite.
 * Tambah versi baru (2, 3, dst.) saat Phase 2 menambah kolom/tabel baru tanpa kehilangan data lama.
 */
const MIGRATIONS = [
  {
    version: 1,
    name: "initial_groups_and_blacklist",
    up(database) {
      database.exec(`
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
    },
  },
];

export const LATEST_SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version;

export function getSchemaVersion() {
  const row = db.prepare("PRAGMA user_version").get();
  return Number(row?.user_version ?? 0);
}

function runMigrations() {
  const currentVersion = getSchemaVersion();

  for (const migration of MIGRATIONS) {
    if (migration.version <= currentVersion) continue;

    db.exec("BEGIN IMMEDIATE");
    try {
      migration.up(db);
      db.exec(`PRAGMA user_version = ${migration.version}`);
      db.exec("COMMIT");
      logger.ok("DB", `Migrasi skema v${migration.version} (${migration.name}) berhasil diterapkan`);
    } catch (err) {
      try {
        db.exec("ROLLBACK");
      } catch {
        // Abaikan jika transaksi sudah otomatis rollback
      }
      logger.fatal("DB", `Migrasi skema v${migration.version} gagal`, err);
      throw err;
    }
  }
}

runMigrations();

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

function getFileSizeSafe(filePath) {
  try {
    return existsSync(filePath) ? statSync(filePath).size : 0;
  } catch {
    return 0;
  }
}

export function getDbStats() {
  const groupsRow = db.prepare("SELECT COUNT(*) AS count FROM groups").get();
  const blacklistRow = db.prepare("SELECT COUNT(*) AS count FROM blacklist").get();

  return {
    schemaVersion: getSchemaVersion(),
    groupsCount: Number(groupsRow?.count ?? 0),
    blacklistCount: Number(blacklistRow?.count ?? 0),
    dbSizeBytes: getFileSizeSafe(DB_PATH),
    walSizeBytes: getFileSizeSafe(`${DB_PATH}-wal`),
  };
}

/**
 * Maintenance ringan non-blocking:
 * - Flush file WAL ke file utama (TRUNCATE) agar ukuran -wal tetap kecil
 * - PRAGMA optimize agar statistik query SQLite tetap optimal
 */
export function runDbMaintenance() {
  if (dbClosed) return null;

  const checkpoint = db.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get();
  db.exec("PRAGMA optimize");

  const stats = getDbStats();
  logger.ok("DB", "Maintenance ringan selesai", {
    schema: `v${stats.schemaVersion}`,
    groups: stats.groupsCount,
    walBusy: Number(checkpoint?.busy ?? 0),
  });

  return { checkpoint, stats };
}

function formatWibDateStamp(date = new Date()) {
  const wib = new Date(date.getTime() + 7 * 60 * 60 * 1000);
  const y = wib.getUTCFullYear();
  const m = String(wib.getUTCMonth() + 1).padStart(2, "0");
  const d = String(wib.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Buat 1 file snapshot .db utuh & padat via VACUUM INTO (aman saat WAL aktif).
 * Panggil snapshot.cleanup() setelah file selesai dikirim agar storage tetap bersih.
 */
export function createDbSnapshot() {
  if (dbClosed) {
    throw new Error("Database sudah ditutup, tidak bisa membuat snapshot.");
  }

  const dateStamp = formatWibDateStamp();
  const uniqueId = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const tempPath = path.join(DATA_DIR, `${TEMP_SNAPSHOT_PREFIX}${uniqueId}.db`);
  const escapedSqlPath = tempPath.replace(/'/g, "''");

  rmSync(tempPath, { force: true });
  db.exec(`VACUUM INTO '${escapedSqlPath}'`);

  const sizeBytes = getFileSizeSafe(tempPath);
  const filename = `kayzen-backup-${dateStamp}.db`;

  return {
    filePath: tempPath,
    filename,
    sizeBytes,
    cleanup() {
      rmSync(tempPath, { force: true });
    },
  };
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
