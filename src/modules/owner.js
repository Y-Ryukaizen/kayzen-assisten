import {
  addBlacklist,
  getAllActiveGroupIds,
  getDashboardStats,
  getGroupConfig,
  isBlacklisted,
  listBlacklist,
  listGroups,
  removeBlacklist,
  setGroupActive,
} from "../core/db.js";
import { sendDbBackup } from "../core/backup.js";
import { isGlobalOwner } from "../core/permissions.js";
import { logger } from "../lib/logger.js";
import { RichMessageBuilder, esc } from "../ui/RichMessageBuilder.js";

const GROUPS_PAGE_SIZE = 5;
const BLACKLIST_PAGE_SIZE = 5;
const OWNER_INPUT_TTL_MS = 10 * 60 * 1000;
const BROADCAST_DELAY_MS = 120;

const ownerPendingMap = new Map();
let isBroadcastRunning = false;

function setOwnerPending(userId, payload) {
  ownerPendingMap.set(Number(userId), {
    ...payload,
    expiresAt: Date.now() + OWNER_INPUT_TTL_MS,
  });
}

function getOwnerPending(userId) {
  const entry = ownerPendingMap.get(Number(userId));
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    ownerPendingMap.delete(Number(userId));
    return null;
  }
  return entry;
}

function clearOwnerPending(userId) {
  ownerPendingMap.delete(Number(userId));
}

function formatBytes(bytes) {
  const num = Number(bytes) || 0;
  if (num < 1024) return `${num} B`;
  if (num < 1024 * 1024) return `${(num / 1024).toFixed(1)} KB`;
  return `${(num / (1024 * 1024)).toFixed(2)} MB`;
}

function formatUptime(sec) {
  const total = Math.floor(Number(sec) || 0);
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);

  const parts = [];
  if (days > 0) parts.push(`${days}h`);
  if (hours > 0 || days > 0) parts.push(`${hours}j`);
  parts.push(`${minutes}m`);
  return parts.join(" ");
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isGroupGoneError(err) {
  const code = Number(err?.error_code ?? err?.status ?? 0);
  const desc = String(err?.description || err?.message || "").toLowerCase();
  return (
    code === 403 ||
    desc.includes("bot was kicked") ||
    desc.includes("bot is not a member") ||
    desc.includes("chat not found") ||
    desc.includes("group chat was upgraded") ||
    desc.includes("need administrator rights")
  );
}

/* ===========================
 * UI BUILDERS DASHBOARD OWNER
 * =========================== */

function buildOwnerDashboard() {
  const stats = getDashboardStats();
  const ramMb = (process.memoryUsage().rss / 1024 / 1024).toFixed(1);
  const uptime = formatUptime(process.uptime());

  return new RichMessageBuilder()
    .addHeading("👑 Kayzen Assisten — Owner Dashboard")
    .addTable(
      ["Metrik", "Detail"],
      [
        ["Grup", `${stats.activeGroups} aktif · ${stats.inactiveGroups} keluar (${stats.totalGroups} total)`],
        [
          "Fitur Aktif",
          `Welcome: ${stats.welcomeEnabledGroups} · Fsub: ${stats.fsubEnabledGroups} · Anti-Link: ${stats.antilinkEnabledGroups}`,
        ],
        ["Blacklist", `${stats.blacklistUsers} user · ${stats.blacklistGroups} grup`],
        [
          "Database",
          `v${stats.schemaVersion} · ${formatBytes(stats.dbSizeBytes)} (+WAL ${formatBytes(stats.walSizeBytes)}) · ${stats.totalWarnRecords} warn`,
        ],
        ["Runtime", `RAM ${ramMb} MB · Uptime ${uptime}`],
      ]
    )
    .addButtonRow([
      { label: `📋 Daftar Grup (${stats.activeGroups})`, callbackData: "own:groups:0", style: "primary" },
      { label: `🚫 Blacklist (${stats.totalBlacklist})`, callbackData: "own:bl:0", style: "primary" },
    ])
    .addButtonRow([
      { label: "📢 Broadcast Grup", callbackData: "own:bc", style: "success" },
      { label: "🗄 Backup DB", callbackData: "own:backup", style: "primary" },
    ])
    .addButtonRow([
      { label: "🔄 Refresh", callbackData: "own:home" },
      { label: "❌ Tutup", callbackData: "own:close", style: "danger" },
    ]);
}

