import { getGroupConfig, updateGroupConfig } from "../core/db.js";
import { invalidateAdminCache, isGroupCreatorOrOwner } from "../core/permissions.js";
import { logger } from "../lib/logger.js";
import { RichMessageBuilder, esc } from "../ui/RichMessageBuilder.js";
import { formatWelcomeText } from "./welcome.js";

// Simpan state input admin yang lagi edit teks/banner/fsub di PM (TTL 5 menit)
const pendingInputs = new Map();
const INPUT_TTL_MS = 5 * 60 * 1000;

function setPendingInput(userId, chatId, action) {
  pendingInputs.set(Number(userId), {
    chatId: String(chatId),
    action,
    expiresAt: Date.now() + INPUT_TTL_MS,
  });
}

function getPendingInput(userId) {
  const entry = pendingInputs.get(Number(userId));
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    pendingInputs.delete(Number(userId));
    return null;
  }
  return entry;
}

function clearPendingInput(userId) {
  pendingInputs.delete(Number(userId));
}

function statusBadge(bool) {
  return bool ? "✅ Aktif" : "❌ Nonaktif";
}

function parseButtonLines(rawText) {
  const buttons = [];
  const validStyles = new Set(["primary", "success", "danger"]);
  const lines = rawText
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  for (const line of lines) {
    const parts = line.split("|").map((p) => p.trim());
    if (parts.length < 2) continue;

    const label = parts[0];
    const url = parts[1];
    if (!label || !/^https?:\/\//i.test(url)) continue;

    const extras = parts.slice(2).map((x) => x.toLowerCase());
    const style = extras.find((x) => validStyles.has(x)) || null;
    const sameRow = extras.includes("same");

    buttons.push({ label, url, ...(style ? { style } : {}), ...(sameRow ? { sameRow: true } : {}) });
  }

  return buttons;
}

/* ===========================
 * BUILDER MENU UI
 * =========================== */

function buildMainMenu(chatId) {
  const cfg = getGroupConfig(chatId);
  const title = cfg.title || `Grup ${chatId}`;
  const fsubModeLabel = cfg.fsub_mode === "mute" ? "Mute on Join" : "Delete on Chat";
  const warnActionLabel = cfg.warn_action === "ban" ? "Ban" : "Mute";

  return new RichMessageBuilder()
    .addHeading(`⚙️ Pengaturan: ${title}`)
    .addTable(
      ["Fitur", "Status"],
      [
        ["Welcome", statusBadge(cfg.welcome_enabled)],
        ["Clean Welcome", statusBadge(cfg.clean_welcome)],
        ["Clean Service", statusBadge(cfg.clean_service)],
        ["Fsub", `${statusBadge(cfg.fsub_enabled)} (${cfg.fsub_channels.length}/3 · ${fsubModeLabel})`],
        ["Moderasi", `${statusBadge(cfg.mod_enabled)} (Warn ${cfg.warn_limit}x → ${warnActionLabel})`],
        ["Anti-Link", statusBadge(cfg.antilink_enabled)],
      ]
    )
    .addButtonRow([
      { label: "👋 Welcome", callbackData: `set:welcome:${chatId}`, style: "primary" },
      { label: "📜 Rules", callbackData: `set:rules:${chatId}`, style: "primary" },
    ])
    .addButtonRow([
      { label: `🔒 Fsub (${cfg.fsub_channels.length}/3)`, callbackData: `set:fsub:${chatId}`, style: "primary" },
      { label: "🛡 Moderasi", callbackData: `set:mod:${chatId}`, style: "primary" },
    ])
    .addButtonRow([
      { label: "🔄 Refresh Admin", callbackData: `set:refresh:${chatId}` },
      { label: "❌ Tutup", callbackData: "set:close", style: "danger" },
    ]);
}

function buildModMenu(chatId) {
  const cfg = getGroupConfig(chatId);
  const title = cfg.title || `Grup ${chatId}`;
  const warnActionText = cfg.warn_action === "ban" ? "🚫 Ban" : "🔇 Mute";

  return new RichMessageBuilder()
    .addHeading(`🛡 Pengaturan Moderasi — ${title}`)
    .addTable(
      ["Opsi", "Nilai"],
      [
        ["Perintah Moderasi", statusBadge(cfg.mod_enabled)],
        ["Anti-Link", statusBadge(cfg.antilink_enabled)],
        ["Batas Warn", `${cfg.warn_limit}x peringatan`],
        ["Aksi Maks Warn", warnActionText],
      ]
    )
    .addQuote(
      "Perintah aktif di grup: /ban, /unban, /mute, /unmute, /warn, /unwarn, /warns, /purge (juga mendukung prefix /kz*).\n" +
        "Jika grup sudah memakai bot moderasi lain, matikan 'Perintah Moderasi' agar tidak bentrok."
    )
    .addButtonRow([
      {
        label: cfg.mod_enabled ? "🔴 Matikan Moderasi" : "🟢 Aktifkan Moderasi",
        callbackData: `set:m_toggle:${chatId}`,
        style: cfg.mod_enabled ? "danger" : "success",
      },
    ])
    .addButtonRow([
      {
        label: cfg.antilink_enabled ? "🔗 Anti-Link: ON" : "🔗 Anti-Link: OFF",
        callbackData: `set:m_antilink:${chatId}`,
        style: cfg.antilink_enabled ? "success" : "primary",
      },
    ])
    .addButtonRow([
      {
        label: `⚠️ Batas Warn: ${cfg.warn_limit}x`,
        callbackData: `set:m_wlimit:${chatId}`,
        style: "primary",
      },
      {
        label: `⚖️ Aksi: ${cfg.warn_action === "ban" ? "Ban" : "Mute"}`,
        callbackData: `set:m_waction:${chatId}`,
        style: "primary",
      },
    ])
    .addButtonRow([{ label: "⬅️ Kembali", callbackData: `set:home:${chatId}` }]);
}

function buildWelcomeMenu(chatId) {
  const cfg = getGroupConfig(chatId);
  const title = cfg.title || `Grup ${chatId}`;

  const ui = new RichMessageBuilder()
    .addHeading(`👋 Pengaturan Welcome — ${title}`)
    .addTable(
      ["Opsi", "Nilai"],
      [
        ["Status Welcome", statusBadge(cfg.welcome_enabled)],
        ["Clean Welcome", statusBadge(cfg.clean_welcome)],
        ["Clean Service", statusBadge(cfg.clean_service)],
        ["Banner", cfg.welcome_media ? "✅ Terpasang" : "❌ Tidak ada"],
        ["Tombol Custom", `${cfg.welcome_buttons.length} tombol`],
      ]
    )
    .addButtonRow([
      {
        label: cfg.welcome_enabled ? "🔴 Matikan Welcome" : "🟢 Aktifkan Welcome",
        callbackData: `set:w_toggle:${chatId}`,
        style: cfg.welcome_enabled ? "danger" : "success",
      },
    ])
    .addButtonRow([
      {
        label: `Clean Welcome: ${cfg.clean_welcome ? "ON" : "OFF"}`,
        callbackData: `set:w_clean:${chatId}`,
      },
      {
        label: `Clean Service: ${cfg.clean_service ? "ON" : "OFF"}`,
        callbackData: `set:w_service:${chatId}`,
      },
    ])
    .addButtonRow([
      { label: "✏️ Edit Teks", callbackData: `set:w_text:${chatId}`, style: "primary" },
      { label: "🖼 Set Banner", callbackData: `set:w_media:${chatId}`, style: "primary" },
    ])
    .addButtonRow([
      { label: "🔘 Atur Tombol", callbackData: `set:w_btns:${chatId}` },
      { label: "👁 Preview", callbackData: `set:w_preview:${chatId}`, style: "success" },
    ]);

  if (cfg.welcome_media) {
    ui.addButtonRow([
      { label: "🗑 Hapus Banner", callbackData: `set:w_delmedia:${chatId}`, style: "danger" },
    ]);
  }

  ui.addButtonRow([{ label: "⬅️ Kembali", callbackData: `set:home:${chatId}` }]);
  return ui;
}

function buildRulesMenu(chatId) {
  const cfg = getGroupConfig(chatId);
  const title = cfg.title || `Grup ${chatId}`;
  const preview =
    cfg.rules_text.length > 350 ? `${cfg.rules_text.slice(0, 350)}...` : cfg.rules_text;

  return new RichMessageBuilder()
    .addHeading(`📜 Pengaturan Rules — ${title}`)
    .addRawHtml(`<blockquote>${preview}</blockquote>`)
    .addButtonRow([
      { label: "✏️ Edit Rules", callbackData: `set:r_edit:${chatId}`, style: "primary" },
      { label: "🗑 Reset Rules", callbackData: `set:r_reset:${chatId}`, style: "danger" },
    ])
    .addButtonRow([{ label: "⬅️ Kembali", callbackData: `set:home:${chatId}` }]);
}

function buildFsubMenu(chatId) {
  const cfg = getGroupConfig(chatId);
  const title = cfg.title || `Grup ${chatId}`;
  const modeText = cfg.fsub_mode === "mute" ? "🔇 Mute on Join" : "🗑 Delete on Chat";

  const rows = [
    ["Status Fsub", statusBadge(cfg.fsub_enabled)],
    ["Mode", modeText],
    ["Channel Wajib", `${cfg.fsub_channels.length} / 3`],
  ];

  const ui = new RichMessageBuilder()
    .addHeading(`🔒 Pengaturan Fsub — ${title}`)
    .addTable(["Opsi", "Nilai"], rows);

  if (cfg.fsub_channels.length > 0) {
    const chList = cfg.fsub_channels
      .map((ch, i) => `${i + 1}. ${ch.title || ch.id} (${ch.url})`)
      .join("\n");
    ui.addQuote(chList);
  } else {
    ui.addQuote("Belum ada channel Fsub yang dipasang.");
  }

  ui.addButtonRow([
    {
      label: cfg.fsub_enabled ? "🔴 Matikan Fsub" : "🟢 Aktifkan Fsub",
      callbackData: `set:f_toggle:${chatId}`,
      style: cfg.fsub_enabled ? "danger" : "success",
    },
  ]);

  ui.addButtonRow([
    {
      label: `🔁 Ganti Mode (${cfg.fsub_mode === "mute" ? "Mute" : "Delete"})`,
      callbackData: `set:f_mode:${chatId}`,
      style: "primary",
    },
  ]);

  if (cfg.fsub_channels.length < 3) {
    ui.addButtonRow([
      {
        label: `➕ Tambah Channel (${cfg.fsub_channels.length}/3)`,
        callbackData: `set:f_add:${chatId}`,
        style: "success",
      },
    ]);
  }

  cfg.fsub_channels.forEach((ch, idx) => {
    ui.addButtonRow([
      {
        label: `🗑 Hapus: ${ch.title || ch.id}`,
        callbackData: `set:f_del:${chatId}:${idx}`,
        style: "danger",
      },
    ]);
  });

  ui.addButtonRow([{ label: "⬅️ Kembali", callbackData: `set:home:${chatId}` }]);
  return ui;
}

function buildChannelPickerKeyboard() {
  return {
    keyboard: [
      [
        {
          text: "📢 Pilih Channel",
          style: "primary",
          request_chat: {
            request_id: 101,
            chat_is_channel: true,
            request_title: true,
            request_username: true,
          },
        },
      ],
      [{ text: "❌ Batal", style: "danger" }],
    ],
    resize_keyboard: true,
    one_time_keyboard: true,
  };
}

async function registerFsubChannel(ctx, chatId, channelTarget) {
  try {
    const chatInfo = await ctx.api.getChat(channelTarget);

    if (chatInfo.type !== "channel") {
      return ctx.reply(
        "⚠️ Target yang dipilih bukan <b>Channel</b>. Pilih channel yang valid ya.",
        { parse_mode: "HTML" }
      );
    }

    const botMember = await ctx.api.getChatMember(chatInfo.id, ctx.me.id);
    if (!["administrator", "creator"].includes(botMember.status)) {
      return ctx.reply(
        `⚠️ Bot belum menjadi <b>Admin</b> di <b>${esc(chatInfo.title || String(channelTarget))}</b>.\n` +
          `Jadikan bot sebagai Admin di channel tersebut dulu, lalu pilih ulang tombol <b>📢 Pilih Channel</b> ya!`,
        { parse_mode: "HTML" }
      );
    }

    const cfg = getGroupConfig(chatId);
    const alreadyExists = cfg.fsub_channels.some((c) => String(c.id) === String(chatInfo.id));
    if (alreadyExists) {
      clearPendingInput(ctx.from.id);
      await ctx.reply("ℹ️ Channel tersebut sudah terdaftar di daftar Fsub.", {
        reply_markup: { remove_keyboard: true },
      });
      return buildFsubMenu(chatId).send(ctx);
    }

    let url = chatInfo.username
      ? `https://t.me/${chatInfo.username}`
      : chatInfo.invite_link || "";

    // Fallback: generate invite link otomatis jika channel private belum punya link utama
    if (!url && botMember.can_invite_users) {
      url = await ctx.api.exportChatInviteLink(chatInfo.id).catch(() => "");
    }

    if (!url) {
      return ctx.reply(
        "⚠️ Channel private ini belum punya invite link aktif. Buat invite link dulu di pengaturan channel (atau beri bot izin <b>Invite Users</b>), lalu coba lagi.",
        { parse_mode: "HTML" }
      );
    }

    const channelTitle = chatInfo.title || String(channelTarget);
    const updatedChannels = [
      ...cfg.fsub_channels,
      { id: String(chatInfo.id), title: channelTitle, url },
    ].slice(0, 3);

    updateGroupConfig(chatId, { fsub_channels: updatedChannels });
    clearPendingInput(ctx.from.id);

    await ctx.reply(
      `✅ Channel <b>${esc(channelTitle)}</b> (<code>${esc(String(chatInfo.id))}</code>) berhasil ditambahkan ke Fsub!`,
      {
        parse_mode: "HTML",
        reply_markup: { remove_keyboard: true },
      }
    );
    return buildFsubMenu(chatId).send(ctx);
  } catch (err) {
    logger.warn("SETTINGS", `Gagal akses channel Fsub (${channelTarget})`, err);
    return ctx.reply(
      "⚠️ Gagal mengakses channel tersebut. Pastikan channel valid dan bot sudah dijadikan <b>Admin</b> di channel itu, atau pakai tombol <b>📢 Pilih Channel</b> di bawah.",
      { parse_mode: "HTML" }
    );
  }
}

/* ===========================
 * ENTRY POINT DEEP LINK PM
 * =========================== */

export async function openSettingsMenu(ctx, chatId) {
  const allowed = await isGroupCreatorOrOwner(ctx.api, chatId, ctx.from.id);
  if (!allowed) {
    return new RichMessageBuilder()
      .addParagraph("⛔ Akses ditolak. Hanya Pemilik Grup (Creator) yang bisa membuka pengaturan bot ini.")
      .send(ctx);
  }

  // Sinkronkan judul grup terbaru ke SQLite
  try {
    const chat = await ctx.api.getChat(chatId);
    if (chat?.title) {
      updateGroupConfig(chatId, { title: chat.title });
    }
  } catch {
    // Abaikan jika gagal fetch info chat
  }

  clearPendingInput(ctx.from.id);
  await buildMainMenu(chatId).send(ctx);
}

/* ===========================
 * REGISTER MODULE
 * =========================== */

const GROUP_AUTOCLEAN_MS = 90_000;

function getCommandToken(ctx) {
  const text = ctx.message?.text || "";
  const entity = ctx.message?.entities?.find((e) => e.type === "bot_command" && e.offset === 0);
  if (!entity) return "";
  return text.slice(entity.offset, entity.offset + entity.length).toLowerCase();
}

function isTargetedSettingsCommand(ctx) {
  const token = getCommandToken(ctx);
  if (token.startsWith("/kz")) return true;
  const username = ctx.me?.username?.toLowerCase();
  return Boolean(username && token === `/settings@${username}`);
}

function scheduleAutoClean(ctx, botMessageId) {
  const chatId = ctx.chat?.id;
  const userMessageId = ctx.message?.message_id;
  if (!chatId) return;

  const timer = setTimeout(() => {
    if (botMessageId) {
      ctx.api.deleteMessage(chatId, botMessageId).catch(() => {});
    }
    if (userMessageId) {
      ctx.api.deleteMessage(chatId, userMessageId).catch(() => {});
    }
  }, GROUP_AUTOCLEAN_MS);

  timer.unref?.();
}

export function registerSettingsModule(bot) {
  // 1. Command pengaturan grup: /kz, /kzsettings (unik), atau /settings@usernamebot (anti-bentrok)
  bot.command(["kz", "kzsettings", "settings"], async (ctx) => {
    if (ctx.chat.type === "private") {
      return new RichMessageBuilder()
        .addParagraph("Jalankan perintah `/kz` langsung di dalam grup yang ingin kamu atur.")
        .send(ctx);
    }

    // Di grup, abaikan /settings polosan agar tidak bentrok dengan bot lain
    if (!isTargetedSettingsCommand(ctx)) return;

    // Jika Creator menyalakan Remain Anonymous di grup, izinkan memunculkan tombol deep link
    // lalu verifikasi ketat tetap dilakukan pakai User ID asli saat membuka PM
    const isAnonymousGroupAdmin = ctx.message?.sender_chat?.id === ctx.chat.id;
    const allowed =
      isAnonymousGroupAdmin || (await isGroupCreatorOrOwner(ctx.api, ctx.chat.id, ctx.from?.id));

    if (!allowed) {
      const deniedMsg = await new RichMessageBuilder()
        .addParagraph("⛔ Akses ditolak. Hanya Pemilik Grup (Creator) yang bisa membuka pengaturan bot ini.")
        .addRawHtml("<i>Pesan ini akan terhapus otomatis dalam 1,5 menit.</i>")
        .send(ctx);
      scheduleAutoClean(ctx, deniedMsg?.message_id);
      return;
    }

    updateGroupConfig(ctx.chat.id, { title: ctx.chat.title || "" });
    const deepLink = `https://t.me/${ctx.me.username}?start=set_${ctx.chat.id}`;

    const sentMsg = await new RichMessageBuilder()
      .addHeading(`⚙️ Pengaturan ${ctx.chat.title || "Grup"}`)
      .addParagraph("Klik tombol di bawah untuk mengatur Welcome, Rules, dan Fsub secara privat lewat PM bot.")
      .addRawHtml("<i>Pesan ini akan terhapus otomatis dalam 1,5 menit.</i>")
      .addButtonRow([{ label: "⚙️ Buka Pengaturan di PM", url: deepLink, style: "primary" }])
      .send(ctx);

    scheduleAutoClean(ctx, sentMsg?.message_id);
  });

  // 2. Command /cancel di PM buat batalin input
  bot.command("cancel", async (ctx) => {
    if (ctx.chat.type !== "private") return;
    const pending = getPendingInput(ctx.from.id);
    if (!pending) return;

    clearPendingInput(ctx.from.id);
    if (pending.action === "fsub_add") {
      await ctx.reply("❎ Penambahan channel Fsub dibatalkan.", {
        reply_markup: { remove_keyboard: true },
      });
    }
    await buildMainMenu(pending.chatId).send(ctx);
  });

  // 3. Callback Query Navigasi & Toggle
  bot.callbackQuery(/^set:/, async (ctx) => {
    const parts = ctx.callbackQuery.data.split(":");
    const action = parts[1];
    const chatId = parts[2];
    const extra = parts[3];

    if (action === "close") {
      clearPendingInput(ctx.from.id);
      await ctx.answerCallbackQuery();
      await ctx.deleteMessage().catch(() => {});
      return;
    }

    if (!chatId) {
      return ctx.answerCallbackQuery({ text: "Data grup tidak valid.", show_alert: true });
    }

    // Kunci penuh panel /settings: hanya Global Owner & Creator grup
    const allowed = await isGroupCreatorOrOwner(ctx.api, chatId, ctx.from.id);

    if (!allowed) {
      return ctx.answerCallbackQuery({
        text: "⛔ Akses ditolak. Hanya Pemilik Grup (Creator) yang bisa mengatur bot ini.",
        show_alert: true,
      });
    }

    const cfg = getGroupConfig(chatId);

    switch (action) {
      case "home":
        clearPendingInput(ctx.from.id);
        await ctx.answerCallbackQuery();
        return buildMainMenu(chatId).edit(ctx);

      case "refresh":
        invalidateAdminCache(chatId);
        await ctx.answerCallbackQuery({ text: "✅ Cache admin grup berhasil diperbarui!" });
        return buildMainMenu(chatId).edit(ctx);

      /* --- WELCOME --- */
      case "welcome":
        clearPendingInput(ctx.from.id);
        await ctx.answerCallbackQuery();
        return buildWelcomeMenu(chatId).edit(ctx);

      case "w_toggle":
        updateGroupConfig(chatId, { welcome_enabled: !cfg.welcome_enabled });
        await ctx.answerCallbackQuery({ text: "Status Welcome diperbarui!" });
        return buildWelcomeMenu(chatId).edit(ctx);

      case "w_clean":
        updateGroupConfig(chatId, { clean_welcome: !cfg.clean_welcome });
        await ctx.answerCallbackQuery({ text: "Clean Welcome diperbarui!" });
        return buildWelcomeMenu(chatId).edit(ctx);

      case "w_service":
        updateGroupConfig(chatId, { clean_service: !cfg.clean_service });
        await ctx.answerCallbackQuery({ text: "Clean Service diperbarui!" });
        return buildWelcomeMenu(chatId).edit(ctx);

      case "w_delmedia":
        updateGroupConfig(chatId, { welcome_media: "" });
        await ctx.answerCallbackQuery({ text: "Banner Welcome dihapus!" });
        return buildWelcomeMenu(chatId).edit(ctx);

      case "w_preview": {
        await ctx.answerCallbackQuery({ text: "Mengirim preview..." });
        const text = formatWelcomeText(cfg.welcome_text, ctx.from, cfg.title || "Nama Grup", chatId);
        const ui = new RichMessageBuilder()
          .addRawHtml(text)
          .addCustomButtons(cfg.welcome_buttons);
        if (cfg.welcome_media) ui.setBanner(cfg.welcome_media, "photo");
        return ui.send(ctx);
      }

      case "w_text":
        setPendingInput(ctx.from.id, chatId, "welcome_text");
        await ctx.answerCallbackQuery();
        return new RichMessageBuilder()
          .addHeading("✏️ Edit Teks Welcome")
          .addParagraph("Kirim teks Welcome baru di chat ini. Mendukung format HTML (`<b>`, `<i>`, `<code>`, `<blockquote>`).")
          .addQuote([
            "Variabel otomatis:",
            "• {mention} — Tag member baru",
            "• {first} — Nama depan member",
            "• {username} — Username member",
            "• {chatname} — Nama grup",
            "• {id} / {chatid} — User ID & Group ID",
          ])
          .addButtonRow([{ label: "❌ Batal", callbackData: `set:welcome:${chatId}`, style: "danger" }])
          .edit(ctx);

      case "w_media":
        setPendingInput(ctx.from.id, chatId, "welcome_media");
        await ctx.answerCallbackQuery();
        return new RichMessageBuilder()
          .addHeading("🖼 Set Banner Welcome")
          .addParagraph("Kirim **link gambar** (disarankan dari Catbox `https://files.catbox.moe/...`) atau kirim **foto** langsung di chat ini.")
          .addButtonRow([{ label: "❌ Batal", callbackData: `set:welcome:${chatId}`, style: "danger" }])
          .edit(ctx);

      case "w_btns":
        setPendingInput(ctx.from.id, chatId, "welcome_buttons");
        await ctx.answerCallbackQuery();
        return new RichMessageBuilder()
          .addHeading("🔘 Atur Tombol Welcome")
          .addParagraph("Kirim daftar tombol dengan format 1 baris per tombol:\n`Label | https://link.com | warna | same`")
          .addQuote([
            "Contoh:",
            "🤖 Buka Bot | https://t.me/kaizencpanel_bot | primary",
            "📢 Channel | https://t.me/infokayzen | success | same",
            "👤 Admin | https://t.me/MarketKayzen",
            "",
            "Warna: primary (biru), success (hijau), danger (merah).",
            "Tambahkan `same` agar sejajar dengan tombol sebelumnya.",
            "Kirim `hapus` untuk menghapus semua tombol.",
          ])
          .addButtonRow([{ label: "❌ Batal", callbackData: `set:welcome:${chatId}`, style: "danger" }])
          .edit(ctx);

      /* --- RULES --- */
      case "rules":
        clearPendingInput(ctx.from.id);
        await ctx.answerCallbackQuery();
        return buildRulesMenu(chatId).edit(ctx);

      case "r_edit":
        setPendingInput(ctx.from.id, chatId, "rules_text");
        await ctx.answerCallbackQuery();
        return new RichMessageBuilder()
          .addHeading("✏️ Edit Aturan Grup (Rules)")
          .addParagraph("Kirim teks aturan grup yang baru di chat ini (mendukung HTML seperti `<b>`, `<i>`, `<code>`).")
          .addButtonRow([{ label: "❌ Batal", callbackData: `set:rules:${chatId}`, style: "danger" }])
          .edit(ctx);

      case "r_reset":
        updateGroupConfig(chatId, { rules_text: "Belum ada aturan grup yang ditetapkan." });
        await ctx.answerCallbackQuery({ text: "Rules berhasil di-reset!" });
        return buildRulesMenu(chatId).edit(ctx);

      /* --- FSUB --- */
      case "fsub":
        clearPendingInput(ctx.from.id);
        await ctx.answerCallbackQuery();
        return buildFsubMenu(chatId).edit(ctx);

      case "f_toggle":
        updateGroupConfig(chatId, { fsub_enabled: !cfg.fsub_enabled });
        await ctx.answerCallbackQuery({ text: "Status Fsub diperbarui!" });
        return buildFsubMenu(chatId).edit(ctx);

      case "f_mode": {
        const nextMode = cfg.fsub_mode === "mute" ? "delete" : "mute";
        updateGroupConfig(chatId, { fsub_mode: nextMode });
        await ctx.answerCallbackQuery({
          text: `Mode Fsub diubah ke: ${nextMode === "mute" ? "Mute on Join" : "Delete on Chat"}`,
        });
        return buildFsubMenu(chatId).edit(ctx);
      }

      case "f_add":
        if (cfg.fsub_channels.length >= 3) {
          return ctx.answerCallbackQuery({ text: "Maksimal 3 channel Fsub per grup!", show_alert: true });
        }
        setPendingInput(ctx.from.id, chatId, "fsub_add");
        await ctx.answerCallbackQuery();
        await new RichMessageBuilder()
          .addHeading("➕ Tambah Channel Fsub")
          .addParagraph(
            "Klik tombol 📢 Pilih Channel di bawah untuk ambil ID channel otomatis, atau ketik manual `@username` / ID (`-100xxx`)."
          )
          .addQuote(
            "Pastikan bot ini sudah dijadikan Admin di channel yang kamu pilih agar bot bisa mengecek status member."
          )
          .edit(ctx);

        return ctx.reply("👇 Pilih channel langsung dari daftar di bawah ini:", {
          reply_markup: buildChannelPickerKeyboard(),
        });

      case "f_del": {
        const idx = Number(extra);
        const updated = cfg.fsub_channels.filter((_, i) => i !== idx);
        updateGroupConfig(chatId, { fsub_channels: updated });
        await ctx.answerCallbackQuery({ text: "Channel Fsub dihapus!" });
        return buildFsubMenu(chatId).edit(ctx);
      }

      /* --- MODERASI --- */
      case "mod":
        clearPendingInput(ctx.from.id);
        await ctx.answerCallbackQuery();
        return buildModMenu(chatId).edit(ctx);

      case "m_toggle":
        updateGroupConfig(chatId, { mod_enabled: !cfg.mod_enabled });
        await ctx.answerCallbackQuery({ text: "Status Moderasi diperbarui!" });
        return buildModMenu(chatId).edit(ctx);

      case "m_antilink":
        updateGroupConfig(chatId, { antilink_enabled: !cfg.antilink_enabled });
        await ctx.answerCallbackQuery({ text: "Status Anti-Link diperbarui!" });
        return buildModMenu(chatId).edit(ctx);

      case "m_wlimit": {
        const nextLimit = cfg.warn_limit >= 5 ? 2 : cfg.warn_limit + 1;
        updateGroupConfig(chatId, { warn_limit: nextLimit });
        await ctx.answerCallbackQuery({ text: `Batas Warn diubah menjadi ${nextLimit}x` });
        return buildModMenu(chatId).edit(ctx);
      }

      case "m_waction": {
        const nextAction = cfg.warn_action === "mute" ? "ban" : "mute";
        updateGroupConfig(chatId, { warn_action: nextAction });
        await ctx.answerCallbackQuery({
          text: `Aksi Maks Warn diubah ke: ${nextAction === "ban" ? "Ban" : "Mute"}`,
        });
        return buildModMenu(chatId).edit(ctx);
      }

      default:
        await ctx.answerCallbackQuery();
    }
  });

  // 4. Tangkap Input Teks / Foto di PM saat admin sedang edit setting
  bot.on("message", async (ctx, next) => {
    if (ctx.chat.type !== "private" || !ctx.from) return next();

    const pending = getPendingInput(ctx.from.id);
    if (!pending) return next();

    // Lewati jika user kirim command baru (misal /start atau /cancel)
    if (ctx.message.text?.startsWith("/")) return next();

    const { chatId, action } = pending;
    const allowed = await isGroupCreatorOrOwner(ctx.api, chatId, ctx.from.id);
    if (!allowed) {
      clearPendingInput(ctx.from.id);
      return ctx.reply("⛔ Akses ditolak. Hanya Pemilik Grup (Creator) yang bisa mengatur bot ini.", {
        reply_markup: { remove_keyboard: true },
      });
    }

    const text = ctx.message.text?.trim() || "";

    if (action === "welcome_text") {
      if (!text) return ctx.reply("Kirim berupa teks ya.");
      updateGroupConfig(chatId, { welcome_text: text });
      clearPendingInput(ctx.from.id);
      await ctx.reply("✅ Teks Welcome berhasil disimpan!");
      return buildWelcomeMenu(chatId).send(ctx);
    }

    if (action === "welcome_media") {
      let media = "";
      if (ctx.message.photo?.length) {
        media = ctx.message.photo[ctx.message.photo.length - 1].file_id;
      } else if (/^https?:\/\/.+/i.test(text)) {
        media = text;
      } else {
        return ctx.reply("Kirim link gambar (`https://...`) atau kirim foto langsung ya.");
      }

      updateGroupConfig(chatId, { welcome_media: media });
      clearPendingInput(ctx.from.id);
      await ctx.reply("✅ Banner Welcome berhasil dipasang!");
      return buildWelcomeMenu(chatId).send(ctx);
    }

    if (action === "welcome_buttons") {
      if (text.toLowerCase() === "hapus") {
        updateGroupConfig(chatId, { welcome_buttons: [] });
        clearPendingInput(ctx.from.id);
        await ctx.reply("✅ Semua tombol Welcome berhasil dihapus!");
        return buildWelcomeMenu(chatId).send(ctx);
      }

      const parsed = parseButtonLines(text);
      if (parsed.length === 0) {
        return ctx.reply(
          "⚠️ Format tombol tidak valid. Gunakan format:\n`Icon | https://link.com | primary`",
          { parse_mode: "Markdown" }
        );
      }

      updateGroupConfig(chatId, { welcome_buttons: parsed });
      clearPendingInput(ctx.from.id);
      await ctx.reply(`✅ ${parsed.length} tombol Welcome berhasil disimpan!`);
      return buildWelcomeMenu(chatId).send(ctx);
    }

    if (action === "rules_text") {
      if (!text) return ctx.reply("Kirim berupa teks ya.");
      updateGroupConfig(chatId, { rules_text: text });
      clearPendingInput(ctx.from.id);
      await ctx.reply("✅ Aturan grup berhasil diperbarui!");
      return buildRulesMenu(chatId).send(ctx);
    }

    if (action === "fsub_add") {
      if (text === "❌ Batal") {
        clearPendingInput(ctx.from.id);
        await ctx.reply("❎ Penambahan channel Fsub dibatalkan.", {
          reply_markup: { remove_keyboard: true },
        });
        return buildFsubMenu(chatId).send(ctx);
      }

      if (ctx.message.chat_shared?.chat_id) {
        return registerFsubChannel(ctx, chatId, String(ctx.message.chat_shared.chat_id));
      }

      const channelInput = text.replace(/^https?:\/\/t\.me\//i, "@");
      if (!channelInput) {
        return ctx.reply(
          "Klik tombol <b>📢 Pilih Channel</b> di bawah, atau kirim <code>@username</code> / ID <code>-100xxx</code>.",
          { parse_mode: "HTML" }
        );
      }

      return registerFsubChannel(ctx, chatId, channelInput);
    }

    return next();
  });
}