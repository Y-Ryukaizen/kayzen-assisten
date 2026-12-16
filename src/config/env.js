import { existsSync } from "node:fs";
import { logger, setLogLevel } from "../lib/logger.js";

// Muat file .env pakai API bawaan Node.js 24 (tanpa library dotenv)
if (existsSync(".env")) {
  process.loadEnvFile(".env");
}

const LOG_LEVEL = (process.env.LOG_LEVEL?.trim() || "info").toLowerCase();
setLogLevel(LOG_LEVEL);

const BOT_TOKEN = process.env.BOT_TOKEN?.trim();
const OWNER_ID = Number(process.env.OWNER_ID?.trim());

if (!BOT_TOKEN) {
  logger.fatal("ENV", "BOT_TOKEN belum diisi di file .env!");
  process.exit(1);
}

if (!OWNER_ID || Number.isNaN(OWNER_ID)) {
  logger.fatal("ENV", "OWNER_ID belum diisi atau bukan angka valid di file .env!");
  process.exit(1);
}

function buildTargetUrl(id, fallbackUrl = "") {
  if (fallbackUrl) return fallbackUrl;
  if (id.startsWith("@")) return `https://t.me/${id.slice(1)}`;
  return "";
}

function parseBool(value, fallback = true) {
  if (value === undefined || value === null || String(value).trim() === "") {
    return fallback;
  }
  const normalized = String(value).trim().toLowerCase();
  if (["false", "0", "no", "off"].includes(normalized)) return false;
  if (["true", "1", "yes", "on"].includes(normalized)) return true;
  return fallback;
}

function parsePositiveInt(value, fallback, min = 10) {
  const num = Number(value);
  if (!Number.isFinite(num) || num < min) return fallback;
  return Math.floor(num);
}

function parseIntRange(value, fallback, min, max) {
  if (value === undefined || value === null || String(value).trim() === "") {
    return fallback;
  }
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  const floored = Math.floor(num);
  if (floored < min || floored > max) return fallback;
  return floored;
}

const GLOBAL_FSUB = [];

const fsubChannel = process.env.GLOBAL_FSUB_CHANNEL?.trim();
if (fsubChannel) {
  const url = buildTargetUrl(fsubChannel, process.env.GLOBAL_FSUB_CHANNEL_URL?.trim());
  if (url) {
    GLOBAL_FSUB.push({ id: fsubChannel, title: "Channel", url });
  }
}

const COMMUNITY_GROUP_URL = process.env.COMMUNITY_GROUP_URL?.trim() || "";
const DEV_ALERT = parseBool(process.env.DEV_ALERT, true);
const DEV_ALERT_COOLDOWN_SEC = parsePositiveInt(process.env.DEV_ALERT_COOLDOWN_SEC, 300, 10);
const DB_AUTO_BACKUP = parseBool(process.env.DB_AUTO_BACKUP, true);
const DB_BACKUP_HOUR_WIB = parseIntRange(process.env.DB_BACKUP_HOUR_WIB, 3, 0, 23);
const DB_BACKUP_CHAT_ID = process.env.DB_BACKUP_CHAT_ID?.trim() || String(OWNER_ID);

export const env = {
  BOT_TOKEN,
  OWNER_ID,
  GLOBAL_FSUB,
  COMMUNITY_GROUP_URL,
  LOG_LEVEL,
  DEV_ALERT,
  DEV_ALERT_COOLDOWN_SEC,
  DB_AUTO_BACKUP,
  DB_BACKUP_HOUR_WIB,
  DB_BACKUP_CHAT_ID,
};
