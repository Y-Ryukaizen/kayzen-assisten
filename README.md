# 🤖 Kayzen Assisten

Bot manajemen grup Telegram modern berbasis **Node.js 24+ (ESM)**, **grammY**, dan **SQLite (`node:sqlite`)** tanpa dependency database eksternal. Dirancang ringan untuk jalan 24/7 di Pterodactyl, bebas iklan, anti-bentrok dengan bot lain di grup, serta dilengkapi UI tombol berwarna khas Telegram melalui `RichMessageBuilder`.

---

## ✨ Fitur Utama

### 1. Global Force Subscribe (`/start`) & Anti-Bentrok Grup
- Memverifikasi keanggotaan user pada **Channel Wajib** sebelum membuka menu utama bot di PM (dengan pengecualian otomatis untuk `OWNER_ID`).
- Mendukung *deep linking* (`/start set_<chat_id>`) agar Pemilik Grup yang membuka pengaturan dari grup langsung diarahkan ke panel pengaturan setelah lolos verifikasi.
- **Anti-Spam Multi-Bot di Grup:** Perintah `/start` dan `/settings` polosan di dalam grup otomatis diabaikan agar tidak bentrok dengan bot lain. Menu command `/` Telegram otomatis disinkronkan per *scope* (**PM**, **Member Grup**, dan **Admin Grup**).

### 2. Panel Pengaturan Interaktif (`/kz` via PM)
- Ketik `/kz`, `/kzsettings`, atau `/settings@usernamebot` di dalam grup lalu klik tombol untuk mengatur seluruh konfigurasi secara privat di PM bot.
- **Auto-Clean 1,5 Menit:** Kartu tombol pengaturan (maupun notifikasi penolakan akses) beserta pesan pemicu di grup otomatis terhapus dalam **90 detik** agar chat grup tetap bersih.
- **Akses Ketat Creator-Only:** Hanya **Global Owner (`OWNER_ID`)** dan **Pemilik Grup (Creator)** yang memiliki wewenang mengubah Welcome, Rules, dan Fsub. Admin biasa tidak dapat mengutak-atik konfigurasi bot, namun tetap bebas dari pengecekan Fsub di grup.
- Mendukung *Anonymous Creator* di grup (verifikasi User ID asli tetap ditegakkan saat masuk ke PM) serta tombol **Refresh Admin**.

### 3. Custom Welcome & Clean Service
- **Template Dinamis:** Mendukung tag HTML (`<b>`, `<i>`, `<code>`, `<blockquote>`) dan variabel otomatis:
  - `{mention}` — Mention user baru
  - `{first}` — Nama depan user
  - `{username}` — Username Telegram user
  - `{chatname}` — Nama grup
  - `{id}` — User ID
  - `{chatid}` — Group ID
- **Banner & Tombol Berwarna:** Mendukung banner gambar/video (URL Catbox atau `file_id`) serta tombol URL custom dengan warna (`primary`, `success`, `danger`) dan tata letak sejajar (`same`).
- **Auto-Clean:** Opsi **Clean Welcome** (menghapus pesan welcome sebelumnya) dan **Clean Service** (menghapus pesan sistem *join/left* bawaan Telegram).
- **Live Preview:** Uji tampilan akhir pesan Welcome langsung di PM sebelum diterapkan.

### 4. Rules Grup (`/rules` & `/kzrules`)
- Menampilkan aturan grup dengan format rapi dan dapat diubah atau di-reset kapan saja melalui panel `/kz`.

### 5. Force Subscribe (Fsub) hingga 3 Channel + Native Channel Picker
- Mendukung maksimal **3 channel wajib** per grup dengan pengecekan otomatis status admin bot saat pendaftaran channel.
- **Native Channel Picker (`📢 Pilih Channel`):** Mengambil **Channel ID (`-100xxx`)** langsung dari daftar channel di akun Telegram (publik maupun privat) lewat API `request_chat` tanpa perlu mengetik manual, lengkap dengan *auto-export* invite link untuk channel privat bila bot memiliki izin *Invite Users*. Input manual `@username` / `-100xxx` tetap tersedia sebagai cadangan.
- Tersedia **2 mode penegakan**:
  1. **Mute on Join:** Member baru otomatis di-mute sementara hingga bergabung ke seluruh channel dan menekan tombol verifikasi.
  2. **Delete on Chat:** Pesan member yang belum bergabung otomatis dihapus disertai notifikasi yang terhapus otomatis dalam 15 detik.

