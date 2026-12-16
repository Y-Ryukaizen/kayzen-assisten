import { InputFile } from "grammy";
import { env } from "../config/env.js";
import { formatWibDateTime, logger } from "../lib/logger.js";
import { esc } from "../ui/RichMessageBuilder.js";
import { createDbSnapshot, getDbStats, runDbMaintenance } from "./db.js";
import { notifyOwnerCritical } from "./guard.js";
import { isGlobalOwner } from "./permissions.js";

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const GROUP_NOTICE_CLEAN_MS = 15_000;

let schedulerTimer = null;
let isBackupRunning = false;

function formatBytes(bytes) {
  const num = Number(bytes) || 0;
  if (num < 1024) return `${num} B`;
  if (num < 1024 * 1024) return `${(num / 1024).toFixed(1)} KB`;
  return `${(num / (1024 * 1024)).toFixed(2)} MB`;
}

export function getMsUntilNextWibHour(targetHourWib = env.DB_BACKUP_HOUR_WIB, now = new Date()) {
  const nowWib = new Date(now.getTime() + WIB_OFFSET_MS);
  const nextWib = new Date(
    Date.UTC(
      nowWib.getUTCFullYear(),
      nowWib.getUTCMonth(),
      nowWib.getUTCDate(),
      targetHourWib,
      0,
      0,
      0
    )
  );

  if (nextWib.getTime() <= nowWib.getTime()) {
    nextWib.setUTCDate(nextWib.getUTCDate() + 1);
  }

  return Math.max(1_000, nextWib.getTime() - nowWib.getTime());
}

function buildBackupCaption({ trigger, stats, sizeBytes, filename }) {
  const modeLabel = trigger === "manual" ? "Manual (/kzbackup)" : "Terjadwal Harian";

  return [
    `🗄 <b>Kayzen Assisten — Database Backup</b>`,
    ``,
    `• <b>Mode:</b> <code>${esc(modeLabel)}</code>`,
    `• <b>Waktu:</b> <code>${esc(formatWibDateTime())}</code>`,
    `• <b>File:</b> <code>${esc(filename)}</code> (${esc(formatBytes(sizeBytes))})`,
    `• <b>Skema:</b> <code>v${esc(String(stats.schemaVersion))}</code>`,
    `• <b>Data:</b> <code>${esc(String(stats.groupsCount))} grup</code> · <code>${esc(String(stats.blacklistCount))} blacklist</code>`,
    ``,
    `<blockquote><b>Cara Restore Cepat:</b> Stop bot → hapus <code>kayzen.db</code>, <code>-wal</code>, <code>-shm</code> di folder <code>data/</code> → upload file ini dan rename jadi <code>kayzen.db</code> → Start bot.</blockquote>`,
  ].join("\n");
}

/**
 * Jalankan maintenance ringan + buat snapshot .db utuh via VACUUM INTO + kirim ke PM Owner / target chat.
 */
export async function sendDbBackup(api, { trigger = "scheduled" } = {}) {
  if (isBackupRunning) {
    return { ok: false, reason: "already_running" };
  }

  isBackupRunning = true;
  let snapshot = null;

  try {
    runDbMaintenance();
    snapshot = createDbSnapshot();
    const stats = getDbStats();

    const caption = buildBackupCaption({
      trigger,
      stats,
      sizeBytes: snapshot.sizeBytes,
      filename: snapshot.filename,
    });

    await api.sendDocument(
      env.DB_BACKUP_CHAT_ID,
      new InputFile(snapshot.filePath, snapshot.filename),
      {
        caption,
        parse_mode: "HTML",
      }
    );

    logger.ok("BACKUP", `Snapshot ${snapshot.filename} terkirim (${trigger})`, {
      size: formatBytes(snapshot.sizeBytes),
      groups: stats.groupsCount,
      target: env.DB_BACKUP_CHAT_ID,
    });

    return { ok: true, filename: snapshot.filename, sizeBytes: snapshot.sizeBytes, stats };
  } catch (err) {
    logger.error("BACKUP", `Gagal membuat/mengirim backup DB (${trigger})`, err);
    if (trigger === "scheduled") {
      await notifyOwnerCritical(api, "db.backup.scheduled", err);
    }
    return { ok: false, reason: "error", error: err };
  } finally {
    if (snapshot) {
      snapshot.cleanup();
    }
    isBackupRunning = false;
  }
}

