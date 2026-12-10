import { Bot } from "grammy";
import { env } from "./config/env.js";
import { isBlacklisted } from "./core/db.js";
import { isGlobalOwner } from "./core/permissions.js";
import { RichMessageBuilder, esc } from "./ui/RichMessageBuilder.js";
import { getMissingFsubChannels, registerFsubModule } from "./modules/fsub.js";
import { registerRulesModule } from "./modules/rules.js";
import { openSettingsMenu, registerSettingsModule } from "./modules/settings.js";
import { registerWelcomeModule } from "./modules/welcome.js";

const bot = new Bot(env.BOT_TOKEN);

// 1. Middleware Global: Blokir user atau grup yang masuk blacklist
bot.use(async (ctx, next) => {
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
    .addQuote("Klik tombol di bawah untuk memasukkan saya ke grup kamu, lalu ketik `/settings` di dalam grup.")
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
// 2. Command /start (Global Fsub + Deep Link /settings)
bot.command("start", async (ctx) => {
  if (ctx.chat.type !== "private") {
    return new RichMessageBuilder()
      .addParagraph("👋 Halo! Untuk mengatur grup, ketik `/settings` di grup ini.")
      .send(ctx);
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

// 3. Command /id
bot.command("id", async (ctx) => {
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
registerSettingsModule(bot);
registerFsubModule(bot);
registerRulesModule(bot);
registerWelcomeModule(bot);

// 5. Global Error Handler (Anti-Crash)
bot.catch((err) => {
  const ctx = err.ctx;
  console.error(`[BOT ERROR] Update ${ctx.update.update_id}:`, err.error?.message || err.error);
});

process.on("unhandledRejection", (reason) => {
  console.error("[UNHANDLED REJECTION]", reason);
});

process.on("uncaughtException", (err) => {
  console.error("[UNCAUGHT EXCEPTION]", err);
});

// 6. Graceful Shutdown
const stopBot = () => {
  console.log("\n[BOT] Mematikan Kayzen Assisten...");
  bot.stop();
  process.exit(0);
};
process.once("SIGINT", stopBot);
process.once("SIGTERM", stopBot);

// 7. Start Bot
bot.start({
  drop_pending_updates: true,
  onStart: (botInfo) => {
    console.log(`[BOT] Kayzen Assisten (@${botInfo.username}) aktif dan siap Ngagerengsengkeun Komunitas Tele wakokoaoaookwa`);
  },
});