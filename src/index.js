import { Bot } from "grammy";
import { env } from "./config/env.js";
import { registerBackupCommand, startDbBackupScheduler } from "./core/backup.js";
import { isBlacklisted } from "./core/db.js";
import { installRuntimeGuards, startBotWithGuard } from "./core/guard.js";
import { isGlobalOwner } from "./core/permissions.js";
import { logger } from "./lib/logger.js";
import { RichMessageBuilder, esc } from "./ui/RichMessageBuilder.js";
import { getMissingFsubChannels, registerFsubModule } from "./modules/fsub.js";
import { registerModerationModule } from "./modules/moderation.js";
import { registerOwnerModule } from "./modules/owner.js";
import { registerRulesModule } from "./modules/rules.js";
import { openSettingsMenu, registerSettingsModule } from "./modules/settings.js";
import { registerWelcomeModule } from "./modules/welcome.js";

const bot = new Bot(env.BOT_TOKEN);

// 0. Pasang Runtime Guard 24/7 (API 429 retry, error classifier, watchdog, graceful shutdown)
installRuntimeGuards(bot);

// 1. Middleware Global: Blokir user atau grup yang masuk blacklist
// (Kecualikan my_chat_member agar bot bisa otomatis leave saat dimasukkan ke grup blacklist)
bot.use(async (ctx, next) => {
  if (ctx.myChatMember) return next();
  if (ctx.from && isBlacklisted(ctx.from.id)) return;
  if (ctx.chat && isBlacklisted(ctx.chat.id)) return;
  await next();
});

// Helper: Tampilkan menu utama /start (dengan tombol Grup setelah lolos Fsub Channel)
async function sendStartHome(ctx) {
  const me = ctx.me;
  const addGroupUrl = `https://t.me/${me.username}?startgroup=true&admin=delete_messages+restrict_members+invite_users+change_info`;

  const ui = new RichMessageBuilder()
    .addHeading(`Halo, ${ctx.from.first_name}! ✨`)
    .addParagraph(
      "Saya Kayzen Assisten — bot manajemen grup modern untuk atur Welcome, Rules, dan Force Subscribe (Fsub) hingga 3 channel."
    )
    .addQuote("Klik tombol di bawah untuk memasukkan saya ke grup kamu, lalu ketik `/kz` di dalam grup.")
    .addButtonRow([{ label: "➕ Tambahkan ke Grup", url: addGroupUrl, style: "primary" }]);

  const footerRow = [];
  if (env.COMMUNITY_GROUP_URL) {
    footerRow.push({ label: "🎁 CLAIM PANEL GRATIS", url: env.COMMUNITY_GROUP_URL, style: "success" });
  }
  footerRow.push({ label: "👤 Owner", url: "https://t.me/MarketKayzen" });

  ui.addButtonRow(footerRow);
  await ui.send(ctx);
}

// Helper: Cek Global Fsub (Khusus Channel Wajib) sebelum user bisa pakai bot di PM
async function checkGlobalFsub(ctx, payload = "") {
  if (isGlobalOwner(ctx.from.id) || env.GLOBAL_FSUB.length === 0) {
    return true;
  }

  const missing = await getMissingFsubChannels(ctx.api, ctx.from.id, env.GLOBAL_FSUB);
  if (missing.length === 0) return true;

  const mention = `<a href="tg://user?id=${ctx.from.id}">${esc(ctx.from.first_name)}</a>`;

  const ui = new RichMessageBuilder()
    .addHeading("🔒 Akses Terkunci")
    .addRawHtml(
      `<blockquote>👋 Halo ${mention}! Terima kasih sudah menggunakan <b>Kayzen Assisten</b> 😊</blockquote>`
    )
    .addParagraph(
      "Biar kamu enggak ketinggalan info update fitur & pengumuman penting dari Kayzen Assisten, yuk gabung ke channel kami dulu di bawah ini. Kalau udah, tinggal klik tombol konfirmasi ya!"
    );

  missing.forEach((target) => {
    ui.addButtonRow([
      {
        label: `📢 Join ${target.title}`,
        url: target.url,
        style: "primary",
      },
    ]);
  });

  ui.addButtonRow([
    {
      label: "✅ Saya Sudah Join",
      callbackData: `gfsub:verify:${payload}`,
      style: "success",
    },
  ]);

  await ui.send(ctx);
  return false;
}

const GROUP_START_AUTOCLEAN_MS = 90_000;

function isExplicitBotStart(ctx) {
  const text = ctx.message?.text || "";
  const entity = ctx.message?.entities?.find((e) => e.type === "bot_command" && e.offset === 0);
  if (!entity) return false;
  const token = text.slice(entity.offset, entity.offset + entity.length).toLowerCase();
  const username = ctx.me?.username?.toLowerCase();
  return Boolean(username && token === `/start@${username}`);
}

