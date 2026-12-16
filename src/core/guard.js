import { env } from "../config/env.js";
import { formatWibDateTime, logger } from "../lib/logger.js";
import { esc } from "../ui/RichMessageBuilder.js";
import { closeDb } from "./db.js";

const GLOBAL_ALERT_LIMIT = 5;
const GLOBAL_ALERT_WINDOW_MS = 15 * 60 * 1000;
const MAX_COOLDOWN_ENTRIES = 200;

const FATAL_CRASH_LIMIT = 5;
const FATAL_CRASH_WINDOW_MS = 60 * 1000;

const BACKOFF_DELAYS_MS = [3_000, 6_000, 15_000, 30_000, 60_000];
const STABLE_UPTIME_RESET_MS = 60_000;
const CONFLICT_409_DELAY_MS = 10_000;
const MAX_CONSECUTIVE_409 = 5;

const MAX_RETRY_AFTER_SEC = 30;
const MAX_API_RETRIES = 2;
const SHUTDOWN_TIMEOUT_MS = 5_000;
const HOUSEKEEPING_INTERVAL_MS = 10 * 60 * 1000;

const SAFE_NETWORK_RETRY_METHODS = new Set([
  "getMe",
  "getChat",
  "getChatMember",
  "getChatAdministrators",
]);

const NOISE_400_PATTERNS = [
  "message is not modified",
  "message to delete not found",
  "message can't be deleted",
  "message to edit not found",
  "message to reply not found",
  "query is too old",
  "response timeout expired",
  "query id is invalid",
  "chat not found",
  "user not found",
  "peer_id_invalid",
  "not enough rights",
  "have no rights",
  "can't restrict self",
  "user is an administrator",
  "can't remove chat owner",
  "chat_admin_required",
  "bot was kicked",
  "bot is not a member",
  "group chat was upgraded",
  "thread not found",
  "topic_closed",
  "channel_private",
];

const NETWORK_ERROR_PATTERN =
  /network|fetch failed|econnreset|etimedout|enotfound|eai_again|socket|aborted|502|503|504/i;

// In-memory state (auto-pruned)
const alertCooldownMap = new Map();
const globalAlertWindow = [];
const fatalCrashWindow = [];

let isShuttingDown = false;
let activeSleepController = null;
let housekeepingTimer = null;

function unwrapError(rawErr) {
  if (rawErr && typeof rawErr === "object" && rawErr.error) {
    return rawErr.error;
  }
  return rawErr;
}

function normalizeFingerprintText(text) {
  return String(text || "unknown")
    .toLowerCase()
    .replace(/-?\d{5,}/g, "#id")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}

/**
 * Klasifikasi error:
 * - fatal      : tidak bisa pulih sendiri (misal 401 Unauthorized)
 * - conflict   : 409 sesi polling bentrok
 * - rate_limit : 429 Too Many Requests
 * - noise      : runtime error wajar Telegram (403/400) -> terminal WARN saja
 * - critical   : bug kode / DB / 5xx -> terminal ERR + alert PM Owner (berbatas)
 */
export function classifyError(rawErr) {
  const err = unwrapError(rawErr);
  const code = Number(err?.error_code ?? err?.status ?? 0) || null;
  const name = err?.name || (err instanceof Error ? "Error" : "UnknownError");
  const description = String(err?.description || err?.message || err || "Unknown error");
  const lower = description.toLowerCase();

  let severity = "critical";
  let reason = "runtime_critical";

  if (code === 401 || lower.includes("unauthorized")) {
    severity = "fatal";
    reason = "invalid_token";
  } else if (code === 409 || lower.includes("terminated by other getupdates")) {
    severity = "conflict";
    reason = "polling_conflict";
  } else if (code === 429 || lower.includes("too many requests")) {
    severity = "rate_limit";
    reason = "telegram_rate_limit";
  } else if (code === 403) {
    severity = "noise";
    reason = "telegram_forbidden";
  } else if (code === 400 && NOISE_400_PATTERNS.some((pattern) => lower.includes(pattern))) {
    severity = "noise";
    reason = "telegram_benign_400";
  }

  const fingerprint = `${name}:${code ?? "NA"}:${normalizeFingerprintText(description)}`;

  return {
    err,
    severity,
    code,
    name,
    description,
    reason,
    fingerprint,
    isNetwork: NETWORK_ERROR_PATTERN.test(description) || name === "HttpError",
  };
}

