# 🤖 Kayzen Guard

Bot manajemen & moderasi grup Telegram modern berbasis **Node.js 24+ (ESM)**, **grammY**, dan **SQLite (`node:sqlite`)** tanpa dependency database eksternal. Dirancang ringan untuk jalan 24/7 di Pterodactyl, bebas iklan, anti-bentrok dengan bot lain di grup, serta dilengkapi UI tombol berwarna khas Telegram melalui `RichMessageBuilder`.

---

## ✨ Fitur Utama

### 1. Global Force Subscribe (`/start`) & Anti-Bentrok Grup
- Memverifikasi keanggotaan user pada **Channel Wajib** sebelum membuka menu utama bot di PM (dengan pengecualian otomatis untuk `OWNER_ID`).
- Mendukung *deep linking* (`/start set_<chat_id>`) agar Pemilik Grup yang membuka pengaturan dari grup langsung diarahkan ke panel pengaturan setelah lolos verifikasi.
- **Anti-Spam Multi-Bot di Grup:** Perintah `/start` dan `/settings` polosan di dalam grup otomatis diabaikan agar tidak bentrok dengan bot lain. Menu command `/` Telegram otomatis disinkronkan per *scope* (**PM**, **Member Grup**, **Admin Grup**, dan **PM Global Owner**).

### 2. Panel Pengaturan Interaktif (`/kz` via PM)
- Ketik `/kz`, `/kzsettings`, atau `/settings@usernamebot` di dalam grup lalu klik tombol untuk mengatur seluruh konfigurasi secara privat di PM bot.
- **Auto-Clean 1,5 Menit:** Kartu tombol pengaturan (maupun notifikasi penolakan akses) beserta pesan pemicu di grup otomatis terhapus dalam **90 detik** agar chat grup tetap bersih.
- **Akses Ketat Creator-Only:** Hanya **Global Owner (`OWNER_ID`)** dan **Pemilik Grup (Creator)** yang memiliki wewenang mengubah Welcome, Rules, Fsub, dan konfigurasi Moderasi. Admin biasa tidak dapat mengutak-atik `/kz`, namun tetap bebas dari Fsub & Anti-Link serta dapat menjalankan perintah moderasi sesuai izin Telegram mereka.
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

### 6. Moderasi Grup & Anti-Link *(Phase 2A)*
- **Perintah Lengkap** *(mendukung format standar maupun prefix unik `/kz*`)*:
  - `/ban`, `/unban` *(atau `/kzban`, `/kzunban`)* — Blokir / buka blokir member via reply atau User ID.
  - `/mute [durasi] [alasan]`, `/unmute` *(atau `/kzmute`, `/kzunmute`)* — Mute permanen atau berdurasi cepat (`10m`, `2h`, `1d`, `1w`).
  - `/warn [alasan]`, `/unwarn [all]`, `/warns` *(atau `/kzwarn`, `/kzunwarn`, `/kzwarns`)* — Sistem peringatan otomatis lengkap dengan tombol cepat **♻️ Hapus 1 Warn**. Jika mencapai batas warn (default `3x`, bisa diatur `2x`–`5x` di `/kz`), member otomatis di-**Mute** atau di-**Ban**.
  - `/purge` *(atau `/kzpurge`)* — Reply pesan batas atas untuk menghapus pesan massal hingga 200 pesan sekali eksekusi (konfirmasi auto-clean dalam 8 detik).
- **Anti-Link Otomatis:** Dapat diaktifkan per grup lewat `/kz` → **🛡 Moderasi** untuk menghapus pesan berisi URL/tautan dari member biasa (Admin/Creator otomatis bebas).
- **Toggle Anti-Bentrok:** Jika grup sudah memakai bot moderasi lain, Creator bisa mematikan **Perintah Moderasi** di `/kz` sehingga `/ban`, `/mute`, `/warn`, `/purge` diabaikan total.
- **Proteksi Target:** Bot otomatis menolak moderasi terhadap dirinya sendiri, `OWNER_ID`, Creator, maupun sesama Admin grup.