async function syncBotCommands(botInstance) {
  try {
    await botInstance.api.setMyCommands(
      [
        { command: "start", description: "Mulai & buka menu utama bot" },
        { command: "id", description: "Cek User ID kamu" },
        { command: "cancel", description: "Batalkan input yang sedang berjalan" },
      ],
      { scope: { type: "all_private_chats" } }
    );

    await botInstance.api.setMyCommands(
      [
        { command: "rules", description: "Lihat aturan grup" },
        { command: "warns", description: "Cek status peringatan (warn)" },
        { command: "id", description: "Cek User ID & Chat ID grup" },
      ],
      { scope: { type: "all_group_chats" } }
    );

    await botInstance.api.setMyCommands(
      [
        { command: "kz", description: "Pengaturan grup di PM (Khusus Creator)" },
        { command: "ban", description: "Ban member dari grup" },
        { command: "mute", description: "Mute member (opsional: 10m/2h/1d)" },
        { command: "warn", description: "Beri peringatan ke member" },
        { command: "purge", description: "Hapus massal pesan (reply batas atas)" },
        { command: "rules", description: "Lihat aturan grup" },
        { command: "id", description: "Cek User ID & Chat ID grup" },
      ],
      { scope: { type: "all_chat_administrators" } }
    );

    // Menu khusus di PM Global Owner (terisolasi agar tidak gagal jika Owner belum pernah /start)
    if (env.OWNER_ID) {
      await botInstance.api
        .setMyCommands(
          [
            { command: "start", description: "Mulai & buka menu utama bot" },
            { command: "kzadmin", description: "Buka Dashboard Global Owner" },
            { command: "kzbackup", description: "Maintenance & backup database .db" },
            { command: "kzbl", description: "Tambah ID ke Global Blacklist" },
            { command: "kzunbl", description: "Hapus ID dari Global Blacklist" },
            { command: "id", description: "Cek User ID kamu" },
            { command: "cancel", description: "Batalkan input yang sedang berjalan" },
          ],
          { scope: { type: "chat", chat_id: env.OWNER_ID } }
        )
        .catch(() => {});
    }

    logger.ok("BOT", "Menu command Telegram disinkronkan per scope (PM / Grup / Admin / Owner)");
  } catch (err) {
    logger.warn("BOT", "Gagal menyinkronkan menu command Telegram", err);
  }
}

// 2. Command /start (Global Fsub + Deep Link /settings)
bot.command("start", async (ctx) => {
  if (ctx.chat.type !== "private") {
    // Di grup, abaikan /start polosan agar tidak bentrok dengan bot lain
    if (!isExplicitBotStart(ctx)) return;

    const sentMsg = await new RichMessageBuilder()
      .addParagraph("👋 Halo! Untuk mengatur grup ini, ketik `/kz` (khusus Pemilik Grup / Creator).")
      .addRawHtml("<i>Pesan ini akan terhapus otomatis dalam 1,5 menit.</i>")
      .send(ctx);

    const chatId = ctx.chat.id;
    const userMsgId = ctx.message?.message_id;
    const timer = setTimeout(() => {
      if (sentMsg?.message_id) ctx.api.deleteMessage(chatId, sentMsg.message_id).catch(() => {});
      if (userMsgId) ctx.api.deleteMessage(chatId, userMsgId).catch(() => {});
    }, GROUP_START_AUTOCLEAN_MS);
    timer.unref?.();
    return;
  }

  const payload = ctx.match?.trim() || "";
  const passed = await checkGlobalFsub(ctx, payload);
  if (!passed) return;

  if (payload.startsWith("set_")) {
    const targetChatId = payload.slice(4);
    if (targetChatId) {
      return openSettingsMenu(ctx, targetChatId);
    }
  }

  await sendStartHome(ctx);
});

// Callback verifikasi Global Fsub di PM
bot.callbackQuery(/^gfsub:verify:(.*)$/, async (ctx) => {
  const payload = ctx.match[1] || "";

  if (!isGlobalOwner(ctx.from.id) && env.GLOBAL_FSUB.length > 0) {
    const missing = await getMissingFsubChannels(ctx.api, ctx.from.id, env.GLOBAL_FSUB);
    if (missing.length > 0) {
      return ctx.answerCallbackQuery({
        text: `Kamu masih belum join ${missing.length} channel Join dulu ya!`,
        show_alert: true,
      });
    }
  }

  await ctx.answerCallbackQuery({ text: "✅ Verifikasi berhasil!" });
  await ctx.deleteMessage().catch(() => {});

  if (payload.startsWith("set_")) {
    const targetChatId = payload.slice(4);
    if (targetChatId) {
      return openSettingsMenu(ctx, targetChatId);
    }
  }

  await sendStartHome(ctx);
});

// 3. Command /id & /kzid
bot.command(["id", "kzid"], async (ctx) => {
  const userId = String(ctx.from?.id ?? "-");
  const chatId = String(ctx.chat?.id ?? "-");

  const rows = [["User ID", `\`${userId}\``]];
  const copyButtons = [{ label: "📋 Copy User ID", copyText: userId, style: "primary" }];

  if (ctx.chat.type !== "private") {
    rows.push(["Chat ID", `\`${chatId}\``]);
    copyButtons.push({ label: "📋 Copy Chat ID", copyText: chatId, style: "success" });
  }

  await new RichMessageBuilder()
    .addHeading("🆔 Informasi ID")
    .addTable(["Field", "Value"], rows)
    .addButtonRow(copyButtons)
    .send(ctx);
});

// 4. Daftarkan Modul
registerBackupCommand(bot);
registerOwnerModule(bot);
registerSettingsModule(bot);
registerFsubModule(bot);
registerModerationModule(bot);
registerRulesModule(bot);
registerWelcomeModule(bot);

// 5. Start Bot dengan Polling Supervisor 24/7
await startBotWithGuard(bot, (botInfo, { isReconnect }) => {
  if (!isReconnect) {
    logger.banner({
      botUsername: botInfo.username,
      nodeVersion: process.version,
      globalFsubCount: env.GLOBAL_FSUB.length,
      devAlert: env.DEV_ALERT,
      logLevel: env.LOG_LEVEL,
    });
    logger.ok("BOT", `Polling aktif — @${botInfo.username} Aktif`);
    void syncBotCommands(bot);
    startDbBackupScheduler(bot);
  } else {
    logger.ok("POLLING", `Reconnect berhasil — @${botInfo.username} kembali online`);
  }
});