function buildGroupsMenu(page = 0) {
  const safePage = Math.max(0, Number(page) || 0);
  const { items, total } = listGroups({
    limit: GROUPS_PAGE_SIZE,
    offset: safePage * GROUPS_PAGE_SIZE,
  });
  const totalPages = Math.max(1, Math.ceil(total / GROUPS_PAGE_SIZE));
  const currentPage = Math.min(safePage, totalPages - 1);

  const ui = new RichMessageBuilder().addHeading(
    `📋 Daftar Grup (${total} total · Hal ${currentPage + 1}/${totalPages})`
  );

  if (items.length === 0) {
    ui.addQuote("Belum ada grup yang tercatat di database.");
  } else {
    const lines = items.map((g, idx) => {
      const num = currentPage * GROUPS_PAGE_SIZE + idx + 1;
      const badge = g.is_active ? "🟢" : "⚪";
      const title = esc(g.title || "Tanpa Nama");
      const flags = [
        g.welcome_enabled ? "W" : null,
        g.fsub_enabled ? `F:${g.fsub_channels.length}` : null,
        g.antilink_enabled ? "AL" : null,
      ]
        .filter(Boolean)
        .join("·");
      return `${num}. ${badge} <b>${title}</b>\n    ID: <code>${esc(g.chat_id)}</code> ${flags ? `· [${esc(flags)}]` : ""}`;
    });
    ui.addRawHtml(lines.join("\n\n"));

    items.forEach((g) => {
      const shortTitle = (g.title || g.chat_id).slice(0, 26);
      ui.addButtonRow([
        {
          label: `${g.is_active ? "🟢" : "⚪"} ${shortTitle}`,
          callbackData: `own:gdetail:${g.chat_id}:${currentPage}`,
        },
      ]);
    });
  }

  const navRow = [];
  if (currentPage > 0) {
    navRow.push({ label: "⬅️ Prev", callbackData: `own:groups:${currentPage - 1}`, style: "primary" });
  }
  if (currentPage + 1 < totalPages) {
    navRow.push({ label: "Next ➡️", callbackData: `own:groups:${currentPage + 1}`, style: "primary" });
  }
  if (navRow.length > 0) ui.addButtonRow(navRow);

  ui.addButtonRow([{ label: "⬅️ Dashboard", callbackData: "own:home" }]);
  return ui;
}

function buildGroupDetailMenu(chatId, backPage = 0) {
  const cfg = getGroupConfig(chatId);
  const bl = isBlacklisted(chatId);

  return new RichMessageBuilder()
    .addHeading(`📌 Detail Grup: ${cfg.title || chatId}`)
    .addTable(
      ["Info", "Nilai"],
      [
        ["Chat ID", `\`${cfg.chat_id}\``],
        ["Status Bot", cfg.is_active ? "🟢 Aktif di grup" : "⚪ Keluar / Nonaktif"],
        ["Blacklist", bl ? "🚫 Diblokir" : "✅ Aman"],
        ["Welcome", cfg.welcome_enabled ? "✅ ON" : "❌ OFF"],
        ["Fsub", `${cfg.fsub_enabled ? "✅ ON" : "❌ OFF"} (${cfg.fsub_channels.length}/3 · ${cfg.fsub_mode})`],
        ["Moderasi", `${cfg.mod_enabled ? "✅ ON" : "❌ OFF"} · Anti-Link: ${cfg.antilink_enabled ? "ON" : "OFF"}`],
      ]
    )
    .addButtonRow([
      { label: "🚪 Keluar Grup", callbackData: `own:gleave:${chatId}:${backPage}`, style: "danger" },
      { label: "🚫 Blacklist & Keluar", callbackData: `own:gbl:${chatId}:${backPage}`, style: "danger" },
    ])
    .addButtonRow([{ label: "⬅️ Kembali ke Daftar Grup", callbackData: `own:groups:${backPage}` }]);
}