function pruneAlertState(now = Date.now()) {
  const cooldownMs = env.DEV_ALERT_COOLDOWN_SEC * 1000;

  while (globalAlertWindow.length > 0 && now - globalAlertWindow[0] > GLOBAL_ALERT_WINDOW_MS) {
    globalAlertWindow.shift();
  }

  for (const [key, entry] of alertCooldownMap.entries()) {
    if (now - entry.lastSentAt > cooldownMs * 2) {
      alertCooldownMap.delete(key);
    }
  }

  while (alertCooldownMap.size > MAX_COOLDOWN_ENTRIES) {
    const oldestKey = alertCooldownMap.keys().next().value;
    alertCooldownMap.delete(oldestKey);
  }
}

function formatErrorBlock(err) {
  const rawText =
    err instanceof Error && err.stack
      ? err.stack
      : `${err?.name || "Error"}: ${err?.description || err?.message || String(err)}`;

  const cleaned = rawText
    .split("\n")
    .filter((line) => !line.includes("node:internal"))
    .slice(0, 14)
    .join("\n");

  return cleaned.length > 1500 ? `${cleaned.slice(0, 1497)}...` : cleaned;
}

/**
 * Kirim notifikasi Critical Error ke PM OWNER_ID dengan cooldown + global rate limit.
 * Terisolasi penuh agar kegagalan kirim alert tidak pernah memicu crash berantai.
 */
export async function notifyOwnerCritical(api, source, rawErr, meta = {}) {
  if (!env.DEV_ALERT || !env.OWNER_ID || !api) {
    return { sent: false, reason: "disabled" };
  }

  const info = classifyError(rawErr);
  const now = Date.now();
  const cooldownMs = env.DEV_ALERT_COOLDOWN_SEC * 1000;

  pruneAlertState(now);

  const existing = alertCooldownMap.get(info.fingerprint);
  if (existing && now - existing.lastSentAt < cooldownMs) {
    existing.suppressedCount += 1;
    logger.debug("ALERT", `Cooldown aktif untuk ${info.fingerprint}`, {
      suppressed: existing.suppressedCount,
    });
    return { sent: false, reason: "cooldown" };
  }

  if (globalAlertWindow.length >= GLOBAL_ALERT_LIMIT) {
    if (existing) existing.suppressedCount += 1;
    logger.guard("ALERT", `Global limit tercapai (${GLOBAL_ALERT_LIMIT}/15m) — ditahan di terminal`);
    return { sent: false, reason: "global_limit" };
  }

  const repeatCount = (existing?.suppressedCount ?? 0) + 1;
  const repeatText =
    repeatCount > 1
      ? `${repeatCount}x (termasuk ${repeatCount - 1}x tertahan saat cooldown)`
      : `1x (cooldown ${Math.round(env.DEV_ALERT_COOLDOWN_SEC / 60)} menit)`;

  const lines = [
    `🚨 <b>Kayzen Assisten — Critical Error</b>`,
    ``,
    `• <b>Sumber:</b> <code>${esc(source)}</code>`,
  ];

  if (meta.chatId || meta.userId) {
    lines.push(
      `• <b>Chat / User:</b> <code>${esc(meta.chatId ?? "-")}</code> / <code>${esc(meta.userId ?? "-")}</code>`
    );
  }

  lines.push(`• <b>Waktu:</b> <code>${esc(formatWibDateTime(new Date(now)))}</code>`);
  lines.push(`• <b>Pengulangan:</b> <code>${esc(repeatText)}</code>`);
  lines.push(``);
  lines.push(`<pre><code>${esc(formatErrorBlock(info.err))}</code></pre>`);

  // Catat sebelum kirim agar tidak spam bila terjadi error bersamaan
  alertCooldownMap.set(info.fingerprint, { lastSentAt: now, suppressedCount: 0 });
  globalAlertWindow.push(now);

  try {
    await api.sendMessage(env.OWNER_ID, lines.join("\n"), {
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
    });
    logger.guard("ALERT", `Alert kritis dikirim ke Owner`, {
      quota: `${globalAlertWindow.length}/${GLOBAL_ALERT_LIMIT} per 15m`,
    });
    return { sent: true };
  } catch (sendErr) {
    logger.warn("ALERT", "Gagal mengirim alert ke PM Owner (fallback terminal saja)", sendErr);
    return { sent: false, reason: "send_failed" };
  }
}

function sleepAbortable(ms) {
  return new Promise((resolve) => {
    if (isShuttingDown || ms <= 0) return resolve();
    const controller = new AbortController();
    activeSleepController = controller;

    const timer = setTimeout(() => {
      if (activeSleepController === controller) activeSleepController = null;
      resolve();
    }, ms);

    controller.signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        if (activeSleepController === controller) activeSleepController = null;
        resolve();
      },
      { once: true }
    );
  });
}