### 6. Pemeliharaan Database & Auto-Backup Harian
- **Migrasi Skema (`PRAGMA user_version`):** Struktur tabel dikelola dengan versioning otomatis di `src/core/db.js` sehingga penambahan kolom/tabel di masa depan (Phase 2) berjalan mulus tanpa menghapus data lama.
- **Maintenance Ringan Harian:** Menjalankan `PRAGMA wal_checkpoint(TRUNCATE)` dan `PRAGMA optimize` secara otomatis setiap hari pada jam yang ditentukan (default **03:00 WIB**) agar file `-wal` tetap kecil dan query optimal.
- **Auto-Backup Snapshot Utuh (`VACUUM INTO`):** Menghasilkan 1 file `.db` tunggal yang bersih & padat tanpa mengunci bot, mengirimkannya ke PM `OWNER_ID` (atau channel backup privat via `DB_BACKUP_CHAT_ID`), lalu langsung menghapus file temp dari disk.
- **Backup Manual (`/kzbackup`):** Perintah khusus `OWNER_ID` untuk mengambil snapshot database kapan saja (jika dipanggil di grup, file tetap dikirim secara privat ke PM Owner agar data tidak bocor).

### 7. Runtime Guard 24/7 & Terminal Logger
- **Smart Error Classifier:** Error runtime wajar Telegram (`403` diblokir/dikick, `400` pesan sudah dihapus/tidak berubah) hanya dicatat di terminal (`WARN`), sedangkan *Critical Error* (bug kode, DB, error 5xx) dicatat di terminal (`ERR`) sekaligus dikirim ke PM `OWNER_ID`.
- **Anti-Spam Alert:** Dilengkapi cooldown per jenis error (default 5 menit) dan batas global maksimal **5 alert per 15 menit** agar PM Owner tetap bersih.
- **Polling Supervisor & Auto-Reconnect:** Otomatis menyambung ulang dengan *exponential backoff* (`3s → 6s → 15s → 30s → 60s`), penanganan khusus `409 Conflict` (jeda tenang 10 detik), dan exit bersih saat `401 Unauthorized` atau *crash loop*.
- **API Rate-Limit Guard (`429`):** Membaca `retry_after` dari Telegram dan melakukan retry otomatis terbatas agar bot tetap stabil saat grup ramai.
- **Graceful Shutdown:** Menangani `SIGINT`/`SIGTERM` dari Pterodactyl dengan menghentikan polling dan menutup koneksi SQLite WAL secara aman (`closeDb()`).
- **Zero-Dependency Terminal Logger:** Output console minimalis dengan timestamp WIB, warna ANSI (`node:util` `styleText`), level filter (`LOG_LEVEL`), dan banner startup.

### 8. Daftar Perintah Ringkas
| Perintah | Lokasi | Akses | Fungsi |
| :--- | :--- | :--- | :--- |
| `/start` | PM *(di grup wajib `/start@bot`)* | Semua | Menu utama & verifikasi Global Fsub |
| `/kz`, `/kzsettings`, `/settings@bot` | Grup | Creator & Owner | Buka panel pengaturan grup via PM (auto-clean 1,5 menit) |
| `/rules`, `/kzrules` | Grup | Semua | Menampilkan aturan grup |
| `/id`, `/kzid` | PM & Grup | Semua | Menampilkan User ID & Chat ID dengan tombol salin cepat |
| `/cancel` | PM | Creator & Owner | Membatalkan input teks/media/Fsub yang sedang berjalan |
| `/kzbackup` | PM & Grup | Global Owner | Menjalankan maintenance ringan & kirim snapshot `.db` ke PM Owner |

---

## 📁 Struktur Direktori