function scheduleNextDailyTask(bot) {
  if (schedulerTimer) {
    clearTimeout(schedulerTimer);
    schedulerTimer = null;
  }

  const delayMs = getMsUntilNextWibHour(env.DB_BACKUP_HOUR_WIB);
  const nextRunText = formatWibDateTime(new Date(Date.now() + delayMs));

  logger.info(
    "BACKUP",
    env.DB_AUTO_BACKUP
      ? `Maintenance & Auto-Backup harian dijadwalkan berikutnya pada ${nextRunText}`
      : `Maintenance ringan DB harian dijadwalkan berikutnya pada ${nextRunText} (Auto-Backup OFF)`
  );

  schedulerTimer = setTimeout(async () => {
    schedulerTimer = null;

    if (env.DB_AUTO_BACKUP) {
      await sendDbBackup(bot.api, { trigger: "scheduled" });
    } else {
      try {
        runDbMaintenance();
      } catch (err) {
        logger.error("DB", "Gagal menjalankan maintenance harian", err);
      }
    }

    scheduleNextDailyTask(bot);
  }, delayMs);

  schedulerTimer.unref?.();
}

export function startDbBackupScheduler(bot) {
  if (schedulerTimer) return;
  scheduleNextDailyTask(bot);
}

export function stopDbBackupScheduler() {
  if (!schedulerTimer) return;
  clearTimeout(schedulerTimer);
  schedulerTimer = null;
}

/**
 * Command /kzbackup (Khusus Global Owner).
 * File snapshot selalu dikirim privat ke DB_BACKUP_CHAT_ID (default PM OWNER_ID).
 */
export function registerBackupCommand(bot) {
  bot.command("kzbackup", async (ctx) => {
    if (!isGlobalOwner(ctx.from?.id)) {
      if (ctx.chat.type === "private") {
        await ctx.reply("⛔ Perintah ini khusus Global Owner.");
      }
      return;
    }

    const isPrivate = ctx.chat.type === "private";
    const statusMsg = isPrivate
      ? await ctx.reply("⏳ Menjalankan maintenance & membuat snapshot database...")
      : null;

    const result = await sendDbBackup(ctx.api, { trigger: "manual" });

    if (isPrivate) {
      if (statusMsg?.message_id) {
        await ctx.api.deleteMessage(ctx.chat.id, statusMsg.message_id).catch(() => {});
      }

      if (!result.ok) {
        const msg =
          result.reason === "already_running"
            ? "⏳ Proses backup sedang berjalan, tunggu beberapa detik lalu coba lagi."
            : "⚠️ Gagal mengirim backup database. Cek log terminal untuk detailnya.";
        await ctx.reply(msg);
      }
      return;
    }

    // Jika dijalankan dari grup, konfirmasi singkat lalu auto-clean 15 detik agar grup bersih
    const noticeText = result.ok
      ? "✅ Snapshot database telah dikirim secara privat ke PM Owner."
      : result.reason === "already_running"
        ? "⏳ Proses backup sedang berjalan."
        : "⚠️ Gagal membuat backup database. Cek terminal.";

    const noticeMsg = await ctx.reply(noticeText).catch(() => null);
    const chatId = ctx.chat.id;
    const cmdMsgId = ctx.message?.message_id;

    const timer = setTimeout(() => {
      if (noticeMsg?.message_id) ctx.api.deleteMessage(chatId, noticeMsg.message_id).catch(() => {});
      if (cmdMsgId) ctx.api.deleteMessage(chatId, cmdMsgId).catch(() => {});
    }, GROUP_NOTICE_CLEAN_MS);
    timer.unref?.();
  });
}
