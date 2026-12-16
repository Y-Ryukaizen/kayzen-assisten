import { logger } from "../lib/logger.js";

/**
 * Escapes HTML special characters to prevent broken formatting or injection.
 */
export function esc(text = "") {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Converts `backtick` segments into HTML <code>...</code> (tap-to-copy).
 */
function formatPlain(text = "") {
  return esc(text).replace(/`([^`]+)`/g, "<code>$1</code>");
}

/**
 * Converts `backtick` segments into RichMessage code entities (tap-to-copy).
 */
function formatRichText(text = "") {
  const parts = String(text).split(/(`[^`]+`)/g).filter(Boolean);
  if (parts.length === 0) return [String(text)];
  return parts.map((part) => {
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return { type: "code", text: part.slice(1, -1) };
    }
    return part;
  });
}

/**
 * Formats rows into a clean, mobile-friendly list for plain HTML fallback.
 */
function buildMobileFriendlyList(headers, rows) {
  if (headers.length === 2) {
    return rows
      .map((row) => {
        const key = formatPlain(row[0] ?? "");
        const rawVal = row[1] ?? "";
        const val = String(rawVal).includes("`")
          ? formatPlain(rawVal)
          : `<code>${esc(rawVal)}</code>`;
        return `• <b>${key}:</b> ${val}`;
      })
      .join("\n");
  }
  return rows
    .map((row) =>
      row
        .map((cell, idx) => `<b>${esc(headers[idx] ?? "")}:</b> ${formatPlain(cell ?? "")}`)
        .join(" · ")
    )
    .map((line) => `• ${line}`)
    .join("\n");
}

export class RichMessageBuilder {
  blocks = [];
  plainLines = [];
  keyboardRows = [];
  banner = null;
  hasRawHtml = false;

  /**
   * Pasang banner foto atau video (URL Catbox atau file_id Telegram).
   */
  setBanner(url, type = "photo") {
    if (typeof url === "string" && url.trim()) {
      this.banner = { url: url.trim(), type };
    }
    return this;
  }

  addHeading(text, size = 2) {
    this.blocks.push({ type: "heading", text: [text], size });
    this.plainLines.push(`<b>${esc(text)}</b>`);
    return this;
  }

  addParagraph(text) {
    this.blocks.push({ type: "paragraph", text: formatRichText(text) });
    this.plainLines.push(formatPlain(text));
    return this;
  }

  /**
   * Tambahkan teks HTML mentah (khusus template custom Welcome / Rules / Mention).
   */
  addRawHtml(html) {
    this.hasRawHtml = true;
    this.plainLines.push(String(html));
    return this;
  }

  addQuote(lines, expandable = false) {
    const text = Array.isArray(lines) ? lines.join("\n") : lines;
    const openTag = expandable ? "<blockquote expandable>" : "<blockquote>";
    this.blocks.push({ type: "paragraph", text: formatRichText(text) });
    this.plainLines.push(`${openTag}${formatPlain(text)}</blockquote>`);
    return this;
  }

  addTable(headers, rows, options = {}) {
    const allRows = [headers, ...rows];
    const cells = allRows.map((row, rowIdx) =>
      row.map((cell) => ({
        text: rowIdx === 0 ? [cell] : formatRichText(cell),
        align: "left",
        valign: "middle",
      }))
    );
    this.blocks.push({
      type: "table",
      cells,
      is_bordered: options.bordered ?? true,
      is_striped: options.striped ?? true,
    });
    this.plainLines.push(buildMobileFriendlyList(headers, rows));
    return this;
  }

  addButtonRow(buttons = []) {
    const row = buttons.map((btn) => {
      const item = { text: btn.label };
      if (btn.url) item.url = btn.url;
      if (btn.callbackData) item.callback_data = btn.callbackData;
      if (btn.copyText) item.copy_text = { text: btn.copyText };
      if (btn.style) item.style = btn.style;
      return item;
    });
    if (row.length > 0) {
      this.keyboardRows.push(row);
    }
    return this;
  }

  /**
   * Bangun baris tombol dari data custom Welcome di SQLite.
   * Format item: { label/text, url, style?, sameRow? }
   */
  addCustomButtons(buttons = []) {
    if (!Array.isArray(buttons) || buttons.length === 0) return this;

    let currentRow = [];
    for (const item of buttons) {
      const label = item?.label || item?.text;
      if (!label || !item?.url) continue;

      const btn = { text: label, url: item.url };
      if (item.style) btn.style = item.style;

      if (item.sameRow && currentRow.length > 0) {
        currentRow.push(btn);
      } else {
        if (currentRow.length > 0) this.keyboardRows.push(currentRow);
        currentRow = [btn];
      }
    }
    if (currentRow.length > 0) this.keyboardRows.push(currentRow);
    return this;
  }

  build() {
    const reply_markup =
      this.keyboardRows.length > 0 ? { inline_keyboard: this.keyboardRows } : undefined;
    return {
      rich_message: { blocks: this.blocks },
      plain: this.plainLines.join("\n\n"),
      reply_markup,
    };
  }

  /**
   * Mengirim pesan dengan banner (jika diset) atau RichMessage/HTML biasa.
   * Mengembalikan object Message Telegram agar bisa dipakai untuk auto-delete / clean welcome.
   */
  async send(ctx, options = {}) {
    const chatId = ctx.chat?.id;
    if (!chatId) return null;

    const { rich_message, plain, reply_markup } = this.build();
    const disablePreview = options.disablePreview ?? true;

    // 1. Jika ada banner & panjang caption masih aman (<= 1024 karakter)
    if (this.banner && plain.length <= 1024) {
      try {
        const mediaOptions = {
          caption: plain,
          parse_mode: "HTML",
          ...(reply_markup ? { reply_markup } : {}),
        };
        if (this.banner.type === "video") {
          return await ctx.replyWithVideo(this.banner.url, mediaOptions);
        }
        return await ctx.replyWithPhoto(this.banner.url, mediaOptions);
      } catch (err) {
        logger.warn("UI", "Banner fallback ke teks biasa", err);
      }
    }

    // 2. Pengiriman normal (skip sendRichMessage jika mengandung raw HTML custom)
    if (!this.hasRawHtml && typeof ctx.api?.raw?.sendRichMessage === "function") {
      try {
        return await ctx.api.raw.sendRichMessage({
          chat_id: chatId,
          rich_message,
          ...(reply_markup ? { reply_markup } : {}),
        });
      } catch (err) {
        logger.debug("UI", "RichMessage fallback ke HTML biasa", err);
      }
    }

    return await ctx.reply(plain, {
      parse_mode: "HTML",
      link_preview_options: { is_disabled: disablePreview },
      ...(reply_markup ? { reply_markup } : {}),
    });
  }

  /**
   * Edit pesan yang sudah ada (khusus navigasi menu interaktif /settings via callbackQuery).
   */
  async edit(ctx, options = {}) {
    const { plain, reply_markup } = this.build();
    const disablePreview = options.disablePreview ?? true;

    try {
      return await ctx.editMessageText(plain, {
        parse_mode: "HTML",
        link_preview_options: { is_disabled: disablePreview },
        ...(reply_markup ? { reply_markup } : {}),
      });
    } catch (err) {
      const msg = String(err?.description || err?.message || "");
      if (msg.includes("message is not modified")) return null;
      return await this.send(ctx, options);
    }
  }
}