```text
kayzen-assisten/
├── data/                         # Penyimpanan database SQLite (di-ignore Git)
├── src/
│   ├── config/
│   │   └── env.js                # Loader & validasi variabel .env
│   ├── core/
│   │   ├── backup.js             # Scheduler maintenance harian, auto-backup, & /kzbackup
│   │   ├── cache.js              # In-memory TTL cache
│   │   ├── db.js                 # Skema SQLite WAL, migrasi user_version, maintenance, & VACUUM INTO
│   │   ├── guard.js              # Runtime Guard 24/7, API 429 retry, & alert PM Owner
│   │   └── permissions.js        # Hirarki akses (Creator-only settings & bypass Fsub admin)
│   ├── lib/
│   │   └── logger.js             # Terminal logger berwarna (WIB, zero-dependency)
│   ├── modules/
│   │   ├── fsub.js               # Logika Force Subscribe 3 channel (Mute & Delete)
│   │   ├── rules.js              # Perintah /rules & /kzrules grup
│   │   ├── settings.js           # Panel interaktif /kz via PM & Native Channel Picker
│   │   └── welcome.js            # Custom Welcome, Clean Welcome, & Clean Service
│   ├── ui/
│   │   ├── buttons.js            # Helper pembuat tombol inline
│   │   └── RichMessageBuilder.js # UI builder terstruktur, banner, & tombol berwarna
│   └── index.js                  # Entry point bot, Global Fsub, /start, /id, & sync command scopes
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

# Opsional: Database Maintenance & Auto-Backup Harian
DB_AUTO_BACKUP=true
DB_BACKUP_HOUR_WIB=3
DB_BACKUP_CHAT_ID=
```

| Variabel | Wajib | Default | Keterangan |
| :--- | :---: | :---: | :--- |
| `BOT_TOKEN` | Ya | - | Token bot dari `@BotFather` |
| `OWNER_ID` | Ya | - | Telegram User ID pemilik bot (akses penuh + penerima alert & backup) |
| `GLOBAL_FSUB_CHANNEL` | Opsional | `""` | `@username` atau ID channel wajib untuk Global Fsub `/start` |
| `COMMUNITY_GROUP_URL` | Opsional | `""` | Link grup komunitas yang muncul di menu `/start` |
| `LOG_LEVEL` | Opsional | `info` | Batas level log terminal (`debug`, `info`, `warn`, `error`) |
| `DEV_ALERT` | Opsional | `true` | Aktif/matikan notifikasi Critical Error ke PM `OWNER_ID` |
| `DEV_ALERT_COOLDOWN_SEC` | Opsional | `300` | Jeda cooldown (detik) sebelum error yang sama dikirim ulang |
| `DB_AUTO_BACKUP` | Opsional | `true` | Aktif/matikan pengiriman snapshot `.db` harian (maintenance tetap jalan) |
| `DB_BACKUP_HOUR_WIB` | Opsional | `3` | Jam eksekusi maintenance & backup harian dalam WIB (`0`–`23`, default `03:00 WIB`) |
| `DB_BACKUP_CHAT_ID` | Opsional | `OWNER_ID` | Target Chat ID pengiriman backup (kosong = PM Owner; bisa diisi ID channel privat `-100xxx`) |

> **Catatan:** Pastikan bot sudah dijadikan **Admin** di channel `GLOBAL_FSUB_CHANNEL` maupun channel Fsub tiap grup agar bot dapat memeriksa status keanggotaan user, dan pastikan akun `OWNER_ID` sudah pernah mengirim `/start` ke bot agar alert & file backup harian dapat masuk ke PM.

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

## 🔄 Cara Restore Database dari Backup

Jika suatu saat server down, reinstall panel, atau pindah hosting, kembalikan data dari file `kayzen-backup-YYYY-MM-DD.db` yang terkirim di Telegram dengan langkah berikut:

1. **Stop** bot terlebih dahulu di Pterodactyl.
2. Buka folder `data/` di File Manager, lalu **hapus semua file database lama**:
   - `kayzen.db`
   - `kayzen.db-wal` *(jika ada — wajib dihapus agar tidak bentrok)*
   - `kayzen.db-shm` *(jika ada — wajib dihapus agar tidak bentrok)*
3. **Upload** file `kayzen-backup-YYYY-MM-DD.db` dari Telegram ke dalam folder `data/`, lalu **rename** menjadi `kayzen.db`.
4. **Start** kembali bot — seluruh pengaturan Welcome, Rules, Fsub, dan Blacklist akan kembali utuh.

---

## 🗺️ Roadmap Selanjutnya (Phase 2)
- [ ] **Moderasi Grup:** Perintah `/ban`, `/unban`, `/mute`, `/unmute`, `/warn`, dan `/purge`.
- [ ] **Dashboard Global Owner:** Statistik total grup aktif, broadcast pengumuman, dan manajemen blacklist.
- [ ] **AI Smart Guard:** Filter anti-spam otomatis dan auto-reply FAQ berbasis Gemini API.