### 7. Dashboard Global Owner *(Phase 2B)*
- **Panel `/kzadmin` (Khusus `OWNER_ID` via PM):**
  - **Statistik Real-Time:** Jumlah grup aktif/nonaktif, pemakaian fitur (Welcome, Fsub, Anti-Link), total blacklist, metrik database SQLite, RAM, dan uptime.
  - **Daftar & Kontrol Grup:** Telusuri semua grup secara berhalaman (*pagination*), lihat detail pengaturan grup, paksa bot **🚪 Keluar Grup**, atau **🚫 Blacklist & Keluar** sekali klik.
  - **Group Membership Tracker (`my_chat_member`):** Otomatis mencatat saat bot masuk/keluar grup dan langsung meninggalkan grup jika grup tersebut ada di Global Blacklist.
  - **Manajemen Global Blacklist:** Tambah/hapus user atau grup via UI Dashboard atau command cepat `/kzbl <id> [alasan]` dan `/kzunbl <id>`.
  - **Broadcast Grup Aman:** Kirim pengumuman (teks, foto + caption, atau media lain via `copyMessage`) ke seluruh grup aktif dengan tahap **Preview Konfirmasi**, jeda kirim aman, auto-nonaktifkan grup yang sudah me-kick bot, dan laporan hasil akhir.

### 8. Pemeliharaan Database & Auto-Backup Harian
- **Migrasi Skema (`PRAGMA user_version`):** Struktur tabel dikelola dengan versioning otomatis di `src/core/db.js` (saat ini **`v2`**) sehingga penambahan kolom/tabel berjalan mulus tanpa menghapus data lama.
- **Maintenance Ringan Harian:** Menjalankan `PRAGMA wal_checkpoint(TRUNCATE)` dan `PRAGMA optimize` secara otomatis setiap hari pada jam yang ditentukan (default **03:00 WIB**) agar file `-wal` tetap kecil dan query optimal.
- **Auto-Backup Snapshot Utuh (`VACUUM INTO`):** Menghasilkan 1 file `.db` tunggal yang bersih & padat tanpa mengunci bot, mengirimkannya ke PM `OWNER_ID` (atau channel backup privat via `DB_BACKUP_CHAT_ID`), lalu langsung menghapus file temp dari disk.
- **Backup Manual (`/kzbackup`):** Perintah khusus `OWNER_ID` (juga tersedia tombol cepat di `/kzadmin`) untuk mengambil snapshot database kapan saja.

### 9. Runtime Guard 24/7 & Terminal Logger
- **Smart Error Classifier:** Error runtime wajar Telegram (`403` diblokir/dikick, `400` pesan sudah dihapus/tidak berubah) hanya dicatat di terminal (`WARN`), sedangkan *Critical Error* (bug kode, DB, error 5xx) dicatat di terminal (`ERR`) sekaligus dikirim ke PM `OWNER_ID`.
- **Anti-Spam Alert:** Dilengkapi cooldown per jenis error (default 5 menit) dan batas global maksimal **5 alert per 15 menit** agar PM Owner tetap bersih.
- **Polling Supervisor & Auto-Reconnect:** Otomatis menyambung ulang dengan *exponential backoff* (`3s → 6s → 15s → 30s → 60s`), penanganan khusus `409 Conflict` (jeda tenang 10 detik), dan exit bersih saat `401 Unauthorized` atau *crash loop*.
- **API Rate-Limit Guard (`429`):** Membaca `retry_after` dari Telegram dan melakukan retry otomatis terbatas agar bot tetap stabil saat grup ramai.
- **Graceful Shutdown:** Menangani `SIGINT`/`SIGTERM` dari Pterodactyl dengan menghentikan polling dan menutup koneksi SQLite WAL secara aman (`closeDb()`).
- **Zero-Dependency Terminal Logger:** Output console minimalis dengan timestamp WIB, warna ANSI (`node:util` `styleText`), level filter (`LOG_LEVEL`), dan banner startup.

---

## 📋 Daftar Perintah Ringkas

