# Mobile API Contract

Sumber utama REST adalah OpenAPI 3.1 di `GET /openapi.json` (dibangkitkan saat build server). Saat dokumen ini ditulis: **60 path** dan **83 schema**. Jangan menulis ulang semua endpoint di sini.

## 1. Base URL dan transport

- Public: `https://malamin.example.com` (TLS wajib).
- LAN development: `http://<IP-host>:3040`; Android cleartext harus diizinkan hanya untuk debug.
- Base path: `/v1`.
- Mobile memakai `Authorization: Bearer <session-token>`; cookie browser tidak dipakai.
- Semua response JSON membawa `X-Request-Id`. Kirim `X-Request-Id` bila punya ID sendiri; server akan menolak ID berbahaya.
- Mobile mengirim `X-Device-Name` agar daftar device dapat dibaca manusia. Jangan masukkan data sensitif.

## 2. OpenAPI dan generated client

Status:

- OpenAPI tersedia dan sudah dipakai Web melalui `openapi-typescript`.
- OpenAPI sekarang membangkitkan `operationId` stabil dari method + path (mis. `postAuthSessions`). Regenerate dokumen sebelum membangkitkan client Dart.
- OpenAPI 3.1 belum tentu didukung penuh oleh generator Dart pilihan. Lakukan spike kecil:
  1. generate client;
  2. compile;
  3. panggil `GET /v1/auth/status`, `POST /v1/auth/sessions`, `GET /v1/bootstrap`;
  4. panggil satu endpoint dengan `If-Match` dan `Idempotency-Key`.
- Jika generator gagal, buat export OpenAPI 3.0 khusus codegen. Jangan mengubah kontrak server hanya demi generator.
- Generated client hanya untuk REST. SSE memakai wrapper manual di [`STREAMING.md`](STREAMING.md).
- Commit generated client dan pin versi generator. Jangan edit hasil generate manual.

## 3. Header yang wajib dipahami

| Header | Arah | Aturan |
|---|---|---|
| `Authorization` | request | `Bearer <token>` untuk semua endpoint terautentikasi |
| `Idempotency-Key` | request | Wajib pada POST yang mengubah state/agent; reuse key yang sama saat retry |
| `If-Match` | request | Wajib pada `PATCH`/action yang mengubah resource berversion; nilai `"<version>"` |
| `If-None-Match` | request | `*` untuk create-first resource tertentu, mis. availability |
| `X-Request-Id` | request/response | Opsional di request; selalu ada di response |
| `X-Device-Name` | request | Nama perangkat yang aman, maksimal 80 karakter |
| `Accept` | request | `application/json`; `text/event-stream` hanya untuk stream |
| `Retry-After` | response | Ada saat `429`; hormati nilainya |

Endpoint yang menerbitkan token plaintext (`/auth/register`, `/auth/sessions`, `/devices/pair`, dan claim pairing) **tidak** memakai replay response. Jika response hilang, buat session/QR baru; jangan berharap token lama diputar ulang.

## 4. Error envelope

Semua error memakai bentuk:

```json
{
  "code": "ACTIONABLE_MESSAGE_CODE",
  "message": "Aksi yang bisa dilakukan user",
  "retryable": false,
  "details": {},
  "requestId": "req_..."
}
```

Aturan client:

- Tampilkan `message`; `code` untuk percabangan; `requestId` untuk diagnostik.
- Jangan menampilkan `details` mentah.
- `401 AUTH_REQUIRED`/`SESSION_EXPIRED`: hapus token, hentikan request terautentikasi, arahkan ke pairing/login.
- `409 CONSTRAINT_VIOLATION`: tampilkan konflik; jangan overwrite.
- `412 SYNC_CONFLICT`: muat ulang resource, jangan kirim ulang dengan version lama.
- `429`: hormati `Retry-After`; jangan loop.
- `PROVIDER_UNAVAILABLE`: jelaskan bahwa AI tidak tersedia; fungsi manual tetap bisa.

## 5. Idempotency dan version

### Idempotency

- Buat satu key per aksi user, bukan per retry.
- Retry jaringan memakai key yang sama dan payload yang sama.
- Key yang sama dengan payload berbeda menghasilkan `409 IDEMPOTENCY_CONFLICT`.
- Retensi server minimal 24 jam; jangan mengandalkan retry berhari-hari.

### Version/ETag

- Resource mutable membawa `version` dan `ETag`.
- `PATCH` dan action yang mengubah resource memerlukan `If-Match`.
- Mismatch menghasilkan `412 SYNC_CONFLICT`.
- Simpan `version` terakhir di state; jangan menyusun version sendiri.

## 6. Pagination, waktu, dan tag

- List memakai cursor: `limit` default 50, maksimum 100, `cursor` opaque; response `{ items, next_cursor, has_more }`.
- Timestamp ISO 8601 UTC dengan `Z`. Tampilkan dalam timezone perangkat/user.
- Selalu kirim IANA `timezone` pada capture/planning; jangan hanya mengirim offset.
- Jangan mengubah waktu lokal menjadi UTC tanpa timezone.
- `tags` adalah `string[]` lowercase, maksimal 8 per task, terdeduplikasi.

## 7. Endpoint yang paling sering dipakai Mobile

| Aspek | Endpoint |
|---|---|
| Auth | `GET /auth/status`, `POST /auth/sessions`, `DELETE /auth/sessions/current` |
| Pairing | lihat [`PAIRING_AND_SESSION.md`](PAIRING_AND_SESSION.md) |
| Bootstrap | `GET /bootstrap` |
| Hari Ini | `GET /today` (lihat OpenAPI untuk query) |
| Kalender | `GET /calendar` |
| Tugas | `GET /tasks`, `GET /tasks/{id}`, `PATCH /tasks/{id}` |
| Capture | `POST /agent/capture-sessions` (+ `?stream=true`, `/{id}/answers`, `/{id}/confirm`) |
| Asisten | `GET /assistant/sessions`, `POST /assistant/sessions/{id}/messages?stream=true` |
| Approval | `POST /assistant/proposals/{id}/approve`, `reject`, `revise`, `undo` |
| Focus | `POST /focus-sessions`, `POST /focus-sessions/{id}/finish` |
| Outcome | `GET /outcomes` |
| Reminder | `GET /reminders`, `POST /reminders/{id}/snooze`, `POST /reminders/{id}/dismiss` |

Path persis, schema, dan status mengikuti OpenAPI. Tabel ini hanya peta navigasi.

## 8. CORS dan origin

- Web dan API harus berada di origin yang sama, mis. `https://malamin.example.com`.
- Jangan mengaktifkan CORS `*`.
- Native Flutter tidak mengirim `Origin`; server tetap memeriksa `Host` dan Bearer.
- Jika nanti Web dan API dipisah domain, tambahkan origin exact ke allowlist dan dokumentasikan CORS sebelum implementasi.

## 9. Swagger UI

- Swagger UI hanya untuk development: `MALAMIN_ENABLE_API_DOCS=true`, lalu buka `/docs`.
- Default `false`; jangan aktifkan di public production.
- Swagger UI bukan runtime mobile dan bukan sumber tipe. Sumber tetap `/openapi.json`.
- Untuk mencoba endpoint terautentikasi, ambil token dari `POST /v1/auth/sessions`, klik **Authorize**, masukkan token.
