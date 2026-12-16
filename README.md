# 🤖 Kayzen Assisten

Bot manajemen grup Telegram modern berbasis **Node.js 24+ (ESM)**, **grammY**, dan **SQLite (`node:sqlite`)** tanpa dependency database eksternal. Dirancang ringan untuk jalan 24/7 di Pterodactyl, bebas iklan, serta dilengkapi UI tombol berwarna khas Telegram melalui `RichMessageBuilder`.

---

## ✨ Fitur Utama

### 1. Global Force Subscribe (`/start`)
- Memverifikasi keanggotaan user pada **Channel Wajib** sebelum membuka menu utama bot di PM (dengan pengecualian otomatis untuk `OWNER_ID`).
- Mendukung *deep linking* (`/start set_<chat_id>`) agar admin yang membuka `/settings` dari grup langsung diarahkan ke panel pengaturan setelah lolos verifikasi.

### 2. Panel Pengaturan Interaktif (`/settings` via PM)
- Admin cukup mengetik `/settings` di dalam grup lalu klik tombol untuk mengatur seluruh konfigurasi secara privat di PM bot.
- Pembatasan hak akses berjenjang (**Global Owner**, **Group Creator**, dan **Group Admin**) dengan *in-memory TTL cache* serta tombol **Refresh Admin**.

### 3. Custom Welcome & Clean Service
- **Template Dinamis:** Mendukung tag HTML (`<b>`, `<i>`, `<code>`, `<blockquote>`) dan variabel otomatis:
  - `{mention}` — Mention user baru
  - `{first}` — Nama depan user
  - `{username}` — Username Telegram user
  - `{chatname}` — Nama grup
  - `{id}` — User ID
  - `{chatid}` — Group ID
- **Banner & Tombol Berwarna:** Mendukung banner gambar/video (URL Catbox atau `file_id`) serta tombol URL custom dengan warna (`primary`, `success`, `danger`) dan tata letak sejajar (`same`).
- **Auto-Clean:** Opsi **Clean Welcome** (menghapus pesan welcome sebelumnya) dan **Clean Service** (menghapus pesan sistem *join/left*).
- **Live Preview:** Admin dapat menguji tampilan akhir pesan Welcome langsung di PM sebelum diterapkan.

### 4. Rules Grup (`/rules`)
- Menampilkan aturan grup dengan format rapi dan dapat diubah atau di-reset kapan saja melalui panel `/settings`.

### 5. Force Subscribe (Fsub) hingga 3 Channel
- Mendukung maksimal **3 channel wajib** per grup dengan pengecekan otomatis status admin bot saat pendaftaran channel.
- Tersedia **2 mode penegakan**:
  1. **Mute on Join:** Member baru otomatis di-mute sementara hingga bergabung ke seluruh channel dan menekan tombol verifikasi.
  2. **Delete on Chat:** Pesan member yang belum bergabung otomatis dihapus disertai notifikasi yang terhapus otomatis dalam 15 detik.

### 6. Runtime Guard 24/7 & Terminal Logger
- **Smart Error Classifier:** Error runtime wajar Telegram (`403` diblokir/dikick, `400` pesan sudah dihapus/tidak berubah) hanya dicatat di terminal (`WARN`), sedangkan *Critical Error* (bug kode, DB, error 5xx) dicatat di terminal (`ERR`) sekaligus dikirim ke PM `OWNER_ID`.
- **Anti-Spam Alert:** Dilengkapi cooldown per jenis error (default 5 menit) dan batas global maksimal **5 alert per 15 menit** agar PM Owner tetap bersih.
- **Polling Supervisor & Auto-Reconnect:** Otomatis menyambung ulang dengan *exponential backoff* (`3s → 6s → 15s → 30s → 60s`), penanganan khusus `409 Conflict` (jeda tenang 10 detik), dan exit bersih saat `401 Unauthorized` atau *crash loop*.
- **API Rate-Limit Guard (`429`):** Membaca `retry_after` dari Telegram dan melakukan retry otomatis terbatas agar bot tetap stabil saat grup ramai.
- **Graceful Shutdown:** Menangani `SIGINT`/`SIGTERM` dari Pterodactyl dengan menghentikan polling dan menutup koneksi SQLite WAL secara aman (`closeDb()`).
- **Zero-Dependency Terminal Logger:** Output console minimalis dengan timestamp WIB, warna ANSI (`node:util` `styleText`), level filter (`LOG_LEVEL`), dan banner startup.

### 7. Utilitas Lainnya
- `/id` — Menampilkan **User ID** dan **Chat ID** dalam tabel *tap-to-copy* beserta tombol salin cepat.
- `/cancel` — Membatalkan proses input teks/media yang sedang berlangsung di PM.

---

## 📁 Struktur Direktori