| Perintah | Lokasi | Akses | Fungsi |
| :--- | :--- | :--- | :--- |
| `/start` | PM *(di grup wajib `/start@bot`)* | Semua | Menu utama & verifikasi Global Fsub |
| `/kz`, `/kzsettings`, `/settings@bot` | Grup | Creator & Owner | Buka panel pengaturan grup via PM (auto-clean 1,5 menit) |
| `/rules`, `/kzrules` | Grup | Semua | Menampilkan aturan grup |
| `/id`, `/kzid` | PM & Grup | Semua | Menampilkan User ID & Chat ID dengan tombol salin cepat |
| `/ban`, `/unban` *(+`/kz*`)* | Grup | Admin (`Restrict`) | Ban / unban member dari grup |
| `/mute`, `/unmute` *(+`/kz*`)* | Grup | Admin (`Restrict`) | Mute permanen atau berdurasi (`10m`/`2h`/`1d`) & unmute |
| `/warn`, `/unwarn` *(+`/kz*`)* | Grup | Admin (`Restrict`) | Beri / hapus peringatan (auto-mute/ban saat batas tercapai) |
| `/warns`, `/kzwarns` | Grup | Semua | Cek jumlah & riwayat peringatan |
| `/purge`, `/kzpurge` | Grup | Admin (`Delete`) | Hapus pesan massal (reply batas atas, maks 200 pesan) |
| `/cancel` | PM | Creator & Owner | Membatalkan sesi input yang sedang berjalan |
| `/kzadmin` | PM | Global Owner | Buka Dashboard Global Owner (statistik, grup, blacklist, broadcast) |
| `/kzbl`, `/kzunbl` | PM & Grup | Global Owner | Tambah / hapus user atau grup pada Global Blacklist |
| `/kzbackup` | PM & Grup | Global Owner | Maintenance ringan & kirim snapshot `.db` ke PM Owner |

---

## 📁 Struktur Direktori

```text
kayzen-guard/
├── data/                         # Penyimpanan database SQLite (di-ignore Git)
├── src/
│   ├── config/
│   │   └── env.js                # Loader & validasi variabel .env
│   ├── core/
│   │   ├── backup.js             # Scheduler maintenance harian, auto-backup, & /kzbackup
│   │   ├── cache.js              # In-memory TTL cache
│   │   ├── db.js                 # Skema SQLite WAL (v2), migrasi user_version, warns, blacklist, & VACUUM INTO
│   │   ├── guard.js              # Runtime Guard 24/7, API 429 retry, & alert PM Owner
│   │   └── permissions.js        # Hirarki akses (Creator-only settings & izin moderasi admin)
│   ├── lib/
│   │   └── logger.js             # Terminal logger berwarna (WIB, zero-dependency)
│   ├── modules/
│   │   ├── fsub.js               # Logika Force Subscribe 3 channel (Mute & Delete)
│   │   ├── moderation.js         # Moderasi grup (/ban, /mute, /warn, /purge) & Anti-Link
│   │   ├── owner.js              # Dashboard Global Owner (/kzadmin), Broadcast, Blacklist, & Group Tracker
│   │   ├── rules.js              # Perintah /rules & /kzrules grup
│   │   ├── settings.js           # Panel interaktif /kz via PM, Native Channel Picker, & menu Moderasi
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
4. **Start** kembali bot — seluruh pengaturan Welcome, Rules, Fsub, Moderasi, Warns, dan Blacklist akan kembali utuh.

---

## 🗺️ Roadmap
- [x] **Phase 2A — Moderasi Grup:** Perintah `/ban`, `/unban`, `/mute`, `/unmute`, `/warn`, `/unwarn`, `/warns`, `/purge`, dan Anti-Link per grup.
- [x] **Phase 2B — Dashboard Global Owner:** Panel `/kzadmin`, statistik total grup aktif, group tracker, broadcast pengumuman, dan manajemen Global Blacklist.
- [ ] **Phase 2C — AI Smart Guard:** Filter anti-spam otomatis dan auto-reply FAQ berbasis Gemini API.
