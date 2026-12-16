import { getGroupConfig } from "../core/db.js";
import { RichMessageBuilder } from "../ui/RichMessageBuilder.js";

export function registerRulesModule(bot) {
  bot.command(["rules", "kzrules"], async (ctx) => {
    if (ctx.chat.type === "private") {
      return new RichMessageBuilder()
        .addParagraph("Perintah `/rules` atau `/kzrules` hanya bisa digunakan di dalam grup.")
        .send(ctx);
    }

    const config = getGroupConfig(ctx.chat.id, ctx.chat.title || "");
    const rulesText = config.rules_text || "Belum ada aturan grup yang ditetapkan.";

    await new RichMessageBuilder()
      .addHeading(`📜 Aturan Grup ${ctx.chat.title || ""}`)
      .addRawHtml(rulesText)
      .send(ctx);
  });
}