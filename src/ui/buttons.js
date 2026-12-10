import { InlineKeyboard } from "grammy";

/**
 * Style warna tombol Telegram Bot API:
 * - 'primary' : Biru (aksi utama / navigasi)
 * - 'success' : Hijau (konfirmasi / verifikasi / aktif)
 * - 'danger'  : Merah (hapus / reset / batal / nonaktif)
 */
export function btnCallback(text, callback_data, style = null) {
  const btn = { text, callback_data };
  if (style) btn.style = style;
  return btn;
}

export function btnUrl(text, url, style = null) {
  const btn = { text, url };
  if (style) btn.style = style;
  return btn;
}

/**
 * Bangun InlineKeyboard dari array 2D (baris -> daftar tombol)
 */
export function createKeyboard(rows = []) {
  const kb = new InlineKeyboard();
  for (const row of rows) {
    if (!Array.isArray(row) || row.length === 0) continue;
    for (const btn of row) {
      kb.add(btn);
    }
    kb.row();
  }
  return kb;
}

/**
 * Bangun InlineKeyboard dari data tombol custom Welcome yang tersimpan di SQLite.
 * Format item: { text: string, url: string, style?: 'primary'|'success'|'danger', sameRow?: boolean }
 */
export function buildCustomButtons(buttons = []) {
  if (!Array.isArray(buttons) || buttons.length === 0) return null;

  const kb = new InlineKeyboard();
  buttons.forEach((item, index) => {
    if (!item?.text || !item?.url) return;
    if (index > 0 && !item.sameRow) {
      kb.row();
    }
    kb.add(btnUrl(item.text, item.url, item.style || null));
  });

  return kb;
}