function buildBlacklistMenu(page = 0) {
  const safePage = Math.max(0, Number(page) || 0);
  const { items, total } = listBlacklist({
    limit: BLACKLIST_PAGE_SIZE,
    offset: safePage * BLACKLIST_PAGE_SIZE,
  });
  const totalPages = Math.max(1, Math.ceil(total / BLACKLIST_PAGE_SIZE));
  const currentPage = Math.min(safePage, totalPages - 1);

  const ui = new RichMessageBuilder().addHeading(
    `🚫 Global Blacklist (${total} entri · Hal ${currentPage + 1}/${totalPages})`
  );

  if (items.length === 0) {
    ui.addQuote("Belum ada user atau grup yang masuk blacklist.");
  } else {
    const lines = items.map((item, idx) => {
      const num = currentPage * BLACKLIST_PAGE_SIZE + idx + 1;
      const icon = item.type === "group" ? "👥 Grup" : "👤 User";
      const reason = item.reason ? ` — ${esc(item.reason)}` : "";
      return `${num}. ${icon} <code>${esc(item.target_id)}</code>${reason}`;
    });
    ui.addRawHtml(lines.join("\n"));

    items.forEach((item) => {
      ui.addButtonRow([
        {
          label: `✅ Lepas: ${item.target_id}`,
          callbackData: `own:bl_del:${item.target_id}:${currentPage}`,
          style: "success",
        },
      ]);
    });
  }

  ui.addButtonRow([
    { label: "➕ Tambah Blacklist", callbackData: "own:bl_add", style: "primary" },
  ]);

  const navRow = [];
  if (currentPage > 0) {
    navRow.push({ label: "⬅️ Prev", callbackData: `own:bl:${currentPage - 1}`, style: "primary" });
  }
  if (currentPage + 1 < totalPages) {
    navRow.push({ label: "Next ➡️", callbackData: `own:bl:${currentPage + 1}`, style: "primary" });
  }
  if (navRow.length > 0) ui.addButtonRow(navRow);

  ui.addButtonRow([{ label: "⬅️ Dashboard", callbackData: "own:home" }]);
  return ui;
}

async function applyBlacklistAndLeaveIfGroup(api, targetId, reason = "") {
  const idStr = String(targetId).trim();
  const type = idStr.startsWith("-") ? "group" : "user";
  addBlacklist(idStr, type, reason);

  if (type === "group") {
    await api.leaveChat(idStr).catch(() => {});
    setGroupActive(idStr, false);
  }

  return { targetId: idStr, type };
}

