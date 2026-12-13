# Pairing dan Session Mobile

Status: **spesifikasi**. QR seamless sudah dipilih sebagai jalur utama; endpoint server (`POST /v1/auth/pairing-tokens`, `POST /v1/auth/pair`) tersedia, client Mobile belum diimplementasikan. `POST /v1/devices/pair` dengan PIN tetap menjadi fallback.

## 1. Model akun

- Satu akun lokal per server. Tidak ada akun terpisah per perangkat.
- Akun dibuat lewat first-run Web. Jika `GET /v1/auth/status` mengembalikan `account_exists: false`, Mobile menampilkan “Selesaikan setup di Web” dan tidak membuat akun kedua.
- Mobile boleh login manual dengan `display_name` + PIN lewat `POST /v1/auth/sessions`.
- Pairing QR membuat **session perangkat** untuk akun yang sudah ada, bukan akun baru.

## 2. Alur QR seamless (utama)

```mermaid
sequenceDiagram
  participant W as Web (sudah login)
  participant S as API
  participant M as Mobile
  W->>S: POST /v1/devices/pairing-challenges
  S-->>W: challenge_id, secret, base_urls, expires_at
  W->>W: render QR
  M->>M: scan QR, tampilkan server + konfirmasi
  M->>S: POST /v1/devices/pairing-challenges/{id}/claim
  S-->>M: token, expires_at, account
```

### Payload QR

Gunakan format yang bisa diparse tanpa menjalankan aksi otomatis:

```text
malamin://pair?v=1&base=http%3A%2F%2F192.168.1.20%3A3040&cid=pch_...&secret=...
```

Aturan:

- `base` adalah origin server, bukan path.
- `cid` adalah ID challenge; `secret` adalah nilai acak sekali pakai.
- Jangan pernah menaruh PIN, session token, atau API key di QR.
- Mobile menampilkan “Hubungkan ke `<base>`?” dan menunggu konfirmasi user. Jangan auto-claim saat scan.
- Jika QR berisi origin yang tidak masuk akal (mis. IP publik acak), tampilkan peringatan; user tetap bisa membatalkan.

### Endpoint yang diusulkan

**`POST /v1/devices/pairing-challenges`** — butuh Bearer Web.

Response `201`:

```json
{
  "challenge_id": "pch_...",
  "secret": "...",
  "base_urls": ["https://malamin.example.com", "http://192.168.1.20:3040"],
  "expires_at": "2026-11-29T10:05:00Z"
}
```

- `base_urls` membantu saat Web dibuka lewat `localhost`; Web memilih URL yang bisa dijangkau HP.
- `Cache-Control: no-store`.
- Audit `device.pairing_challenge.create`.
- Rate limit per akun/session dan IP.

**`POST /v1/devices/pairing-challenges/{challengeId}/claim`** — tanpa Bearer.

Request:

```json
{
  "secret": "...",
  "device_name": "Pixel 9",
  "platform": "android"
}
```

Response `201`: bentuk yang sama dengan `sessionResponse`:

```json
{
  "token": "...",
  "expires_at": "2026-12-29T10:00:00Z",
  "account": { "id": "usr_...", "display_name": "..." }
}
```

- `platform` eksplisit karena User-Agent Flutter bukan Android/iOS.
- `device_name` disanitasi; maksimal 80 karakter.
- `Cache-Control: no-store`.
- Audit `device.pair`.
- Claim sukses membuat session dan menandai challenge `used_at`.
- Jika response hilang, token tidak dapat diputar ulang. User membuat QR baru; session lama dapat dicabut dari Web.

### Data challenge

Tabel yang disarankan:

| Field | Isi |
|---|---|
| `id` | `pch_...` opaque |
| `account_id` | pemilik akun |
| `created_by_session_id` | session Web yang membuat |
| `secret_hash` | SHA-256 dari secret; secret asli tidak disimpan |
| `expires_at` | 2–5 menit |
| `used_at` | null sampai claim |
| `attempts` | maksimal 5 |
| `created_at` | audit |

Aturan:

- Secret 32 byte acak; bandingkan hash secara aman.
- Challenge hanya untuk satu akun dan satu session pembuat.
- Challenge kedaluwarsa/terpakai menghasilkan error actionable (`PAIRING_EXPIRED`, `PAIRING_USED`, `PAIRING_INVALID`).
- Jangan mencatat secret di log, audit, atau error detail.
- Bersihkan challenge kedaluwarsa secara berkala.

## 3. Fallback PIN manual

Alur ini sudah ada:

1. `GET /v1/auth/status` → pastikan akun ada.
2. `POST /v1/devices/pair` dengan `{ display_name, pin, device_name }`.
3. Simpan token di secure storage.

Gunakan fallback ini jika kamera tidak tersedia, QR kedaluwarsa, atau client QR belum tersedia. PIN tidak boleh disimpan di perangkat.

## 4. Session lifecycle

- Session opaque, disimpan server sebagai hash.
- Masa berlaku saat ini 30 hari; tidak ada refresh token.
- `401 AUTH_REQUIRED` atau `SESSION_EXPIRED` berarti token tidak valid/kedaluwarsa.
- Pada `401`: hentikan request, hapus token dari secure storage, tampilkan layar pairing/login. Jangan retry loop.
- `DELETE /v1/auth/sessions/current` logout perangkat ini.
- `GET /v1/devices` menampilkan metadata aman.
- `DELETE /v1/devices/{deviceSessionId}` mencabut perangkat lain; gunakan dari Web.
- Jangan menyimpan token di `SharedPreferences` biasa, log, crash report, atau screenshot.

## 5. State Mobile

| State | Arti | Aksi |
|---|---|---|
| `NEEDS_SERVER_URL` | belum ada base URL | input URL / scan QR |
| `CHECKING_CONNECTION` | validasi `/healthz` + `/auth/status` | timeout + retry |
| `AUTHORIZATION_REQUIRED` | server hidup, belum punya session | QR/PIN |
| `PAIRING_PENDING` | challenge dibuat/dipindai, menunggu claim | batalkan / coba lagi |
| `CONNECTED` | token valid | buka Hari Ini |
| `SYNCING` | memuat data | skeleton; jangan blokir navigasi |
| `OFFLINE` | jaringan gagal | read-only cache jika ada; tulis/AI nonaktif |
| `SYNC_FAILED` | server error/konflik | pesan actionable + retry |
| `SESSION_EXPIRED` | token ditolak | pairing/login ulang |
| `SIGNED_OUT` | user logout | bersihkan token |

## 6. Keamanan yang wajib

- TLS untuk public deployment; QR hanya berisi origin HTTPS di production.
- `MALAMIN_PUBLIC_ORIGIN` harus sama dengan origin Web/QR.
- Jangan menaruh `secret`, token, PIN, atau `Authorization` di log/analytics.
- Jangan membuka deep link `malamin://` tanpa konfirmasi user.
- Jangan percaya nama server dari QR sampai user melihat dan menyetujuinya.
- Jangan menyimpan BYOK key di Mobile.
- Revoke session yang mencurigakan dari Web; Mobile harus menerima `401` pada request berikutnya.
- Pairing challenge dan login PIN memakai rate limit server; jangan menambah retry otomatis agresif.

## 7. Keputusan yang masih terbuka

- Pilihan state management Flutter.
- Library secure storage final.
- TTL challenge final (disarankan 5 menit).
- Apakah pairing challenge dapat dibuat dari first-run Web sebelum onboarding selesai.
- Dukungan iOS dan deep link universal.
