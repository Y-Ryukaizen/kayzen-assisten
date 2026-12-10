# 🤖 Kayzen Assisten

Bot manajemen grup Telegram modern berbasis **Node.js 24 (ESM)**, **grammY**, dan **SQLite (`node:sqlite`)** tanpa dependency database eksternal. Dirancang ringan, bebas iklan, serta dilengkapi UI tombol berwarna khas Telegram melalui `RichMessageBuilder`.

---

## ✨ Fitur Utama (Phase 1)

### 1. Global Force Subscribe (`/start`)

- Memverifikasi keanggotaan user pada **Channel Wajib** sebelum membuka menu utama bot di PM (dengan pengecualian otomatis untuk `OWNER_ID`).
- Mendukung _deep linking_ (`/start set_<chat_id>`) agar admin yang membuka `/settings` dari grup langsung diarahkan ke panel pengaturan setelah lolos verifikasi.

### 2. Panel Pengaturan Interaktif (`/settings` via PM)

- Admin cukup mengetik `/settings` di dalam grup lalu klik tombol untuk mengatur seluruh konfigurasi secara privat di PM bot.
- Dilengkapi pembatasan hak akses berjenjang (**Global Owner**, **Group Creator**, dan **Group Admin**) dengan _in-memory TTL cache_ serta tombol **Refresh Admin**.

### 3. Custom Welcome & Clean Service

- **Template Dinamis:** Mendukung tag HTML (`<b>`, `<i>`, `<code>`, `<blockquote>`) dan variabel otomatis:
  - `{mention}` — Mention user baru
  - `{first}` — Nama depan user
  - `{username}` — Username Telegram user
  - `{chatname}` — Nama grup
  - `{id}` — User ID
  - `{chatid}` — Group ID
- **Banner & Tombol Berwarna:** Mendukung banner gambar/video (URL Catbox atau `file_id`) serta tombol URL custom dengan warna (`primary`, `success`, `danger`) dan tata letak sejajar (`same`).
- **Auto-Clean:** Opsi **Clean Welcome** (menghapus pesan welcome sebelumnya) dan **Clean Service** (menghapus pesan sistem _join/left_).
- **Live Preview:** Admin dapat menguji tampilan akhir pesan Welcome langsung di PM sebelum diterapkan.

### 4. Rules Grup (`/rules`)

- Menampilkan aturan grup dengan format rapi dan dapat diubah atau di-reset kapan saja melalui panel `/settings`.

### 5. Force Subscribe (Fsub) hingga 3 Channel

- Mendukung maksimal **3 channel wajib** per grup dengan pengecekan otomatis status admin bot saat pendaftaran channel.
- Tersedia **2 mode penegakan**:
  1. **Mute on Join:** Member baru otomatis di-mute sementara hingga bergabung ke seluruh channel dan menekan tombol verifikasi.
  2. **Delete on Chat:** Pesan member yang belum bergabung otomatis dihapus disertai notifikasi yang terhapus otomatis dalam 15 detik.

### 6. Utilitas Lainnya

- `/id` — Menampilkan **User ID** dan **Chat ID** dalam tabel _tap-to-copy_ beserta tombol salin cepat.
- `/cancel` — Membatalkan proses input teks/media yang sedang berlangsung di PM.

---

## 📁 Struktur Direktori

```text
kayzen-assisten/
├── data/                        # Penyimpanan database SQLite (di-ignore Git)
├── src/
│   ├── config/
│   │   └── env.js               # Loader & validasi variabel .env
│   ├── core/
│   │   ├── db.js                # Skema SQLite, TTL cache config grup, & blacklist
│   │   └── permissions.js       # Manajemen hirarki akses & cache admin grup
│   ├── modules/
│   │   ├── fsub.js              # Logika Force Subscribe 3 channel (Mute & Delete)
│   │   ├── rules.js             # Perintah /rules grup
│   │   ├── settings.js          # Panel interaktif /settings via PM
│   │   └── welcome.js           # Custom Welcome, Clean Welcome, & Clean Service
│   ├── ui/
│   │   └── RichMessageBuilder.js # UI builder terstruktur, banner, & tombol berwarna
│   └── index.js                 # Entry point bot, Global Fsub, /start, & /id
├── .env                         # Konfigurasi environment aktif (di-ignore Git)
├── .env.example                 # Template konfigurasi environment
├── .gitignore
└── package.json
```