export function registerOwnerModule(bot) {
  // 1. Track otomatis saat bot dimasukkan atau dikeluarkan dari grup
  bot.on("my_chat_member", async (ctx) => {
    const chat = ctx.myChatMember?.chat;
    const newStatus = ctx.myChatMember?.new_chat_member?.status;
    if (!chat || (chat.type !== "group" && chat.type !== "supergroup")) return;

    const chatId = String(chat.id);
    const title = chat.title || "";

    if (newStatus === "member" || newStatus === "administrator") {
      if (isBlacklisted(chatId)) {
        logger.guard("OWNER", `Bot dimasukkan ke grup blacklist ${chatId}, otomatis keluar`);
        await ctx.api.leaveChat(chatId).catch(() => {});
        setGroupActive(chatId, false, title);
        return;
      }

      setGroupActive(chatId, true, title);
      logger.ok("BOT", `Bot aktif di grup: ${title || chatId} (${chatId})`);
    } else if (newStatus === "left" || newStatus === "kicked") {
      setGroupActive(chatId, false, title);
      logger.info("BOT", `Bot keluar/dikick dari grup: ${title || chatId} (${chatId})`);
    }
  });

  // 2. Command /kzadmin — buka Dashboard Global Owner (Khusus PM Owner)
  bot.command("kzadmin", async (ctx) => {
    if (!isGlobalOwner(ctx.from?.id)) {
      if (ctx.chat.type === "private") {
        await ctx.reply("⛔ Perintah ini khusus Global Owner.");
      }
      return;
    }

    if (ctx.chat.type !== "private") {
      const msg = await ctx
        .reply("👑 Buka Dashboard Owner langsung lewat PM bot (`/kzadmin`).", {
          parse_mode: "Markdown",
        })
        .catch(() => null);
      const timer = setTimeout(() => {
        if (msg?.message_id) ctx.api.deleteMessage(ctx.chat.id, msg.message_id).catch(() => {});
        if (ctx.message?.message_id) {
          ctx.api.deleteMessage(ctx.chat.id, ctx.message.message_id).catch(() => {});
        }
      }, 10_000);
      timer.unref?.();
      return;
    }

    clearOwnerPending(ctx.from.id);
    await buildOwnerDashboard().send(ctx);
  });

  // 3. Command cepat /kzbl <id> [alasan] & /kzunbl <id>
  bot.command("kzbl", async (ctx) => {
    if (!isGlobalOwner(ctx.from?.id)) return;

    const raw = (ctx.match || "").trim();
    const parts = raw ? raw.split(/\s+/) : [];
    const targetId = parts[0];

    if (!targetId || !/^-?\d{5,18}$/.test(targetId)) {
      return ctx.reply("Format: `/kzbl <user_id atau -100chat_id> [alasan]`", {
        parse_mode: "Markdown",
      });
    }

    if (isGlobalOwner(targetId)) {
      return ctx.reply("⛔ Tidak bisa mem-blacklist Global Owner sendiri.");
    }

    const reason = parts.slice(1).join(" ").trim() || "Diblokir oleh Owner";
    const res = await applyBlacklistAndLeaveIfGroup(ctx.api, targetId, reason);

    await ctx.reply(
      `🚫 <b>${res.type === "group" ? "Grup" : "User"}</b> <code>${esc(res.targetId)}</code> masuk Global Blacklist.\n` +
        `• <b>Alasan:</b> ${esc(reason)}` +
        (res.type === "group" ? `\n• Bot otomatis keluar dari grup tersebut jika masih berada di sana.` : ""),
      { parse_mode: "HTML" }
    );
  });

  bot.command("kzunbl", async (ctx) => {
    if (!isGlobalOwner(ctx.from?.id)) return;

    const targetId = (ctx.match || "").trim().split(/\s+/)[0];
    if (!targetId || !/^-?\d{5,18}$/.test(targetId)) {
      return ctx.reply("Format: `/kzunbl <user_id atau -100chat_id>`", { parse_mode: "Markdown" });
    }

    const removed = removeBlacklist(targetId);
    await ctx.reply(
      removed
        ? `✅ <code>${esc(targetId)}</code> berhasil dihapus dari Global Blacklist.`
        : `ℹ️ <code>${esc(targetId)}</code> tidak ada di dalam Global Blacklist.`,
      { parse_mode: "HTML" }
    );
  });

  // 4. Tangkap /cancel jika Owner sedang dalam sesi input Dashboard (kalau tidak, teruskan ke settings)
  bot.command("cancel", async (ctx, next) => {
    if (ctx.chat.type !== "private" || !isGlobalOwner(ctx.from?.id)) return next();
    const pending = getOwnerPending(ctx.from.id);
    if (!pending) return next();

    clearOwnerPending(ctx.from.id);
    await ctx.reply("❎ Sesi input Dashboard Owner dibatalkan.");
    await buildOwnerDashboard().send(ctx);
  });

  // 5. Callback Query Dashboard Owner (own:*)
  bot.callbackQuery(/^own:/, async (ctx) => {
    if (!isGlobalOwner(ctx.from?.id)) {
      return ctx.answerCallbackQuery({ text: "⛔ Khusus Global Owner.", show_alert: true });
    }

    const parts = ctx.callbackQuery.data.split(":");
    const action = parts[1];
    const arg1 = parts[2];
    const arg2 = parts[3];

    switch (action) {
      case "close":
        clearOwnerPending(ctx.from.id);
        await ctx.answerCallbackQuery();
        await ctx.deleteMessage().catch(() => {});
        return;

      case "home":
        clearOwnerPending(ctx.from.id);
        await ctx.answerCallbackQuery();
        return buildOwnerDashboard().edit(ctx);

      case "groups":
        clearOwnerPending(ctx.from.id);
        await ctx.answerCallbackQuery();
        return buildGroupsMenu(Number(arg1) || 0).edit(ctx);

      case "gdetail":
        await ctx.answerCallbackQuery();
        return buildGroupDetailMenu(arg1, Number(arg2) || 0).edit(ctx);

      case "gleave": {
        const targetChatId = arg1;
        const backPage = Number(arg2) || 0;
        await ctx.api.leaveChat(targetChatId).catch(() => {});
        setGroupActive(targetChatId, false);
        await ctx.answerCallbackQuery({ text: "🚪 Bot telah keluar dari grup tersebut." });
        return buildGroupsMenu(backPage).edit(ctx);
      }

      case "gbl": {
        const targetChatId = arg1;
        const backPage = Number(arg2) || 0;
        await applyBlacklistAndLeaveIfGroup(ctx.api, targetChatId, "Diblokir via Owner Dashboard");
        await ctx.answerCallbackQuery({ text: "🚫 Grup di-blacklist & bot keluar!" });
        return buildGroupsMenu(backPage).edit(ctx);
      }

      case "bl":
        clearOwnerPending(ctx.from.id);
        await ctx.answerCallbackQuery();
        return buildBlacklistMenu(Number(arg1) || 0).edit(ctx);

      case "bl_del": {
        const targetId = arg1;
        const page = Number(arg2) || 0;
        removeBlacklist(targetId);
        await ctx.answerCallbackQuery({ text: `✅ ${targetId} dihapus dari blacklist.` });
        return buildBlacklistMenu(page).edit(ctx);
      }

      case "bl_add":
        setOwnerPending(ctx.from.id, { action: "bl_add" });
        await ctx.answerCallbackQuery();
        return new RichMessageBuilder()
          .addHeading("➕ Tambah Global Blacklist")
          .addParagraph("Kirim target dengan format: `<id> [alasan]`")
          .addQuote([
            "Contoh:",
            "• 123456789 Spammer di banyak grup",
            "• -1001234567890 Grup abuse / spam",
            "",
            "ID diawali tanda minus (-) otomatis dideteksi sebagai Grup dan bot akan langsung keluar dari grup tersebut.",
          ])
          .addButtonRow([{ label: "❌ Batal", callbackData: "own:bl:0", style: "danger" }])
          .edit(ctx);

      case "backup": {
        await ctx.answerCallbackQuery({ text: "⏳ Membuat & mengirim snapshot DB..." });
        const result = await sendDbBackup(ctx.api, { trigger: "manual" });
        if (!result.ok) {
          await ctx.reply(
            result.reason === "already_running"
              ? "⏳ Proses backup sedang berjalan."
              : "⚠️ Gagal mengirim backup DB. Cek log terminal."
          );
        }
        return;
      }

      case "bc": {
        if (isBroadcastRunning) {
          return ctx.answerCallbackQuery({
            text: "⏳ Broadcast sedang berlangsung, tunggu sampai selesai.",
            show_alert: true,
          });
        }
        const activeCount = getAllActiveGroupIds().length;
        if (activeCount === 0) {
          return ctx.answerCallbackQuery({
            text: "Belum ada grup aktif untuk menerima broadcast.",
            show_alert: true,
          });
        }
        setOwnerPending(ctx.from.id, { action: "bc_compose" });
        await ctx.answerCallbackQuery();
        return new RichMessageBuilder()
          .addHeading("📢 Broadcast ke Semua Grup Aktif")
          .addParagraph(
            `Kirim pesan yang ingin kamu siarkan ke ${activeCount} grup aktif (bisa berupa teks, foto + caption, atau media lainnya).`
          )
          .addQuote("Pesanmu akan tampil di preview konfirmasi dulu sebelum benar-benar dikirim.")
          .addButtonRow([{ label: "❌ Batal", callbackData: "own:home", style: "danger" }])
          .edit(ctx);
      }

      case "bc_cancel":
        clearOwnerPending(ctx.from.id);
        await ctx.answerCallbackQuery({ text: "Broadcast dibatalkan." });
        return buildOwnerDashboard().edit(ctx);

      case "bc_send": {
        if (isBroadcastRunning) {
          return ctx.answerCallbackQuery({
            text: "⏳ Broadcast sedang berjalan.",
            show_alert: true,
          });
        }

        const pending = getOwnerPending(ctx.from.id);
        if (!pending || pending.action !== "bc_confirm") {
          return ctx.answerCallbackQuery({
            text: "Sesi broadcast sudah kedaluwarsa. Mulai ulang dari Dashboard.",
            show_alert: true,
          });
        }

        const { fromChatId, messageId } = pending;
        clearOwnerPending(ctx.from.id);
        const groupIds = getAllActiveGroupIds();

        if (groupIds.length === 0) {
          await ctx.answerCallbackQuery({ text: "Tidak ada grup aktif.", show_alert: true });
          return buildOwnerDashboard().edit(ctx);
        }

        isBroadcastRunning = true;
        await ctx.answerCallbackQuery({ text: `🚀 Mengirim ke ${groupIds.length} grup...` });
        await ctx
          .editMessageText(
            `🚀 <b>Broadcast sedang berjalan...</b>\nTarget: <code>${groupIds.length} grup aktif</code>`,
            { parse_mode: "HTML" }
          )
          .catch(() => {});

        const startedAt = Date.now();
        let successCount = 0;
        let failedCount = 0;
        let deactivatedCount = 0;

        try {
          for (const targetChatId of groupIds) {
            try {
              await ctx.api.copyMessage(targetChatId, fromChatId, messageId);
              successCount += 1;
            } catch (err) {
              failedCount += 1;
              if (isGroupGoneError(err)) {
                setGroupActive(targetChatId, false);
                deactivatedCount += 1;
              }
              logger.warn("BROADCAST", `Gagal kirim ke grup ${targetChatId}`, err);
            }
            await sleep(BROADCAST_DELAY_MS);
          }
        } finally {
          isBroadcastRunning = false;
        }

        const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);
        logger.ok("BROADCAST", "Broadcast selesai", {
          total: groupIds.length,
          ok: successCount,
          fail: failedCount,
          deactivated: deactivatedCount,
        });

        await new RichMessageBuilder()
          .addHeading("📢 Laporan Broadcast Selesai")
          .addTable(
            ["Ringkasan", "Jumlah"],
            [
              ["Total Target", `${groupIds.length} grup`],
              ["Berhasil Terkirim", `${successCount} grup`],
              ["Gagal", `${failedCount} grup (${deactivatedCount} ditandai nonaktif)`],
              ["Durasi", `${elapsedSec} detik`],
            ]
          )
          .addButtonRow([{ label: "⬅️ Kembali ke Dashboard", callbackData: "own:home", style: "primary" }])
          .send(ctx);
        return;
      }

      default:
        await ctx.answerCallbackQuery();
    }
  });

  // 6. Tangkap input PM khusus sesi Owner Dashboard (blacklist add & broadcast compose)
  bot.on("message", async (ctx, next) => {
    if (ctx.chat.type !== "private" || !ctx.from || !isGlobalOwner(ctx.from.id)) {
      return next();
    }

    const pending = getOwnerPending(ctx.from.id);
    if (!pending) return next();

    if (ctx.message.text?.startsWith("/")) return next();

    if (pending.action === "bl_add") {
      const text = (ctx.message.text || "").trim();
      const parts = text ? text.split(/\s+/) : [];
      const targetId = parts[0];

      if (!targetId || !/^-?\d{5,18}$/.test(targetId)) {
        return ctx.reply(
          "⚠️ Format tidak valid. Kirim `<id> [alasan]` (contoh: `123456789 spammer` atau `-1001234567890 grup abuse`).",
          { parse_mode: "Markdown" }
        );
      }

      if (isGlobalOwner(targetId)) {
        return ctx.reply("⛔ Tidak bisa mem-blacklist Global Owner sendiri.");
      }

      const reason = parts.slice(1).join(" ").trim() || "Diblokir via Owner Dashboard";
      const res = await applyBlacklistAndLeaveIfGroup(ctx.api, targetId, reason);
      clearOwnerPending(ctx.from.id);

      await ctx.reply(
        `🚫 <b>${res.type === "group" ? "Grup" : "User"}</b> <code>${esc(res.targetId)}</code> berhasil ditambahkan ke Global Blacklist!`,
        { parse_mode: "HTML" }
      );
      return buildBlacklistMenu(0).send(ctx);
    }

    if (pending.action === "bc_compose") {
      const activeCount = getAllActiveGroupIds().length;
      setOwnerPending(ctx.from.id, {
        action: "bc_confirm",
        fromChatId: ctx.chat.id,
        messageId: ctx.message.message_id,
      });

      return new RichMessageBuilder()
        .addHeading("👁 Konfirmasi Broadcast")
        .addParagraph(
          `Pesan yang baru kamu kirim siap disiarkan ke ${activeCount} grup aktif (format teks, media, dan caption dipertahankan utuh).`
        )
        .addButtonRow([
          { label: `🚀 Kirim ke ${activeCount} Grup`, callbackData: "own:bc_send", style: "success" },
          { label: "❌ Batal", callbackData: "own:bc_cancel", style: "danger" },
        ])
        .send(ctx);
    }

    return next();
  });
}
