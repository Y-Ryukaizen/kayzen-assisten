import {
  addUserWarn,
  getGroupConfig,
  getUserWarns,
  removeLastUserWarn,
  resetUserWarns,
} from "../core/db.js";
import { hasGroupPermission, isGlobalOwner } from "../core/permissions.js";
import { logger } from "../lib/logger.js";
import { RichMessageBuilder, esc } from "../ui/RichMessageBuilder.js";

const MUTE_PERMISSIONS = {
  can_send_messages: false,
  can_send_audios: false,
  can_send_documents: false,
  can_send_photos: false,
  can_send_videos: false,
  can_send_video_notes: false,
  can_send_voice_notes: false,
  can_send_polls: false,
  can_send_other_messages: false,
  can_add_web_page_previews: false,
};

const UNMUTE_PERMISSIONS = {
  can_send_messages: true,
  can_send_audios: true,
  can_send_documents: true,
  can_send_photos: true,
  can_send_videos: true,
  can_send_video_notes: true,
  can_send_voice_notes: true,
  can_send_polls: true,
  can_send_other_messages: true,
  can_add_web_page_previews: true,
};

const LINK_REGEX =
  /(?:https?:\/\/|www\.|(?:t|telegram)\.me\/|wa\.me\/|discord\.(?:gg|com\/invite)\/|bit\.ly\/|tinyurl\.com\/)\S+/i;

const MAX_PURGE_SPAN = 200;
const PURGE_CHUNK_SIZE = 100;

function formatMention(user) {
  const name = esc(user.first_name || user.username || String(user.id));
  return `<a href="tg://user?id=${user.id}">${name}</a>`;
}

function getCommandToken(ctx) {
  const text = ctx.message?.text || "";
  const entity = ctx.message?.entities?.find((e) => e.type === "bot_command" && e.offset === 0);
  if (!entity) return "";
  return text.slice(entity.offset, entity.offset + entity.length).toLowerCase();
}

function isKzPrefixedCommand(ctx) {
  return getCommandToken(ctx).startsWith("/kz");
}

function scheduleDelete(api, chatId, messageIds, delayMs) {
  const ids = (Array.isArray(messageIds) ? messageIds : [messageIds]).filter(Boolean);
  if (!chatId || ids.length === 0) return;

  const timer = setTimeout(() => {
    for (const msgId of ids) {
      api.deleteMessage(chatId, msgId).catch(() => {});
    }
  }, delayMs);
  timer.unref?.();
}

/**
 * Parse durasi cepat: 60s, 10m, 2h, 1d, 1w
 * Telegram menganggap durasi <30 detik atau >366 hari sebagai permanen,
 * jadi kita clamp di rentang aman 60 detik s/d 365 hari.
 */
export function parseDuration(token = "") {
  const match = /^(\d+)([smhdw])$/i.exec(String(token).trim());
  if (!match) return null;

  const amount = Number(match[1]);
  const unit = match[2].toLowerCase();
  if (!Number.isFinite(amount) || amount <= 0) return null;

  const multipliers = { s: 1, m: 60, h: 3600, d: 86400, w: 604800 };
  const unitLabels = { s: "detik", m: "menit", h: "jam", d: "hari", w: "minggu" };

  let seconds = amount * multipliers[unit];
  let label = `${amount} ${unitLabels[unit]}`;

  if (seconds < 60) {
    seconds = 60;
    label = "1 menit (min)";
  } else if (seconds > 365 * 86400) {
    seconds = 365 * 86400;
    label = "365 hari (maks)";
  }

  return {
    seconds,
    untilDate: Math.floor(Date.now() / 1000) + seconds,
    label,
  };
}

async function isModeratorAllowed(ctx, requiredPerm) {
  if (ctx.message?.sender_chat?.id === ctx.chat.id) return true;
  if (!ctx.from?.id) return false;
  return hasGroupPermission(ctx.api, ctx.chat.id, ctx.from.id, requiredPerm);
}

/**
 * Resolve target user dari reply pesan ATAU angka User ID di argumen pertama.
 */