function recordWatchdogCrash(label) {
  const now = Date.now();
  fatalCrashWindow.push(now);
  while (fatalCrashWindow.length > 0 && now - fatalCrashWindow[0] > FATAL_CRASH_WINDOW_MS) {
    fatalCrashWindow.shift();
  }

  if (fatalCrashWindow.length >= FATAL_CRASH_LIMIT) {
    logger.fatal(
      "WATCHDOG",
      `Terdeteksi crash loop (${fatalCrashWindow.length}x dalam 60 dtk) di ${label}. Menghentikan proses secara bersih.`
    );
    return true;
  }
  return false;
}

/**
 * Pasang API Transformer di grammY untuk otomatis menangani 429 Too Many Requests
 * dan retry 1x pada gangguan jaringan untuk request baca (read-only).
 */
export function installApiRateLimitGuard(bot) {
  bot.api.config.use(async (prev, method, payload, signal) => {
    // getUpdates dikelola langsung oleh polling supervisor
    if (method === "getUpdates") {
      return prev(method, payload, signal);
    }

    let attempt = 0;
    while (true) {
      try {
        const res = await prev(method, payload, signal);

        if (res && res.ok === false && res.error_code === 429) {
          const retryAfter = Number(res.parameters?.retry_after ?? 1);
          if (retryAfter <= MAX_RETRY_AFTER_SEC && attempt < MAX_API_RETRIES && !isShuttingDown) {
            attempt += 1;
            logger.guard(
              "API",
              `Rate limit 429 pada ${method} — tunggu ${retryAfter}s (retry ${attempt}/${MAX_API_RETRIES})`
            );
            await sleepAbortable((retryAfter + 0.5) * 1000);
            if (!isShuttingDown) continue;
          } else {
            logger.warn(
              "API",
              `Rate limit 429 pada ${method} melewati batas tunggu (${retryAfter}s), skip retry`
            );
          }
        }

        return res;
      } catch (err) {
        const isSafeRead = SAFE_NETWORK_RETRY_METHODS.has(method);
        const isTransient = NETWORK_ERROR_PATTERN.test(String(err?.message || err));
        if (isSafeRead && isTransient && attempt < 1 && !isShuttingDown) {
          attempt += 1;
          logger.guard("API", `Gangguan jaringan pada ${method} — retry 1x dalam 1.5s`);
          await sleepAbortable(1500);
          if (!isShuttingDown) continue;
        }
        throw err;
      }
    }
  });
}

async function shutdownGracefully(bot, reason, exitCode = 0) {
  if (isShuttingDown) return;
  isShuttingDown = true;

  logger.guard("BOT", `Menerima ${reason} — memulai graceful shutdown...`);
  if (activeSleepController) {
    activeSleepController.abort();
  }
  if (housekeepingTimer) {
    clearInterval(housekeepingTimer);
    housekeepingTimer = null;
  }

  const forceTimer = setTimeout(() => {
    logger.warn("BOT", "Shutdown melewati batas 5 detik, memaksa keluar...");
    closeDb();
    process.exit(exitCode);
  }, SHUTDOWN_TIMEOUT_MS);
  forceTimer.unref();

  try {
    await bot.stop();
  } catch (err) {
    logger.debug("BOT", "bot.stop() selesai dengan catatan", err);
  }

  closeDb();
  clearTimeout(forceTimer);
  logger.ok("BOT", "Shutdown bersih selesai.");
  process.exit(exitCode);
}

/**
 * Pasang seluruh pengaman runtime: API 429 transformer, bot.catch, process events,
 * watchdog crash-loop, housekeeping memory, dan graceful shutdown.
 */