```text
kayzen-assisten/
├── data/                         # Penyimpanan database SQLite (di-ignore Git)
├── src/
│   ├── config/
│   │   └── env.js                # Loader & validasi variabel .env
│   ├── core/
│   │   ├── cache.js              # In-memory TTL cache
│   │   ├── db.js                 # Skema SQLite WAL, safe JSON parse, & closeDb()
│   │   ├── guard.js              # Runtime Guard 24/7, API 429 retry, & alert PM Owner
│   │   └── permissions.js        # Manajemen hirarki akses & cache admin grup
│   ├── lib/
│   │   └── logger.js             # Terminal logger berwarna (WIB, zero-dependency)
│   ├── modules/
│   │   ├── fsub.js               # Logika Force Subscribe 3 channel (Mute & Delete)
│   │   ├── rules.js              # Perintah /rules grup
│   │   ├── settings.js           # Panel interaktif /settings via PM
│   │   └── welcome.js            # Custom Welcome, Clean Welcome, & Clean Service
│   ├── ui/
│   │   ├── buttons.js            # Helper pembuat tombol inline
│   │   └── RichMessageBuilder.js # UI builder terstruktur, banner, & tombol berwarna
│   └── index.js                  # Entry point bot, Global Fsub, /start, & /id
├── .env                          # Konfigurasi environment aktif (di-ignore Git)
├── .env.example                  # Template konfigurasi environment
├── .gitignore
├── package.json
└── README.md
```

---

## ⚙️ Instalasi & Konfigurasi

### 1. Prasyarat
- **Node.js v24+** (menggunakan `process.loadEnvFile`, `node:sqlite`, dan `util.styleText` bawaan)
- Bot Telegram dari `@BotFather` dengan **Allow Groups** aktif

### 2. Setup Environment
Salin file `.env.example` menjadi `.env`:
```bash
cp .env.example .env
```

Isi konfigurasi di dalam `.env`:
```env
BOT_TOKEN=token_bot_dari_botfather
OWNER_ID=id_telegram_owner

GLOBAL_FSUB_CHANNEL=@infokayzen
COMMUNITY_GROUP_URL=<link_grup_komunitas_telegram>

# Opsional: Logger & Runtime Guard 24/7 (sudah punya default aman)
LOG_LEVEL=info
DEV_ALERT=true
DEV_ALERT_COOLDOWN_SEC=300
```

| Variabel | Wajib | Default | Keterangan |
| :--- | :---: | :---: | :--- |
| `BOT_TOKEN` | Ya | - | Token bot dari `@BotFather` |
| `OWNER_ID` | Ya | - | Telegram User ID pemilik bot (akses penuh + penerima alert kritis) |
| `GLOBAL_FSUB_CHANNEL` | Opsional | `""` | `@username` atau ID channel wajib untuk Global Fsub `/start` |
| `COMMUNITY_GROUP_URL` | Opsional | `""` | Link grup komunitas yang muncul di menu `/start` |
| `LOG_LEVEL` | Opsional | `info` | Batas level log terminal (`debug`, `info`, `warn`, `error`) |
| `DEV_ALERT` | Opsional | `true` | Aktif/matikan notifikasi Critical Error ke PM `OWNER_ID` |
| `DEV_ALERT_COOLDOWN_SEC` | Opsional | `300` | Jeda cooldown (detik) sebelum error yang sama dikirim ulang |

> **Catatan:** Pastikan bot sudah dijadikan **Admin** di channel `GLOBAL_FSUB_CHANNEL` maupun channel Fsub tiap grup agar bot dapat memeriksa status keanggotaan user, dan pastikan akun `OWNER_ID` sudah pernah mengirim `/start` ke bot agar alert PM dapat masuk.

### 3. Install Dependency & Jalankan Lokal
```bash
npm install

# Mode development (auto-reload)
npm run dev

# Mode production
npm start
```

---

## 🚀 Deploy 24/7 di Pterodactyl

1. **Matikan instance lokal** terlebih dahulu agar tidak terjadi `409 Conflict`.
2. Di tab **Startup** Pterodactyl:
   - Pilih **Docker Image** versi **Node.js 24** (atau lebih baru).
   - Set file utama / startup command ke `src/index.js` (atau `npm start`).
3. Pull dari GitHub atau upload `src/`, `package.json`, dan `package-lock.json` (jangan upload `node_modules/`).
4. Buat file `.env` di File Manager panel sesuai template di atas, lalu jalankan `npm install` (hanya menginstall `grammy`).
5. Klik **Start** dan pastikan banner startup serta log `Polling aktif` muncul di console.
6. Saat ingin menghentikan/restart bot, selalu pakai tombol **Stop / Restart** biasa (bukan *Kill*) agar SQLite WAL ditutup bersih oleh graceful shutdown.

---

## 🗺️ Roadmap Selanjutnya (Phase 2)
- [ ] **Moderasi Grup:** Perintah `/ban`, `/unban`, `/mute`, `/unmute`, `/warn`, dan `/purge`.
- [ ] **Dashboard Global Owner:** Statistik total grup aktif, broadcast pengumuman, dan manajemen blacklist.
- [ ] **AI Smart Guard:** Filter anti-spam otomatis dan auto-reply FAQ berbasis Gemini API.