async function resolveTarget(ctx) {
  const rawArgs = (ctx.match || "").trim();
  const tokens = rawArgs ? rawArgs.split(/\s+/) : [];
  const repliedUser = ctx.message?.reply_to_message?.from;

  if (repliedUser && !ctx.message.reply_to_message?.forum_topic_created) {
    return {
      user: repliedUser,
      restTokens: tokens,
    };
  }

  if (tokens.length > 0 && /^\d{5,15}$/.test(tokens[0])) {
    const userId = Number(tokens[0]);
    try {
      const member = await ctx.api.getChatMember(ctx.chat.id, userId);
      return {
        user: member.user,
        restTokens: tokens.slice(1),
      };
    } catch {
      return {
        user: { id: userId, first_name: `User ${userId}` },
        restTokens: tokens.slice(1),
      };
    }
  }

  return null;
}

async function ensureTargetCanBeModerated(ctx, targetUser) {
  if (!targetUser?.id) {
    return "Target user tidak ditemukan. Reply pesan target atau sertakan User ID-nya.";
  }
  if (targetUser.id === ctx.me.id) {
    return "Aku nggak bisa memoderasi diriku sendiri.";
  }
  if (isGlobalOwner(targetUser.id)) {
    return "⛔ Global Owner tidak dapat dimoderasi.";
  }

  const targetIsAdmin = await hasGroupPermission(ctx.api, ctx.chat.id, targetUser.id);
  if (targetIsAdmin) {
    return "⛔ Tidak dapat memoderasi sesama Admin atau Pemilik Grup (Creator).";
  }

  return null;
}

async function checkModEnabled(ctx) {
  const cfg = getGroupConfig(ctx.chat.id, ctx.chat.title || "");
  if (cfg.mod_enabled) return cfg;

  // Jika fitur Moderasi dimatikan di /kz:
  // - Command standar (/ban, /mute, dll.) diabaikan total agar tidak bentrok bot lain
  // - Command eksplisit /kz* memberi tahu admin secara singkat (auto-clean 15 detik)
  if (isKzPrefixedCommand(ctx)) {
    const msg = await ctx
      .reply("ℹ️ Fitur Moderasi sedang nonaktif di grup ini. Aktifkan lewat `/kz` → 🛡 Moderasi.", {
        parse_mode: "Markdown",
      })
      .catch(() => null);
    scheduleDelete(ctx.api, ctx.chat.id, [msg?.message_id, ctx.message?.message_id], 15_000);
  }
  return null;
}

function hasForbiddenLink(message) {
  const entities = [...(message.entities || []), ...(message.caption_entities || [])];
  for (const entity of entities) {
    if (entity.type === "url" || entity.type === "text_link") {
      return true;
    }
  }

  const text = `${message.text || ""}\n${message.caption || ""}`;
  return LINK_REGEX.test(text);
}

