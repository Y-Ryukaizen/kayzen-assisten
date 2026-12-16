import { getGroupConfig } from "../core/db.js";
import { hasGroupPermission } from "../core/permissions.js";
import { logger } from "../lib/logger.js";
import { RichMessageBuilder, esc } from "../ui/RichMessageBuilder.js";

const VALID_MEMBER_STATUS = new Set(["creator", "administrator", "member", "restricted"]);

/**
 * Cek daftar channel Fsub yang BELUM di-join oleh user.
 * Format item channel di DB: { id: "-100xxx" atau "@username", title: "Info Kayzen", url: "https://t.me/infokayzen" }
 */
export async function getMissingFsubChannels(api, userId, channels = []) {
  if (!Array.isArray(channels) || channels.length === 0) return [];

  const missing = [];

  for (const ch of channels.slice(0, 3)) {
    if (!ch?.id) continue;
    try {
      const member = await api.getChatMember(ch.id, userId);
      const isJoined =
        VALID_MEMBER_STATUS.has(member.status) &&
        (member.status !== "restricted" || member.is_member !== false);

      if (!isJoined) {
        missing.push(ch);
      }
    } catch (err) {
      logger.warn("FSUB", `Gagal cek member ${userId} di channel ${ch.id}`, err);
    }
  }

  return missing;
}

function buildFsubMessage(missingChannels, user, mode) {
  const mention = `<a href="tg://user?id=${user.id}">${esc(user.first_name)}</a>`;
  const ui = new RichMessageBuilder();

  if (mode === "mute") {
    ui.addRawHtml(
      `🔒 <b>Halo ${mention}!</b>\n\n` +
        `Untuk mulai chat di grup ini, silakan gabung ke channel wajib di bawah lalu klik tombol <b>Saya Sudah Join</b>.`
    );
  } else {
    ui.addRawHtml(
      `⚠️ <b>${mention}</b>, pesanmu dihapus karena kamu belum bergabung ke channel wajib di bawah ini.\n\n` +
        `<i>Pesan ini akan terhapus otomatis dalam 15 detik.</i>`
    );
  }

  missingChannels.forEach((ch, idx) => {
    ui.addButtonRow([
      {
        label: `📢 Join ${ch.title || `Channel ${idx + 1}`}`,
        url: ch.url,
        style: "primary",
      },
    ]);
  });

  if (mode === "mute") {
    ui.addButtonRow([
      {
        label: "✅ Saya Sudah Join",
        callbackData: `fsub:verify:${user.id}`,
        style: "success",
      },
    ]);
  }

  return ui;
}

export function registerFsubModule(bot) {
  // 1. Mode MUTE ON JOIN
  bot.on("message:new_chat_members", async (ctx, next) => {
    const config = getGroupConfig(ctx.chat.id, ctx.chat.title || "");

    if (config.fsub_enabled && config.fsub_mode === "mute" && config.fsub_channels.length > 0) {
      for (const member of ctx.message.new_chat_members) {
        if (member.is_bot) continue;

        const isAdmin = await hasGroupPermission(ctx.api, ctx.chat.id, member.id);
        if (isAdmin) continue;

        const missing = await getMissingFsubChannels(ctx.api, member.id, config.fsub_channels);
        if (missing.length > 0) {
          try {
            await ctx.restrictChatMember(member.id, {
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
            });

            await buildFsubMessage(missing, member, "mute").send(ctx);
          } catch (err) {
            logger.warn("FSUB", `Gagal mute user ${member.id}`, err);
          }
        }
      }
    }

    await next();
  });

  // 2. Callback tombol "✅ Saya Sudah Join"
  bot.callbackQuery(/^fsub:verify:(\d+)$/, async (ctx) => {
    const targetUserId = Number(ctx.match[1]);

    if (ctx.from.id !== targetUserId) {
      return ctx.answerCallbackQuery({
        text: "Tombol ini bukan untuk kamu!",
        show_alert: true,
      });
    }

    const config = getGroupConfig(ctx.chat.id, ctx.chat.title || "");
    const missing = await getMissingFsubChannels(ctx.api, targetUserId, config.fsub_channels);

    if (missing.length > 0) {
      return ctx.answerCallbackQuery({
        text: `Kamu masih belum join ${missing.length} channel wajib. Join dulu ya!`,
        show_alert: true,
      });
    }

    try {
      await ctx.restrictChatMember(targetUserId, {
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
      });

      await ctx.answerCallbackQuery({ text: "✅ Verifikasi berhasil! Sekarang kamu bisa chat." });
      await ctx.deleteMessage().catch(() => {});
    } catch (err) {
      logger.warn("FSUB", `Gagal unmute user ${targetUserId}`, err);
      await ctx.answerCallbackQuery({
        text: "Gagal membuka mute. Pastikan bot adalah Admin dengan izin Restrict Members.",
        show_alert: true,
      });
    }
  });

  // 3. Mode DELETE ON CHAT
  bot.on("message", async (ctx, next) => {
    if (ctx.chat.type === "private" || !ctx.from || ctx.from.is_bot) {
      return next();
    }

    if (ctx.message.new_chat_members || ctx.message.left_chat_member) {
      return next();
    }

    const config = getGroupConfig(ctx.chat.id, ctx.chat.title || "");
    if (!config.fsub_enabled || config.fsub_mode !== "delete" || config.fsub_channels.length === 0) {
      return next();
    }

    const isAdmin = await hasGroupPermission(ctx.api, ctx.chat.id, ctx.from.id);
    if (isAdmin) return next();

    const missing = await getMissingFsubChannels(ctx.api, ctx.from.id, config.fsub_channels);
    if (missing.length > 0) {
      await ctx.deleteMessage().catch(() => {});

      const warnMsg = await buildFsubMessage(missing, ctx.from, "delete")
        .send(ctx)
        .catch(() => null);

      if (warnMsg?.message_id) {
        setTimeout(() => {
          ctx.api.deleteMessage(ctx.chat.id, warnMsg.message_id).catch(() => {});
        }, 15_000);
      }
      return;
    }

    await next();
  });
}