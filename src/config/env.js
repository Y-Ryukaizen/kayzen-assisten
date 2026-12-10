import { existsSync } from "node:fs";

// Muat file .env pakai API bawaan Node.js 24 (tanpa library dotenv)
if (existsSync(".env")) {
  process.loadEnvFile(".env");
}

const BOT_TOKEN = process.env.BOT_TOKEN?.trim();
const OWNER_ID = Number(process.env.OWNER_ID?.trim());

if (!BOT_TOKEN) {
  console.error("[FATAL] BOT_TOKEN belum diisi di file .env!");
  process.exit(1);
}

if (!OWNER_ID || Number.isNaN(OWNER_ID)) {
  console.error("[FATAL] OWNER_ID belum diisi atau bukan angka valid di file .env!");
  process.exit(1);
}

function buildTargetUrl(id, fallbackUrl = "") {
  if (fallbackUrl) return fallbackUrl;
  if (id.startsWith("@")) return `https://t.me/${id.slice(1)}`;
  return "";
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

export const env = {
  BOT_TOKEN,
  OWNER_ID,
  GLOBAL_FSUB,
  COMMUNITY_GROUP_URL,
};