export function registerModerationModule(bot) {
  // 1. /ban & /kzban
  bot.command(["ban", "kzban"], async (ctx) => {
    if (ctx.chat.type === "private") return;
    const cfg = await checkModEnabled(ctx);
    if (!cfg) return;

    if (!(await isModeratorAllowed(ctx, "can_restrict_members"))) {
      return ctx.reply("⛔ Butuh izin <b>Restrict Members</b> untuk menggunakan perintah ini.", {
        parse_mode: "HTML",
      });
    }

    const resolved = await resolveTarget(ctx);
    if (!resolved) {
      return ctx.reply("Gunakan dengan reply pesan member atau format: `/ban <user_id> [alasan]`", {
        parse_mode: "Markdown",
      });
    }

    const guardError = await ensureTargetCanBeModerated(ctx, resolved.user);
    if (guardError) return ctx.reply(guardError);

    const reason = resolved.restTokens.join(" ").trim() || "Melanggar aturan grup";

    try {
      await ctx.banChatMember(resolved.user.id);
      resetUserWarns(ctx.chat.id, resolved.user.id);

      await new RichMessageBuilder()
        .addHeading("🚫 Member Di-Ban")
        .addRawHtml(
          `• <b>Target:</b> ${formatMention(resolved.user)} (<code>${esc(String(resolved.user.id))}</code>)\n` +
            `• <b>Alasan:</b> ${esc(reason)}\n` +
            `• <b>Oleh:</b> ${formatMention(ctx.from)}`
        )
        .send(ctx);
    } catch (err) {
      logger.warn("MOD", `Gagal ban ${resolved.user.id} di ${ctx.chat.id}`, err);
      await ctx.reply(
        "⚠️ Gagal melakukan ban. Pastikan bot adalah Admin dengan izin <b>Ban Users</b>.",
        { parse_mode: "HTML" }
      );
    }
  });

  // 2. /unban & /kzunban
  bot.command(["unban", "kzunban"], async (ctx) => {
    if (ctx.chat.type === "private") return;
    const cfg = await checkModEnabled(ctx);
    if (!cfg) return;

    if (!(await isModeratorAllowed(ctx, "can_restrict_members"))) {
      return ctx.reply("⛔ Butuh izin <b>Restrict Members</b> untuk menggunakan perintah ini.", {
        parse_mode: "HTML",
      });
    }

    const resolved = await resolveTarget(ctx);
    if (!resolved) {
      return ctx.reply("Gunakan dengan reply pesan member atau format: `/unban <user_id>`", {
        parse_mode: "Markdown",
      });
    }

    try {
      await ctx.unbanChatMember(resolved.user.id, { only_if_banned: true });
      await new RichMessageBuilder()
        .addHeading("✅ Ban Dicabut")
        .addRawHtml(
          `• <b>Target:</b> ${formatMention(resolved.user)} (<code>${esc(String(resolved.user.id))}</code>)\n` +
            `• <b>Oleh:</b> ${formatMention(ctx.from)}`
        )
        .send(ctx);
    } catch (err) {
      logger.warn("MOD", `Gagal unban ${resolved.user.id} di ${ctx.chat.id}`, err);
      await ctx.reply(
        "⚠️ Gagal membuka ban. Pastikan User ID valid dan bot punya izin <b>Ban Users</b>.",
        { parse_mode: "HTML" }
      );
    }
  });

  // 3. /mute & /kzmute [durasi] [alasan]
  bot.command(["mute", "kzmute"], async (ctx) => {
    if (ctx.chat.type === "private") return;
    const cfg = await checkModEnabled(ctx);
    if (!cfg) return;

    if (!(await isModeratorAllowed(ctx, "can_restrict_members"))) {
      return ctx.reply("⛔ Butuh izin <b>Restrict Members</b> untuk menggunakan perintah ini.", {
        parse_mode: "HTML",
      });
    }

    const resolved = await resolveTarget(ctx);
    if (!resolved) {
      return ctx.reply(
        "Gunakan dengan reply pesan member atau format:\n`/mute <user_id> [10m|2h|1d] [alasan]`",
        { parse_mode: "Markdown" }
      );
    }

    const guardError = await ensureTargetCanBeModerated(ctx, resolved.user);
    if (guardError) return ctx.reply(guardError);

    let duration = null;
    let reasonTokens = resolved.restTokens;

    if (reasonTokens.length > 0) {
      const parsed = parseDuration(reasonTokens[0]);
      if (parsed) {
        duration = parsed;
        reasonTokens = reasonTokens.slice(1);
      }
    }

    const reason = reasonTokens.join(" ").trim() || "Melanggar aturan grup";
    const durationLabel = duration ? duration.label : "Permanen";

    try {
      await ctx.restrictChatMember(
        resolved.user.id,
        MUTE_PERMISSIONS,
        duration ? { until_date: duration.untilDate } : undefined
      );

      await new RichMessageBuilder()
        .addHeading("🔇 Member Di-Mute")
        .addRawHtml(
          `• <b>Target:</b> ${formatMention(resolved.user)} (<code>${esc(String(resolved.user.id))}</code>)\n` +
            `• <b>Durasi:</b> <code>${esc(durationLabel)}</code>\n` +
            `• <b>Alasan:</b> ${esc(reason)}\n` +
            `• <b>Oleh:</b> ${formatMention(ctx.from)}`
        )
        .send(ctx);
    } catch (err) {
      logger.warn("MOD", `Gagal mute ${resolved.user.id} di ${ctx.chat.id}`, err);
      await ctx.reply(
        "⚠️ Gagal melakukan mute. Pastikan bot adalah Admin dengan izin <b>Restrict Members</b>.",
        { parse_mode: "HTML" }
      );
    }
  });

  // 4. /unmute & /kzunmute
  bot.command(["unmute", "kzunmute"], async (ctx) => {
    if (ctx.chat.type === "private") return;
    const cfg = await checkModEnabled(ctx);
    if (!cfg) return;

    if (!(await isModeratorAllowed(ctx, "can_restrict_members"))) {
      return ctx.reply("⛔ Butuh izin <b>Restrict Members</b> untuk menggunakan perintah ini.", {
        parse_mode: "HTML",
      });
    }

    const resolved = await resolveTarget(ctx);
    if (!resolved) {
      return ctx.reply("Gunakan dengan reply pesan member atau format: `/unmute <user_id>`", {
        parse_mode: "Markdown",
      });
    }

    try {
      await ctx.restrictChatMember(resolved.user.id, UNMUTE_PERMISSIONS);
      await new RichMessageBuilder()
        .addHeading("🔊 Mute Dicabut")
        .addRawHtml(
          `• <b>Target:</b> ${formatMention(resolved.user)} (<code>${esc(String(resolved.user.id))}</code>)\n` +
            `• <b>Oleh:</b> ${formatMention(ctx.from)}`
        )
        .send(ctx);
    } catch (err) {
      logger.warn("MOD", `Gagal unmute ${resolved.user.id} di ${ctx.chat.id}`, err);
      await ctx.reply(
        "⚠️ Gagal membuka mute. Pastikan bot adalah Admin dengan izin <b>Restrict Members</b>.",
        { parse_mode: "HTML" }
      );
    }
  });

  // 5. /warn & /kzwarn [alasan]
  bot.command(["warn", "kzwarn"], async (ctx) => {
    if (ctx.chat.type === "private") return;
    const cfg = await checkModEnabled(ctx);
    if (!cfg) return;

    if (!(await isModeratorAllowed(ctx, "can_restrict_members"))) {
      return ctx.reply("⛔ Butuh izin <b>Restrict Members</b> untuk menggunakan perintah ini.", {
        parse_mode: "HTML",
      });
    }

    const resolved = await resolveTarget(ctx);
    if (!resolved) {
      return ctx.reply("Gunakan dengan reply pesan member atau format: `/warn <user_id> [alasan]`", {
        parse_mode: "Markdown",
      });
    }

    const guardError = await ensureTargetCanBeModerated(ctx, resolved.user);
    if (guardError) return ctx.reply(guardError);

    const reason = resolved.restTokens.join(" ").trim() || "Melanggar aturan grup";
    const limit = cfg.warn_limit;
    const warnResult = addUserWarn(ctx.chat.id, resolved.user.id, reason, ctx.from?.first_name);

    // Jika sudah mencapai batas warn -> eksekusi aksi otomatis (mute atau ban) & reset warn
    if (warnResult.count >= limit) {
      const action = cfg.warn_action;
      let actionStatus = "";

      try {
        if (action === "ban") {
          await ctx.banChatMember(resolved.user.id);
          actionStatus = "🚫 Member otomatis <b>di-Ban</b>.";
        } else {
          await ctx.restrictChatMember(resolved.user.id, MUTE_PERMISSIONS);
          actionStatus = "🔇 Member otomatis <b>di-Mute</b>.";
        }
        resetUserWarns(ctx.chat.id, resolved.user.id);
      } catch (err) {
        logger.warn("MOD", `Gagal eksekusi aksi maks warn (${action}) pada ${resolved.user.id}`, err);
        actionStatus = `⚠️ Batas warn tercapai, tetapi gagal menjalankan aksi otomatis (${action}). Cek izin Admin bot.`;
      }

      return new RichMessageBuilder()
        .addHeading(`🚨 Batas Peringatan Tercapai (${warnResult.count}/${limit})`)
        .addRawHtml(
          `• <b>Target:</b> ${formatMention(resolved.user)} (<code>${esc(String(resolved.user.id))}</code>)\n` +
            `• <b>Alasan Terakhir:</b> ${esc(reason)}\n` +
            `• <b>Tindakan:</b> ${actionStatus}`
        )
        .send(ctx);
    }

    await new RichMessageBuilder()
      .addHeading(`⚠️ Peringatan (${warnResult.count}/${limit})`)
      .addRawHtml(
        `• <b>Target:</b> ${formatMention(resolved.user)} (<code>${esc(String(resolved.user.id))}</code>)\n` +
          `• <b>Alasan:</b> ${esc(reason)}\n` +
          `• <b>Oleh:</b> ${formatMention(ctx.from)}`
      )
      .addButtonRow([
        {
          label: "♻️ Hapus 1 Warn",
          callbackData: `mod:unwarn:${resolved.user.id}`,
          style: "danger",
        },
      ])
      .send(ctx);
  });

  // Callback tombol "♻️ Hapus 1 Warn"
  bot.callbackQuery(/^mod:unwarn:(\d+)$/, async (ctx) => {
    if (!ctx.chat || ctx.chat.type === "private") return ctx.answerCallbackQuery();

    const allowed = await hasGroupPermission(
      ctx.api,
      ctx.chat.id,
      ctx.from.id,
      "can_restrict_members"
    );
    if (!allowed) {
      return ctx.answerCallbackQuery({
        text: "⛔ Hanya Admin dengan izin Restrict Members yang bisa menghapus warn.",
        show_alert: true,
      });
    }

    const targetId = ctx.match[1];
    const cfg = getGroupConfig(ctx.chat.id);
    const res = removeLastUserWarn(ctx.chat.id, targetId);

    if (!res.removed) {
      await ctx.answerCallbackQuery({ text: "User ini sudah tidak memiliki warn." });
      return ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => {});
    }

    await ctx.answerCallbackQuery({
      text: `✅ 1 warn dihapus. Sisa warn: ${res.count}/${cfg.warn_limit}`,
    });
    await ctx
      .editMessageText(
        `♻️ <b>1 Peringatan Dihapus</b>\n\n• <b>User ID:</b> <code>${esc(targetId)}</code>\n• <b>Sisa Warn:</b> <code>${res.count}/${cfg.warn_limit}</code>\n• <b>Oleh:</b> ${formatMention(ctx.from)}`,
        { parse_mode: "HTML" }
      )
      .catch(() => {});
  });

  // 6. /unwarn & /kzunwarn [all|reset]
  bot.command(["unwarn", "kzunwarn"], async (ctx) => {
    if (ctx.chat.type === "private") return;
    const cfg = await checkModEnabled(ctx);
    if (!cfg) return;

    if (!(await isModeratorAllowed(ctx, "can_restrict_members"))) {
      return ctx.reply("⛔ Butuh izin <b>Restrict Members</b> untuk menggunakan perintah ini.", {
        parse_mode: "HTML",
      });
    }

    const resolved = await resolveTarget(ctx);
    if (!resolved) {
      return ctx.reply(
        "Gunakan dengan reply pesan member atau format: `/unwarn <user_id> [all]`",
        { parse_mode: "Markdown" }
      );
    }

    const firstExtra = (resolved.restTokens[0] || "").toLowerCase();
    const clearAll = firstExtra === "all" || firstExtra === "reset";

    if (clearAll) {
      const cleared = resetUserWarns(ctx.chat.id, resolved.user.id);
      return ctx.reply(
        cleared
          ? `✅ Semua warn milik ${formatMention(resolved.user)} telah di-reset (<code>0/${cfg.warn_limit}</code>).`
          : `ℹ️ ${formatMention(resolved.user)} tidak memiliki warn aktif.`,
        { parse_mode: "HTML" }
      );
    }

    const res = removeLastUserWarn(ctx.chat.id, resolved.user.id);
    return ctx.reply(
      res.removed
        ? `✅ 1 warn milik ${formatMention(resolved.user)} dihapus. Sisa: <code>${res.count}/${cfg.warn_limit}</code>.`
        : `ℹ️ ${formatMention(resolved.user)} tidak memiliki warn aktif.`,
      { parse_mode: "HTML" }
    );
  });

  // 7. /warns & /kzwarns
  bot.command(["warns", "kzwarns"], async (ctx) => {
    if (ctx.chat.type === "private") return;
    const cfg = await checkModEnabled(ctx);
    if (!cfg) return;

    const resolved = await resolveTarget(ctx);
    const targetUser = resolved?.user || ctx.from;
    const data = getUserWarns(ctx.chat.id, targetUser.id);

    const ui = new RichMessageBuilder()
      .addHeading(`📋 Status Peringatan (${data.count}/${cfg.warn_limit})`)
      .addRawHtml(
        `• <b>User:</b> ${formatMention(targetUser)} (<code>${esc(String(targetUser.id))}</code>)\n` +
          `• <b>Aksi Maks Warn:</b> <code>${cfg.warn_action === "ban" ? "Ban" : "Mute"}</code>`
      );

    if (data.reasons.length > 0) {
      const list = data.reasons
        .slice(-5)
        .map((r, i) => `${i + 1}. ${r.reason} (oleh ${r.by})`)
        .join("\n");
      ui.addQuote(list);
    } else {
      ui.addQuote("Bersih — belum ada catatan peringatan.");
    }

    await ui.send(ctx);
  });

  // 8. /purge & /kzpurge (reply pesan batas atas)
  bot.command(["purge", "kzpurge"], async (ctx) => {
    if (ctx.chat.type === "private") return;
    const cfg = await checkModEnabled(ctx);
    if (!cfg) return;

    if (!(await isModeratorAllowed(ctx, "can_delete_messages"))) {
      return ctx.reply("⛔ Butuh izin <b>Delete Messages</b> untuk menggunakan perintah ini.", {
        parse_mode: "HTML",
      });
    }

    const repliedId = ctx.message?.reply_to_message?.message_id;
    const currentId = ctx.message?.message_id;
    if (!repliedId || !currentId) {
      return ctx.reply(
        "Reply pesan paling atas yang ingin dihapus, lalu ketik `/purge`.",
        { parse_mode: "Markdown" }
      );
    }

    const startId = Math.min(repliedId, currentId);
    const totalSpan = currentId - startId + 1;
    const effectiveStart = totalSpan > MAX_PURGE_SPAN ? currentId - MAX_PURGE_SPAN + 1 : startId;

    const idsToDelete = [];
    for (let id = effectiveStart; id <= currentId; id += 1) {
      idsToDelete.push(id);
    }

    let deletedBatchCount = 0;
    for (let i = 0; i < idsToDelete.length; i += PURGE_CHUNK_SIZE) {
      const chunk = idsToDelete.slice(i, i + PURGE_CHUNK_SIZE);
      try {
        await ctx.api.deleteMessages(ctx.chat.id, chunk);
        deletedBatchCount += chunk.length;
      } catch (err) {
        logger.debug("MOD", "deleteMessages batch fallback ke hapus satuan", err);
        for (const msgId of chunk) {
          const ok = await ctx.api
            .deleteMessage(ctx.chat.id, msgId)
            .then(() => true)
            .catch(() => false);
          if (ok) deletedBatchCount += 1;
        }
      }
    }

    const cappedNote =
      totalSpan > MAX_PURGE_SPAN ? ` (dibatasi maks ${MAX_PURGE_SPAN} pesan sekali purge)` : "";

    const notice = await ctx.api
      .sendMessage(
        ctx.chat.id,
        `🧹 Pembersihan selesai — rentang <b>${deletedBatchCount}</b> pesan diproses${cappedNote}.`,
        { parse_mode: "HTML" }
      )
      .catch(() => null);

    if (notice?.message_id) {
      scheduleDelete(ctx.api, ctx.chat.id, [notice.message_id], 8_000);
    }
  });

  // 9. Anti-Link Guard (otomatis hapus pesan ber-link dari member biasa saat aktif)
  bot.on("message", async (ctx, next) => {
    if (ctx.chat.type === "private" || !ctx.from || ctx.from.is_bot) {
      return next();
    }

    if (ctx.message.new_chat_members || ctx.message.left_chat_member) {
      return next();
    }

    const cfg = getGroupConfig(ctx.chat.id, ctx.chat.title || "");
    if (!cfg.antilink_enabled) return next();

    if (!hasForbiddenLink(ctx.message)) return next();

    // Admin, Creator, Global Owner, dan Anonymous Admin bebas dari Anti-Link
    if (ctx.message.sender_chat?.id === ctx.chat.id) return next();
    const isAdmin = await hasGroupPermission(ctx.api, ctx.chat.id, ctx.from.id);
    if (isAdmin) return next();

    await ctx.deleteMessage().catch(() => {});

    const warnMsg = await new RichMessageBuilder()
      .addRawHtml(
        `🔗 <b>${formatMention(ctx.from)}</b>, tautan/link tidak diizinkan di grup ini.\n\n` +
          `<i>Pesan ini akan terhapus otomatis dalam 15 detik.</i>`
      )
      .send(ctx)
      .catch(() => null);

    if (warnMsg?.message_id) {
      scheduleDelete(ctx.api, ctx.chat.id, [warnMsg.message_id], 15_000);
    }
  });
}
