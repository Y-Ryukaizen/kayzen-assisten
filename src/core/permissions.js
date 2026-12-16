import { env } from "../config/env.js";
import { logger } from "../lib/logger.js";
import { adminCache } from "./cache.js";

export function isGlobalOwner(userId) {
  return Number(userId) === env.OWNER_ID;
}

export async function getChatAdmins(api, chatId, forceRefresh = false) {
  const key = String(chatId);

  if (!forceRefresh) {
    const cached = adminCache.get(key);
    if (cached) return cached;
  }

  try {
    const admins = await api.getChatAdministrators(chatId);
    adminCache.set(key, admins);
    return admins;
  } catch (err) {
    logger.warn("PERM", `Gagal ambil admin grup ${key}`, err);
    return [];
  }
}

export function invalidateAdminCache(chatId) {
  adminCache.delete(String(chatId));
}

/**
 * Mengembalikan role user di grup:
 * 'owner' (Global Owner) | 'creator' (Pemilik Grup) | 'admin' | 'member'
 */
export async function getUserRole(api, chatId, userId) {
  if (isGlobalOwner(userId)) return "owner";

  const admins = await getChatAdmins(api, chatId);
  const found = admins.find((m) => m.user.id === Number(userId));

  if (!found) return "member";
  if (found.status === "creator") return "creator";
  if (found.status === "administrator") return "admin";

  return "member";
}

/**
 * Cek apakah user adalah Global Owner atau Pemilik Grup (Creator).
 * Dipakai untuk mengunci penuh panel /settings agar admin biasa tidak bisa mengubah konfigurasi bot.
 */
export async function isGroupCreatorOrOwner(api, chatId, userId) {
  if (isGlobalOwner(userId)) return true;

  const admins = await getChatAdmins(api, chatId);
  const member = admins.find((m) => m.user.id === Number(userId));
  return member?.status === "creator";
}

/**
 * Cek apakah user boleh akses fitur admin grup.
 * requiredPerm opsional, misal: 'can_change_info', 'can_restrict_members', 'can_delete_messages'
 */
export async function hasGroupPermission(api, chatId, userId, requiredPerm = null) {
  if (isGlobalOwner(userId)) return true;

  const admins = await getChatAdmins(api, chatId);
  const member = admins.find((m) => m.user.id === Number(userId));

  if (!member) return false;
  if (member.status === "creator") return true;
  if (member.status !== "administrator") return false;

  if (!requiredPerm) return true;
  return Boolean(member[requiredPerm]);
}