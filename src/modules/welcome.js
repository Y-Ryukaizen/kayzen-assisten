import { getGroupConfig, updateGroupConfig } from "../core/db.js";
import { logger } from "../lib/logger.js";
import { RichMessageBuilder, esc } from "../ui/RichMessageBuilder.js";

export function formatWelcomeText(template, user, chatTitle, chatId = "") {
  const firstName = esc(user.first_name || "Member");
  const mention = `<a href="tg://user?id=${user.id}">${firstName}</a>`;
  const username = user.username ? `@${user.username}` : firstName;
  const groupName = esc(chatTitle || "Grup");

  return String(template || "")
    .replace(/\{mention\}/gi, mention)
    .replace(/\{first\}/gi, firstName)
    .replace(/\{username\}/gi, username)
    .replace(/\{chatname\}/gi, groupName)
    .replace(/\{id\}/gi, String(user.id ?? ""))
    .replace(/\{chatid\}/gi, String(chatId ?? ""));
}

export function registerWelcomeModule(bot) {
  bot.on("message:new_chat_members", async (ctx) => {
    const config = getGroupConfig(ctx.chat.id, ctx.chat.title || "");

    if (config.clean_service) {
      await ctx.deleteMessage().catch(() => {});
    }

    if (!config.welcome_enabled) return;

    for (const member of ctx.message.new_chat_members) {
      if (member.is_bot) continue;

      if (config.clean_welcome && config.last_welcome_id) {
        await ctx.api.deleteMessage(ctx.chat.id, config.last_welcome_id).catch(() => {});
      }

      const text = formatWelcomeText(config.welcome_text, member, ctx.chat.title, ctx.chat.id);
      const ui = new RichMessageBuilder()
        .addRawHtml(text)
        .addCustomButtons(config.welcome_buttons);

      if (config.welcome_media) {
        ui.setBanner(config.welcome_media, "photo");
      }

      try {
        const sent = await ui.send(ctx);
        if (sent?.message_id) {
          updateGroupConfig(ctx.chat.id, { last_welcome_id: sent.message_id });
        }
      } catch (err) {
        logger.warn("WELCOME", `Gagal kirim welcome di ${ctx.chat.id}`, err);
      }
    }
  });

  bot.on("message:left_chat_member", async (ctx) => {
    const config = getGroupConfig(ctx.chat.id, ctx.chat.title || "");
    if (config.clean_service) {
      await ctx.deleteMessage().catch(() => {});
    }
  });
}