export function installRuntimeGuards(bot) {
  installApiRateLimitGuard(bot);

  // 1. Error dari middleware / handler grammY
  bot.catch(async (botErr) => {
    const ctx = botErr.ctx;
    const updateId = ctx?.update?.update_id ?? "-";
    const chatId = ctx?.chat?.id;
    const userId = ctx?.from?.id;
    const info = classifyError(botErr);

    if (info.severity === "noise" || info.severity === "rate_limit") {
      logger.warn("RUNTIME", `Update #${updateId} diabaikan (${info.reason})`, info.err);
      return;
    }

    if (info.severity === "fatal") {
      logger.fatal("GUARD", `Fatal error di update #${updateId}`, info.err);
      await notifyOwnerCritical(bot.api, `bot.catch (update #${updateId})`, info.err, {
        chatId,
        userId,
      });
      await shutdownGracefully(bot, "FATAL_BOT_ERROR", 1);
      return;
    }

    logger.error("GUARD", `Critical error di update #${updateId}`, info.err);
    await notifyOwnerCritical(bot.api, `bot.catch (update #${updateId})`, info.err, {
      chatId,
      userId,
    });
  });

  // 2. Promise error yang tidak tertangkap
  process.on("unhandledRejection", (reason) => {
    const err = reason instanceof Error ? reason : new Error(String(reason));
    const info = classifyError(err);

    if (info.severity === "noise") {
      logger.warn("PROCESS", `Unhandled noise (${info.reason})`, info.err);
      return;
    }

    logger.error("PROCESS", "Unhandled Promise Rejection", info.err);
    void notifyOwnerCritical(bot.api, "process.unhandledRejection", info.err);

    if (recordWatchdogCrash("unhandledRejection")) {
      void shutdownGracefully(bot, "WATCHDOG_CRASH_LOOP", 1);
    }
  });

  // 3. Exception sinkron yang tidak tertangkap
  process.on("uncaughtException", (err) => {
    logger.error("PROCESS", "Uncaught Exception", err);
    void notifyOwnerCritical(bot.api, "process.uncaughtException", err);

    if (recordWatchdogCrash("uncaughtException")) {
      void shutdownGracefully(bot, "WATCHDOG_CRASH_LOOP", 1);
    }
  });

  // 4. Periodic housekeeping (jaga RAM datar untuk run 24/7)
  housekeepingTimer = setInterval(() => {
    pruneAlertState();
    const memMb = (process.memoryUsage().rss / 1024 / 1024).toFixed(1);
    const uptimeMin = Math.floor(process.uptime() / 60);
    logger.debug("WATCHDOG", `Health check OK`, {
      rss: `${memMb}MB`,
      uptime: `${uptimeMin}m`,
      cooldownKeys: alertCooldownMap.size,
    });
  }, HOUSEKEEPING_INTERVAL_MS);
  housekeepingTimer.unref();

  // 5. Graceful Shutdown untuk Pterodactyl / Linux
  process.once("SIGINT", () => void shutdownGracefully(bot, "SIGINT", 0));
  process.once("SIGTERM", () => void shutdownGracefully(bot, "SIGTERM", 0));
}

/**
 * Jalankan long-polling dengan supervisor auto-reconnect & exponential backoff.
 */
export async function startBotWithGuard(bot, onStartInfo) {
  let attempt = 0;
  let consecutive409 = 0;
  let hasStartedOnce = false;

  while (!isShuttingDown) {
    let sessionStartedAt = 0;

    try {
      await bot.start({
        drop_pending_updates: true,
        onStart: (botInfo) => {
          sessionStartedAt = Date.now();
          const isReconnect = hasStartedOnce;
          hasStartedOnce = true;

          if (typeof onStartInfo === "function") {
            onStartInfo(botInfo, { isReconnect });
          }
        },
      });

      // Jika bot.start selesai normal (misal dipanggil bot.stop saat shutdown)
      if (isShuttingDown) break;
      logger.warn("POLLING", "Polling berhenti tak terduga, menyambungkan ulang...");
    } catch (err) {
      if (isShuttingDown) break;

      const info = classifyError(err);

      // Reset backoff kalau sesi sebelumnya udah jalan stabil > 60 detik
      if (sessionStartedAt > 0 && Date.now() - sessionStartedAt >= STABLE_UPTIME_RESET_MS) {
        attempt = 0;
        consecutive409 = 0;
      }

      if (info.severity === "fatal") {
        logger.fatal("POLLING", "BOT_TOKEN tidak valid / dicabut (401 Unauthorized).", info.err);
        await shutdownGracefully(bot, "INVALID_TOKEN_401", 1);
        return;
      }

      if (info.severity === "conflict") {
        consecutive409 += 1;
        logger.guard(
          "POLLING",
          `Konflik sesi 409 (${consecutive409}/${MAX_CONSECUTIVE_409}) — menunggu ${CONFLICT_409_DELAY_MS / 1000}s sebelum reconnect`
        );

        if (consecutive409 >= MAX_CONSECUTIVE_409) {
          await notifyOwnerCritical(
            bot.api,
            "polling.409_conflict",
            new Error(
              `Bot mengalami 409 Conflict ${consecutive409}x beruntun. Kemungkinan ada 2 instance bot aktif bersamaan dengan token yang sama.`
            )
          );
        }

        await sleepAbortable(CONFLICT_409_DELAY_MS);
        continue;
      }

      const delayMs = BACKOFF_DELAYS_MS[Math.min(attempt, BACKOFF_DELAYS_MS.length - 1)];
      attempt += 1;

      logger.error(
        "POLLING",
        `Polling terputus — reconnect otomatis dalam ${delayMs / 1000}s (percobaan #${attempt})`,
        info.err
      );

      // Gangguan jaringan singkat 1-2x cukup di terminal; kalau berlarut atau bukan network error, lapor Owner
      if (!info.isNetwork || attempt >= 3) {
        await notifyOwnerCritical(bot.api, `polling.supervisor (attempt #${attempt})`, info.err);
      }

      await sleepAbortable(delayMs);
    }
  }
}
