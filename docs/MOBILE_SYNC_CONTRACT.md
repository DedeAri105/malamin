# Kontrak Sinkronisasi Mobile v2.0 — Single Source of Truth untuk `malamin-mobile`

> Dokumen ini adalah kontrak resmi hasil ekstraksi kode aktual Server (`apps/server`), domain core
> (`packages/core`), dan Web (`apps/web`) pada branch `main` setelah rilis UX agent-first v2.0
> (commit terakhir yang dirujuk: `d41362b`). Setiap nama endpoint, field JSON, enum, dan kode error
> di dokumen ini diverifikasi dari file sumber; sitasi `file:baris` diberikan pada klaim kunci.
> Bila dokumen ini dan kode berbeda, **kode yang menang** — perbarui dokumen ini.

---

## 1. Ringkasan Arsitektur & Filosofi Produk (Agent-First v2.0)

MalamIn adalah *adaptive activity planner* local-first: menangkap kegiatan berbahasa alami,
mengubahnya menjadi draft terstruktur, menyusun strategi persiapan, dan menjadwalkan bloknya —
tetapi **tidak pernah mengerjakan tugas user** dan **tidak pernah mengaktifkan jadwal tanpa
validasi kode deterministik + persetujuan user** (atau auto-apply sempit yang aman dengan Undo).

Prinsip yang mengikat mobile:

1. Mobile adalah **klien tipis**. Flutter tidak menghitung jadwal otoritatif kedua; semua
   validasi konflik, hash, context-version, dan approval hidup di server + `@malamin/core`.
2. Jalur agentic (Quick Prompt & Chat) **strict BYOK**: tanpa provider/model/kredensial,
   server mengembalikan `412 PROVIDER_NOT_CONFIGURED`. Tidak ada fallback parser lokal.
3. AI menulis **kandidat**; kode memvalidasi; approval user (atau aturan auto-apply server)
   yang mengaktifkan. Hasil auto-apply selalu dapat di-Undo selama context version belum berubah.
4. Tiga pandangan — **Hari Ini, Kalender, Tugas** — membaca domain yang sama dari server
   (`GET /v1/today`, `GET /v1/calendar`, `GET /v1/tasks`). Tidak ada state jadwal lokal yang otoritatif.
5. BYOK key **tidak pernah** disimpan di perangkat mobile; mobile hanya memilih provider/model
   dan mengirim teks. Kredensial hidup terenkripsi di server lokal user.

### 1.1 Diagram alur

```mermaid
flowchart LR
    subgraph Mobile["Mobile (Flutter)"]
        QP["Quick Prompt<br/>(Hari Ini)"]
        CH["Chat Asisten"]
        CA["Kalender"]
        TA["Tugas"]
    end
    subgraph Server["Server (Fastify + SQLite)"]
        H["Unified Agent Harness v2.0<br/>5 arketipe · 6 tool · ask_user pause/resume"]
        AP["unified-apply<br/>transaksi atomik + Undo snapshot"]
        PL["Planner/manual Planning Plan<br/>preparation-proposals → plans/drafts"]
    end
    CORE["@malamin/core<br/>contracts · routine-validation · planner · hash"]
    QP -->|"POST /v1/agent/capture-sessions"| H
    CH -->|"POST /v1/assistant/sessions/:id/messages"| H
    H -->|"proposal pending"| AP
    H -->|"auto-apply aman + receipt"| AP
    AP -->|"Commitment + Task + PreparationStep + PlanRevision"| CA
    AP --> TA
    PL --> CA
    PL --> TA
    H -.-> CORE
    AP -.-> CORE
```

Alur teks (Quick Prompt, contoh *"Persiapan presentasi minggu depan"*) → deteksi arketipe →
`resolve_time`/`ask_user` bila informasi blocking kurang → `propose_strategy_plan`
(anchor opsional + blok beralasan) → soft-guard anti-bentrok (satu kali koreksi) →
**proposal pending** → kartu preview → user menyetujui → satu transaksi membuat Commitment
(anchor) + TaskDraft `staged` + Task `scheduled` + PreparationProposal + PreparationSteps +
PlanRevision aktif dengan sesi yang `preparation_step_id`-nya tertaut → muncul serentak di
Kalender & Tugas. Contoh *"Ujian Jumat 13.00–15.00"* sebagai blok tunggal → `upsert_event`
fixed → slot bebas = **auto-apply** + receipt + Undo, tanpa Task sama sekali.

### 1.2 Perbandingan entitas inti

| Entitas | Makna | Dibuat oleh | Kolom kunci | Tampil di |
|---|---|---|---|---|
| `Commitment` | Blok kalender yang memblokir waktu planner (jadwal tetap) | `upsert_event`, anchor strategi, composer manual, import | `title, start_at, end_at, block_kind (fixed\|flexible), source, status (active\|cancelled), version` | Kalender, timeline Hari Ini |
| `Task` | Satuan kerja backlog dengan deadline & progres | stage `TaskDraft`, apply strategi agent | `title, status (draft\|scheduled\|active\|completed\|archived), deadline, estimate_minutes, priority, progress, tags[], origin_draft_id, commitment_id?` | Tugas, prioritas Hari Ini |
| `PreparationStep` | Langkah persiapan satu Task (dekomposisi) | `applyStrategyPlan` (per blok), `POST /v1/preparation-proposals` (manual) | `task_id, proposal_id, title, description, estimated_minutes, order, status, source, needs_confirmation` | Panel detail Tugas (`activeRevision.preparation_steps`) |
| `PlanSession` | Blok eksekusi terjadwal di dalam revisi rencana aktif | strategi agent, planner Planning Plan | `task_id, preparation_step_id (nullable), title, start_at, end_at, duration_minutes, chunk_index/count, reason` | Kalender, Sesi Berikutnya |
| `TaskDraft` | Rancangan task yang belum menjadi Task (inbox jalur manual) | composer manual (`POST /v1/task-drafts`), apply strategi (status `staged`, langsung berpasangan Task) | `status (draft\|ready\|staged\|discarded…), staged_task_id?, deadline, estimate_minutes, tags[]` | Kotak Masuk Draft (Tugas) — hanya jalur manual |

Relasi penting: `PlanSession.preparation_step_id → PreparationStep.id` (null hanya bila sesi
dibuat tanpa langkah, mis. blok `upsert_event`); `PreparationStep.proposal_id → PreparationProposal`
(induk wajib); `Task.origin_draft_id → TaskDraft.id`; `Task.commitment_id → Commitment.id` (opsional,
task persiapan untuk sebuah acara).

---

## 2. Konvensi API Global

| Aspek | Kontrak |
|---|---|
| Base URL | Server lokal/self-host user, mis. `http://192.168.1.5:3000`. Semua endpoint berprefix `/v1`. Mobile menyimpan base URL dari pairing (lihat Bab 3) dan tidak pernah hardcode host. |
| Auth | `Authorization: Bearer <opaque-token>` untuk semua endpoint `requireAuth`. Bearer diprioritaskan; cookie `malamin_session` adalah jalur web saja. Format token diterima regex `^Bearer ([A-Za-z0-9\-._~+/]+=*)$` (`apps/server/src/http/auth.ts:9`). |
| Umur sesi | 30 hari sejak dibuat; hanya hash SHA-256 yang disimpan server. **Tidak ada refresh token/endpoint refresh** — sesi kedaluwarsa berarti login/pairing ulang. |
| Kegagalan auth | Tanpa token → `401 AUTH_REQUIRED`; token kedaluwarsa/dicabut → `401 SESSION_EXPIRED`. Mobile wajib memetakan keduanya ke layar login (state `SESSION_EXPIRED`), bukan retry buta. |
| Header idempotensi | Semua mutasi idempotent (`POST/PATCH/PUT/DELETE` di controller web) mengirim `Idempotency-Key` (unik per upaya logis, **key yang sama dipakai ulang saat retry**, TTL 5 menit di klien web). Endpoint yang mewajibkan key akan menolak tanpa key dengan `400 INVALID_REQUEST`. |
| Header konkurensi | Update entitas berversi mengirim `If-Match: "<version>"` (dikutip). Tak cocok → `412 SYNC_CONFLICT`. Create availability memakai `If-None-Match: *`. |
| Timezone | **Tidak ada header timezone.** Timezone selalu lewat body/query (`timezone` IANA, mis. `Asia/Jakarta`). Semua timestamp disimpan ISO-8601 UTC; semua jam dinding `"HH:mm"` 24-jam. |
| Metadata perangkat (opsional) | `X-Device-Name` (maks 80 char, disanitasi) dapat dikirim saat register/login/pair; `platform` diturunkan server dari `User-Agent`. |
| `requestId` | Klien web membuat `X-Request-Id` per request. Server selalu membalas envelope error dengan `requestId`. |
| Pagination | List task/draft/commitment/revision: query `limit` + `cursor`; respons `{items, next_cursor, has_more}`. |

### 2.1 Envelope error standar

Semua error berbentuk (diverifikasi `packages/core/src/contracts.ts:66-72`):

```json
{ "code": "AUTH_REQUIRED", "message": "Nama atau PIN salah.",
  "retryable": false, "details": {}, "requestId": "req_…" }
```

| Situasi | HTTP | `code` | Catatan mobile |
|---|---|---|---|
| Validasi payload Zod | 422 | `VALIDATION_FAILED` | `details.issues[] = {path, code, message}` (path dot-join) |
| Validasi bisnis rutinitas | 400 | `INVALID_REQUEST` | `details = {field:"weekly_windows", issues:[…]}` (Bab 4) |
| Belum login | 401 | `AUTH_REQUIRED` | tampilkan login |
| Sesi mati | 401 | `SESSION_EXPIRED` | tampilkan login + notice |
| Bentrok versi | 412 | `SYNC_CONFLICT` | muat ulang entitas, jangan timpa |
| Idempotency key bentrok payload | 409 | `IDEMPOTENCY_CONFLICT` | buat key baru untuk upaya logis baru |
| AI belum diatur | 412 | `PROVIDER_NOT_CONFIGURED` | arahkan ke Pengaturan → AI (strict BYOK) |
| Rate limit | 429 | `RATE_LIMITED` (`retryable:true`) | backoff |
| Tidak ditemukan | 404 | `NOT_FOUND` | — |
| Persetujuan wajib | 409/412* | `APPROVAL_REQUIRED` / `CONSTRAINT_VIOLATION` | konteks per endpoint (Bab 6) |
| Gagal jaringan (sisi klien) | — | `INTERNAL_ERROR`, `retryable:true` | klien web memetakan gagal `fetch` ke ini dengan pesan ramah |

Enum `code` lengkap di core: `INVALID_REQUEST, AUTH_REQUIRED, SESSION_EXPIRED, OUT_OF_SCOPE_INTENT,
NOT_FOUND, CONTEXT_VERSION_CONFLICT, APPROVAL_REQUIRED, CONSTRAINT_VIOLATION, SYNC_CONFLICT,
IDEMPOTENCY_CONFLICT, PLAN_EXPIRED, INVALID_TIME_WINDOW, VALIDATION_FAILED, RATE_LIMITED,
INTERNAL_ERROR, PROVIDER_UNAVAILABLE, PROVIDER_NOT_CONFIGURED, INTEGRATION_AUTH_REQUIRED,
STORAGE_FAILURE` (`contracts.ts:44-64`).

### 2.2 Endpoint deprecated / sudah dihapus — DILARANG dipanggil mobile

| Endpoint lama | Status aktual |
|---|---|
| `POST /v1/time-resolutions` (+ panel "Uji Resolusi Waktu Deterministik") | **Tidak ada** — nihil di seluruh `apps/server/src`, `apps`, `packages`. Resolusi waktu kini internal via tool `resolve_time`. Skema `timeResolutionSchema` masih ada di core sebagai residu kontrak, bukan endpoint. |
| `POST /v1/captures` (capture deterministik lama) | **Tidak ada.** Pengganti: keluarga `/v1/agent/capture-sessions*` (Bab 6). Skema `captureResponseSchema`/`captureUndoRequestSchema` di core adalah residu, bukan endpoint aktif. |
| `GET /v1/agent/capture-sessions` (list) & `GET …/:sessionId` | **Tidak ada.** Klien tidak boleh polling sesi; alur dibawa oleh respons POST + SSE. |
| Endpoint cancel capture khusus | **Tidak ada.** Batal = `confirm {approved:false}`. |
| `GET /v1/ai/selection`, `DELETE /v1/ai/selection` | **Tidak ada.** Baca selection lewat `GET /v1/ai/status`. |
| Refresh token (`/refresh`) | **Tidak ada** (Bab 3). |
| `POST /v1/tasks` (create task langsung), `DELETE` task/commitment/draft | **Tidak ada.** Task lahir hanya dari stage draft atau apply strategi agent. |
| `POST /v1/plans/drafts/:draftId/revise` | **Tidak ada.** Revisi = `decision:"request_changes"` pada endpoint decision. |

Daftar registrasi route aktual ada di `apps/server/src/app.ts:115-135` (16 modul) + `GET /healthz` +
`GET /openapi.json`. Kontrak mesin tetap `/openapi.json` bila mobile ingin codegen.

---

## 3. Kontrak Autentikasi, QR Pairing, & Manajemen Akun

Akun bersifat **lokal tunggal per server**: PIN numerik 6–12 digit (`/^\d{6,12}$/`) + nama
tampilan. Tidak ada email/password/OAuth/multi-akun. Register kedua ditolak
`409 CONSTRAINT_VIOLATION` dengan `details.reason = "account_exists"`.

### 3.1 Tabel endpoint

| Method & Path | Auth | Request | Response sukses | Error spesifik |
|---|---|---|---|---|
| `GET /v1/auth/status` | publik | — | `200 {account_exists: boolean}` | — |
| `POST /v1/auth/register` | publik | `{display_name (trim 1–80), timezone (IANA), pin}` | `201 {token, expires_at, account}` | IANA invalid → 422 `details.field:"timezone"`; akun ada → 409 di atas |
| `POST /v1/auth/sessions` (login) | publik | `{display_name, pin}` | `201 {token, expires_at, account}` | salah → `401 AUTH_REQUIRED "Nama atau PIN salah."` |
| `DELETE /v1/auth/sessions/current` (logout) | Bearer | — | `204` kosong | hanya sesi saat ini yang dicabut |
| `POST /v1/auth/change-pin` | Bearer | `{current_pin, new_pin}` | `204` kosong | PIN lama salah → `401 "PIN saat ini salah."`. **Sesi lain TIDAK dicabut.** |
| `POST /v1/auth/reset-account` | Bearer | `{pin, confirmation_text: "HAPUS SEMUA DATA"}` (literal persis, case-sensitive) | `200 {reset: true}` | PIN salah → 401. Efek: lihat §3.3 |
| `POST /v1/auth/pairing-tokens` | Bearer | — (tanpa body) | `200 {token, expires_at, pairing_url_hint}` | TTL token **5 menit**; token sekali pakai |
| `POST /v1/auth/pair` (tukar QR) | publik | `{token, device_name? (1–80)}` | `201 {token, expires_at, account}` (tanpa cookie) | tak ada/sudah dipakai → 401; kedaluwarsa → `410 NOT_FOUND` |
| `POST /v1/devices/pair` (fallback PIN) | publik | `{device_name (WAJIB), display_name, pin}` | `201 {token, expires_at, account}` | salah → 401 |
| `GET /v1/devices` | Bearer | — | `200 {items: DeviceSession[]}` | item: `{id, device_name, platform, is_current, created_at, last_used_at, expires_at, revoked_at}` |
| `DELETE /v1/devices/:deviceSessionId` | Bearer | — | `204` | tak ditemukan → 404. **Tidak ada guard sesi-sendiri** — mencabut sesi sendiri diperbolehkan server; mobile sebaiknya menyembunyikan aksi itu untuk `is_current`. |
| `GET /v1/bootstrap` | Bearer | — | `200 {account, availability\|null, commitments[], active_session}` | commitments aktif maks 100 |
| `POST /v1/onboarding/complete` | Bearer + `If-Match` + `Idempotency-Key` | `{}` | `200 account` + `ETag: "v<version>"` | tanpa key → 400; versi tak cocok → 412 |
| `POST /v1/onboarding/restart` | Bearer + `If-Match` + `Idempotency-Key` | `{}` | `200 account` (`onboarding_completed=false`) | sama seperti complete |

Bentuk `account`: `{id, display_name, timezone, onboarding_completed, version, created_at, updated_at}`.
Bentuk sesi sukses: `{token, expires_at, account}`. Mobile menyimpan `token` di secure storage
(Keychain/Keystore) — **tidak pernah** di plaintext preferences.

### 3.2 Pairing mobile (urutan wajib)

1. Server (web/desktop) memanggil `POST /v1/auth/pairing-tokens` → `{token, expires_at, pairing_url_hint}`.
   `pairing_url_hint` hanya berisi `` `${origin}/v1/auth/pair` `` **tanpa token**.
2. Web membentuk isi QR di klien: `` `malamin://pair?server=${serverUrl}&token=${token}` ``
   (`serverUrl` memakai `window.location.origin` browser di produksi, termasuk HTTPS di balik
   reverse proxy; `pairing_url_hint` menjadi fallback untuk localhost/LAN). Fallback label teks
   hanya token mentah. **Format QR adalah konvensi klien** — mobile wajib mengurai skema
   `malamin://pair` dengan query `server` + `token`, dan juga menerima token mentah bila user
   menempel manual.
3. Mobile memanggil `POST {server}/v1/auth/pair` `{token, device_name}` → menerima sesi Bearer.
   Konsumsi token atomik satu kali di server.
4. Fallback bila kamera/QR gagal: `POST /v1/devices/pair` dengan nama tampilan + PIN + `device_name`.

Contoh respons:

```json
// POST /v1/auth/pairing-tokens → 200
{ "token": "<base64url>", "expires_at": "2026-12-15T10:05:00.000Z",
  "pairing_url_hint": "http://192.168.1.5:3000/v1/auth/pair" }

// POST /v1/auth/sessions → 201
{ "token": "<opaque>", "expires_at": "2027-01-14T10:00:00.000Z",
  "account": { "id": "usr_…", "display_name": "Budi", "timezone": "Asia/Jakarta",
               "onboarding_completed": false, "version": 1,
               "created_at": "…", "updated_at": "…" } }
```

### 3.3 Efek `reset-account` dan batas-batasnya

- Menghapus **seluruh data akun**: outcomes, focus sessions, reminders, preparation steps &
  proposals, assistant sessions/messages/proposals, agent capture sessions, capture clarifications,
  plan revisions/drafts, approvals, tasks, task drafts, commitments, areas, ai selections,
  availability, planning contexts, pairing tokens, **sessions (termasuk sesi pemanggil)**,
  audit events, idempotency keys akun, lalu baris `users`; plus menghapus **file** direktori
  kredensial BYOK di server. Setelah reset, `GET /v1/auth/status` kembali `account_exists:false`.
- `change-pin` sebaliknya hanya mengganti hash PIN — sesi lain tetap hidup.
- Tidak ada endpoint refresh, "revoke all sessions", atau ganti nama perangkat. Perpanjangan
  sesi = login/pairing baru.

---

## 4. Kontrak Rutinitas 7 Hari, Jam Tidur, Jam Tenang, & Validasi Anti-Overlap

### 4.1 Endpoint & skema

| Method & Path | Kontrak |
|---|---|
| `GET /v1/availability` | `200` + `ETag: "v<n>"` bila record ada; bila belum ada → **200 body literal `null`** tanpa ETag. |
| `PUT /v1/availability` | Satu-satunya jalur tulis (create & update sama-sama `200`). Wajib `Idempotency-Key`. Create: kirim `If-None-Match: *` (bila header `If-Match` ikut → 412). Update: kirim `If-Match: "<version>"` (wajib; tak cocok → `412 SYNC_CONFLICT`). |

Skema `weekly_windows` (persis dari core):

```ts
weekly_windows: Array<{
  day:   number;   // int 0..6 — TIDAK memakai nama hari/default()
  start: string;   // "HH:mm" 00:00–23:59
  end:   string;   // "HH:mm"; start !== end dipaksa Zod (422 bila sama)
}>                   // maks 21 item total
```

Pemetaan hari yang dipakai web dan **wajib dipakai mobile agar identik**:
**Senin=1, Selasa=2, Rabu=3, Kamis=4, Jumat=5, Sabtu=6, Minggu=0**
(`apps/web/src/components/WeeklyScheduleEditor.tsx:17-25`).

Payload `PUT /v1/availability` — field wajib: `timezone`, `sleep_start`, `sleep_end`,
`quiet_hours_start`, `quiet_hours_end`, `weekly_windows`. Field fokus **opsional tanpa default**:
`focus_start?`, `focus_end?`, `preferred_session_minutes?` (int 5–240),
`preferred_break_minutes?` (int 1–120).

```json
{ "timezone": "Asia/Jakarta", "sleep_start": "22:30", "sleep_end": "06:00",
  "quiet_hours_start": "22:30", "quiet_hours_end": "06:00",
  "weekly_windows": [{ "day": 1, "start": "08:00", "end": "21:00" }],
  "preferred_session_minutes": 50, "preferred_break_minutes": 10 }
```

Semantik field fokus kosong: create+absen → tersimpan NULL (hilang dari JSON); update+absen →
nilai lama dipertahankan; update+`null` eksplisit → field dihapus. Respons sukses adalah
record availability lengkap dengan `id`, `version` (create=1, update naik 1), timestamps.

**Default:** server/core **tidak punya default** untuk tidur/tenang/fokus (kolom NOT NULL tanpa
DEFAULT; `GET` sebelum PUT pertama = `null`). Nilai awal yang dilihat user berasal dari UI web:
tidur `22:30–06:00`, jam tenang menyusul tidur, slot editor bawaan `08:00–21:00` maks 3 slot/hari.
Mobile wajib meniru prefill UI ini, bukan menganggap field server punya default.

### 4.2 Validasi anti-overlap (wajib direplikasi identik di mobile)

`validateRoutineWeeklyWindows({sleepStart, sleepEnd, weeklyWindows})` di
`packages/core/src/routine-validation.ts` mengembalikan issue terstruktur:

```ts
{ day: number, slotIndex: number,                      // slotIndex = posisi di antara window hari yang sama (0-based)
  code: "invalid_range" | "sleep_overlap" | "slot_overlap", message: string }
```

Aturan semantik (segmen aktif didefinisikan dari jam tidur; ujung hari = `23:59`):

| Kondisi tidur | Segmen aktif yang sah |
|---|---|
| `sleepStart > sleepEnd` (lintas tengah malam, mis. 22:30–06:00) | satu segmen `[06:00, 22:30]` |
| `sleepStart < sleepEnd` (mis. 01:00–08:00) | `[00:00, 01:00]` dan `[08:00, 23:59]` |
| `sleepStart === sleepEnd` | tanpa restriksi tidur (`[00:00, 23:59]`) |
| Format tidur tak ter-parse | fail-closed: semua slot ditolak |

Per slot, urutannya: (1) `invalid_range` bila format salah atau `start >= end` — slot seperti ini
tidak diperiksa lanjut; (2) `sleep_overlap` bila slot tidak **sepenuhnya** di dalam satu segmen
aktif, pesan persis `` `Slot ${start}–${end} menabrak jam tidur (${sleepStart}–${sleepEnd}).` ``;
(3) `slot_overlap` bila menabrak slot lain di hari yang sama — pesan
`` `Slot ${start}–${end} bertabrakan dengan slot lain di hari yang sama.` ``.
**Ujung bertemu selalu diizinkan** (`08:00–12:00` + `12:00–15:00` sah; `start === sleepEnd` dan
`end === sleepStart` sah). Slot yang sudah kena `sleep_overlap` tetap ikut pemeriksaan antar-slot.
Urutan hasil: issue invalid/tidur dalam urutan input, lalu issue antar-slot per hari.

Di server, kegagalan ini dipetakan ke
`400 INVALID_REQUEST`, `details = {field:"weekly_windows", issues:[…]}`, `message` = pesan issue
pertama. Kegagalan Zod (hari di luar 0–6, format salah, `start===end`, >21 item) terjadi lebih dulu
sebagai `422 VALIDATION_FAILED` — jadi dari API, yang realistis mencapai 400 adalah
`start > end`, `sleep_overlap`, dan `slot_overlap`.

`quiet_hours_*` **tidak divalidasi** terhadap tidur/windows di server maupun core — perlakukan
sebagai jendela notifikasi bebas (default UI: mengikuti jam tidur; bisa dipisahkan).

Helper pendamping `findNextAvailableWeeklySlot({sleepStart, sleepEnd, dayWindows})` →
`{start, end} | null` (tanpa field hari): dipakai editor untuk menyarankan slot baru yang aman —
slot terakhir yang sah dilanjutkan dari ujungnya dengan durasi sama, di-clamp ke segmen aktif;
tanpa slot lama, segmen aktif terpanjang disarankan. Mobile wajib meniru perilaku ini pada tombol
"+ slot" agar tidak pernah menghasilkan slot tabrakan.

Client-side di mobile: jalankan validasi yang sama **sebelum** PUT (sorot kartu hari/slot yang
bermasalah per `slotIndex`), blokir simpan, dan tetap tangani `400 INVALID_REQUEST` dari server
sebagai sumber kebenaran terakhir.

---

## 5. Kontrak BYOK AI, Live Models, & Model Switcher

### 5.1 Daftar provider terkurasi (id persis)

Server hanya mengekspos provider pure API-key terverifikasi + satu custom lokal
(`apps/server/src/ai/catalog.ts:44-73`). Provider OAuth/IAM internal (bedrock, azure, copilot,
codex, ant-ling, baseten) **tidak** diekspos. Label tidak ada di server (`GET /v1/ai/providers`
mengembalikan `string[]` id) — mobile memakai tabel label berikut (disalin dari web,
catatan: label `custom-openai` memang berbeda antara wizard dan Pengaturan di web; pilih satu
dan konsisten):

| ID | Label disarankan | Auth |
|---|---|---|
| `opencode-go` | OpenCode Go | API key |
| `openai` | OpenAI | API key |
| `anthropic` | Anthropic | API key |
| `google` | Google | API key |
| `openrouter` | OpenRouter | API key |
| `groq` | Groq | API key |
| `deepseek` | DeepSeek | API key |
| `mistral` | Mistral AI | API key |
| `xai` | xAI | API key |
| `custom-openai` | Lokal / Custom OpenAI-Compatible | API key opsional + `base_url` wajib tersimpan dari wizard/pengaturan |

### 5.2 Tabel endpoint `/v1/ai/*` (semua `requireAuth`)

| Method & Path | Request | Response kunci |
|---|---|---|
| `GET /v1/ai/status` | — | `{providers:[{provider,type,configured,verification_status?,verified_at?,last_error_category?,last_latency_ms?}], selection\|null, mode, overrides, resolved_defaults:{quick,chat}}` |
| `GET /v1/ai/providers` | — | `{providers: string[]}` |
| `GET /v1/ai/models?provider=&refresh=` | `provider` wajib; `refresh=true\|1` melewati cache | `{provider, models:[{id,name,contextWindow,reasoning?}], source?:"live"\|"fallback", fetched_at?, warning?}` |
| `POST /v1/ai/test-connection` | `{provider, model}` (Idempotency-Key wajib) | lihat §5.4 |
| `PUT /v1/ai/credentials/:provider` | `{api_key?, base_url?}` minimal satu | `{provider, type:"api_key", configured:true}` |
| `DELETE /v1/ai/credentials/:provider` | — | `{provider, configured:false}` |
| `PUT /v1/ai/selection` | `{provider, model, mode?:"auto"\|"manual", overrides?:{temperature?,max_output_tokens?,thinking_level?:"off"\|"low"\|"medium"\|"high"}}` | selection tersimpan |

Aturan keras:

- `base_url` hanya sah untuk `custom-openai`; provider lain mengirim `base_url` tanpa `api_key`
  → `400 VALIDATION_FAILED` field `base_url`. Tanpa credential tersimpan, daftar model tidak
  pernah di-fetch mentah ke provider — server langsung fallback katalog statis + `warning`.
- **Tidak ada default selection.** Tanpa baris selection, `selection: null` dan jalur agent gagal
  `412 PROVIDER_NOT_CONFIGURED` — UI tidak boleh "mengisi diam-diam" model dari katalog statis.
- Cache live: TTL 5 menit per provider+fingerprint kredensial; `refresh=true` melewati cache;
  timeout fetch 8 detik.
- **Filter non-chat** diterapkan hanya pada daftar live (substring case-insensitive pada id):
  `embedding, embed, rerank, whisper, tts, transcribe, moderation, dall-e, imagen, flux,
  stable-diffusion`. Model custom via `PUT /v1/ai/selection` tidak pernah difilter.
- Parsing live menerima `{data:[…]}`, `{models:[…]}`, atau array telanjang; id dari
  `id|name|model|modelId` (`google`: prefix `models/` dibuang).

### 5.3 Alur 3 tahap BYOK (identik di Wizard & Pengaturan)

1. **Simpan Kunci & Muat Model** — `PUT /v1/ai/credentials/:provider` lalu
   `GET /v1/ai/models?provider=…&refresh=true`. Tidak menembak test-connection. Input kunci
   dikosongkan setelah tersimpan (write-only, tidak pernah dibaca balik).
2. **Pilih Model** — `ModelSelect` searchable di atas daftar live (`GET /v1/ai/models`);
   tombol **Muat ulang model** memanggil ulang dengan `refresh=true`; field *Custom Model ID*
   hanya ada di layar pengaturan/wizard. Bila belum ada pilihan valid → kosong dengan placeholder
   (`Pilih model...`), **tanpa pre-select statis**.
3. **Simpan & Uji Koneksi** — aktif hanya bila kredensial tersimpan **dan** model terpilih;
   memanggil `PUT /v1/ai/selection` lalu `POST /v1/ai/test-connection`. Hasil uji tidak
   memblokir penyimpanan (`aiSaved` tetap true walau belum `verified`).

Badge verifikasi per provider (dari `verification_status`): Belum dikonfigurasi /
Tersimpan · Belum teruji / Tersimpan · Gagal / Terhubung & Terverifikasi.

### 5.4 Respons `POST /v1/ai/test-connection`

```json
{ "provider": "opencode-go", "model": "<id>", "status": "connected",
  "latency_ms": 842, "verified": true,
  "message": "Koneksi berhasil. Model merespons permintaan uji.",
  "checked_at": "2026-12-15T10:00:00Z" }
```

- `status` ∈ `connected | rate_limited | auth | model_access_disabled | model_unavailable |
  timeout | provider_error`; sukses persis ketika `status:"connected"` dan `verified:true`.
- `category` (hanya saat gagal): `auth | model | network | rate_limit | app_error` — pemetaan
  ke status: auth→`auth` (atau `model_access_disabled` bila teks provider menyebutnya),
  rate_limit→`rate_limited`, model→`model_unavailable`, network→`timeout`,
  app_error→`provider_error`. Klasifikasi mendahulukan status HTTP (401/403→auth, 429→rate_limit,
  400/404→model, 408/504→network) lalu teks pesan.
- Uji memakai pesan `"Balas OK."`, timeout 15 dtk, `maxTokens` 1024 bila model reasoning else 32.
  Hasilnya disimpan sebagai metadata verifikasi provider (tanpa secret) dan muncul di
  `GET /v1/ai/status`; berubahnya fingerprint kredensial membatalkan status verified lama.
- Guard: provider/model tak dikenal → 404; kredensial belum disimpan → `400 INVALID_REQUEST`.

### 5.5 ModelSwitcher (Quick Prompt & Chat)

- Chip menampilkan `{label provider} · {model}` atau `AI · Belum dipilih`.
- Popover dibuka → daftar live per provider terkonfigurasi (cache in-memory; tombol refresh
  ikon-putar melewati cache). Popover: lebar `w-72..80`, daftar `max-h-56`, baris tipis 1 baris,
  pencarian `Cari model...` real-time, scrollbar tipis hover-only tanpa panah + overscroll-contain.
- **Tidak ada input Model ID Kustom di popover depan** — hanya di Pengaturan/Wizard.
- Model reasoning: pilih model → kontrol **Effort** 1 baris (`Low | Med | High`) → tombol
  `Gunakan Model Ini` menyimpan `PUT /v1/ai/selection {mode:"manual", overrides:{thinking_level}}`.
  Mengubah effort model yang sudah aktif langsung menyimpan dengan level baru.
- Provider gagal/kosong di-fetch menampilkan arahan teks ke Pengaturan → AI; tidak ada katalog
  statis yang dipaksa tampil sebagai pengganti diam-diam.

---

## 6. Kontrak Alur Agentic (Quick Prompt & Asisten)

### 6.1 Lifecycle sesi capture (Quick Prompt)

| Method & Path | Request | Hasil |
|---|---|---|
| `POST /v1/agent/capture-sessions` | `{text (≤4000), timezone (IANA)}` | `200` body sesi (di bawah). Menjalankan turn mode `quick`. |
| `POST /v1/agent/capture-sessions/:sessionId/answers` | `{answers: Record<string,string>}` (nilai ≤1000 char) | Melanjutkan turn yang pause (`waiting_for_user` saja; `round` naik). |
| `POST /v1/agent/capture-sessions/:sessionId/confirm` | `{approved: boolean}` | true → apply dalam transaksi; false → `cancelled`. |
| `POST /v1/agent/capture-sessions/:sessionId/revise` | `{instruction (≤2000)}` | turn baru mode quick dengan history lama (`waiting_for_confirmation` saja). |
| `POST /v1/agent/capture-sessions/:sessionId/escalate` | `{}` | `201 {assistant_session_id, title, proposal_ids, pending_tool_call_id}` — melanjutkan di Chat tanpa mengubah status capture. |

Semua mutasi memakai `Idempotency-Key` wajib dan rate-limit capture. Bentuk respons di semua
endpoint di atas:

```json
{ "session_id": "acs_…", "status": "waiting_for_user | waiting_for_confirmation | completed | failed | cancelled",
  "questions": [], "proposal": null, "result": null, "error": null }
```

`questions` terisi hanya saat `waiting_for_user`; `proposal` hanya saat
`waiting_for_confirmation`. Batas klarifikasi: maks **3 round** (`409 CONSTRAINT_VIOLATION`
"Batas klarifikasi tercapai. Mulai capture baru." setelahnya). Per panggilan `ask_user`:
maks 1 pertanyaan (quick) / 2 (chat), 2–4 chip opsi per pertanyaan.

Transisi: sesi dibuat `waiting_for_user` → hasil turn dipetakan
(`awaiting_user→waiting_for_user`, ada proposal→`waiting_for_confirmation`, gagal→`failed`,
lainnya→`completed`). `confirm approved:true` menerapkan proposal; bila masih ada proposal
pending tersisa sesi tetap `waiting_for_confirmation`, selain itu `completed`.

**Contoh objek `proposal`** (nilai field `proposal` pada respons sesi saat
`waiting_for_confirmation`, dan payload event SSE `proposal_preview`). Ini bentuk
`UnifiedProposal` (`apps/server/src/ai/unified-harness.ts:200-211`); untuk chat, objek
tersimpan di server memakai skema `assistantProposalSchema` di bawahnya:

```json
{
  "id": "apr_…",
  "kind": "strategy_plan",
  "action_type": "reschedule_plan",
  "title": "Persiapan presentasi minggu depan",
  "summary": "Anchor presentasi Jumat 13.00, tiga blok persiapan sebelumnya.",
  "requires_approval": true,
  "proposal_hash": "sha256:9f2c…",
  "expected_context_version": 42,
  "diff": [
    { "field": "anchor_event", "label": "Acara inti", "before": null, "after": "Presentasi — Jumat 13.00–15.00" },
    { "field": "blocks", "label": "Blok persiapan", "before": null, "after": "3 blok terjadwal" }
  ],
  "payload": {
    "anchor_event": { "title": "Presentasi", "start_at": "2026-12-18T06:00:00Z", "end_at": "2026-12-18T08:00:00Z" },
    "blocks": [
      { "title": "Riset materi", "start_at": "2026-12-15T12:00:00Z", "end_at": "2026-12-15T13:30:00Z", "reason": "Kumpulkan data dulu", "order": 0 },
      { "title": "Buat slide", "start_at": "2026-12-16T12:00:00Z", "end_at": "2026-12-16T14:00:00Z", "reason": "Setelah riset selesai", "order": 1 }
    ],
    "summary": "Dua blok sebelum anchor."
  },
  "created_at": "2026-12-15T03:00:00Z"
}
```

Field wajib untuk klien: `proposal_hash` + `expected_context_version` adalah pasangan bukti
persetujuan (dikirim apa adanya pada approve Bab 6.4); `action_type` ∈
`update_availability | create_commitment | update_commitment | cancel_commitment |
create_task_draft | update_task | archive_task | reschedule_plan | schedule_direct_block`;
`kind` ∈ `event | strategy_plan | schedule_change`. Blok strategi di `payload.blocks[]`
berbentuk persis `{title, start_at, end_at, reason, order?}` (1–200 item), dan
`payload.anchor_event` (bila ada) persis `{title, start_at, end_at}`.

Bentuk tersimpan untuk chat (`assistantProposalSchema`, `packages/core/src/contracts.ts:1192-1209`)
menambah `session_id`, `message_id`, `schedule_diff`, `auto_applied`, `can_undo`, `status`
(`pending|approved|rejected|expired|reverted`), `applied_resource_id`, `decided_at`. Untuk
proposal `reschedule_plan`, `schedule_diff` berbentuk
`{timezone, changes:[{key, task_id, preparation_step_id|null, title, change:"moved|added|removed|unchanged", before:{start_at,end_at}|null, after:{start_at,end_at}|null}]}`;
untuk proposal lain `schedule_diff` adalah `null` dan perubahan diringkas di `diff[]`
(`{field,label,before|null,after|null}`).

Kartu `ProposalPreviewCard` (web) tidak membaca JSON mentah ini secara langsung, melainkan model
turunan `ProposalPreviewModel` (`apps/web/src/components/hybrid/types.ts:41-50`):
`{proposalId, title, summary, kind, anchorEvent:{title,startAt,endAt}|null, blocks:[{id,title,startAt|null,endAt|null,reason,enabledByDefault,editable?}], hasConflict, displacedCount}`.
Mobile boleh menggambar langsung dari `UnifiedProposal.payload.blocks` — hasilnya setara;
`id` blok lokal bebas dari klien Python/Flutter.

**Contoh `result.receipts[]`** (respons final sesi `completed` dengan auto-apply; dipakai
`AutoAppliedReceiptCard`). Tipe server `UnifiedReceipt` (`unified-harness.ts:213-220`):

```json
{
  "receipts": [
    {
      "receipt_id": "rcp_…",
      "status": "applied",
      "summary": "Kondangan Sabtu 19.00–21.00 tercatat sebagai acara tetap.",
      "undoable": true,
      "proposal_id": "apr_…",
      "created_at": "2026-12-15T03:01:00Z"
    }
  ]
}
```

`status` ∈ `applied | rejected | failed`; hanya `applied` yang berpotensi `undoable:true`.
Undo memakai `proposal_id` receipt tersebut ke endpoint Bab 6.3. Kartu web memetakan receipt
*applied change* menjadi `ReceiptCardModel` (`types.ts:4-13`):
`{receiptId, title, startAt|null, endAt|null, flexibility:"fixed"|"flexible", summary?, undoable, proposalId|null}`
(judul/rentang/fleksibilitas diambil dari `applied_changes[].after`, bukan dari receipt).

### 6.2 Event SSE

Aktif hanya bila query `?stream=true` pada `POST` capture/messages; framing
`event: <nama>\ndata: <JSON>\n\n`, `Content-Type: text/event-stream`. Klien mobile memakai
fetch-stream reader (bukan EventSource, agar bisa membawa header Bearer).

| Event | Payload | Arti |
|---|---|---|
| `activity` | `{stage, label}`; stage ∈ `reading_input\|resolving_time\|reading_context\|preparing_draft\|finalizing` | aktivitas tingkat tinggi (label bahasa Indonesia dari harness) |
| `step` | `{tool, label, status:"start"\|"end"}` | satu langkah tool |
| `thinking` | `{delta}` | stream reasoning model, dipotong maks 24.000 char/turn; **transient** — tidak disimpan DB, tidak boleh dikirim balik |
| `text` | `{delta, reset?}` | delta teks jawaban |
| `ask_user` | `{session_id, tool_call_id, questions:[{id,prompt,options?,allow_custom}]}` | turn pause menunggu jawaban |
| `proposal_preview` | `{session_id, proposal}` | proposal pending siap ditinjau (action_type, diff, hash, expected_context_version) |
| `receipt` | `{session_id, receipt_id, …}` | perubahan auto-apply sudah tercatat (payload SSE tidak membawa flag undoable — klien membaca `result.receipts` pada respons final) |
| `final` | body respons akhir endpoint | terminasi sukses |
| `error` | `{code,message,retryable,requestId?}` | kegagalan turn |

Tanpa `final`, stream yang berakhir dianggap gagal — klien menampilkan error retryable.
Catatan jujur: di web, event `activity` dari sesi capture selalu `null` di hook klien; jangan
mengandalkan label aktivitas capture sebagai selalu ada — `step`/`thinking`/`text` adalah permukaan utama.

### 6.3 Undo

`POST /v1/assistant/proposals/:proposalId/undo` — body kosong, `Idempotency-Key` wajib.
Syarat: proposal `status:"approved"`, undo snapshot valid, dan
`applied_context_version` pada payload **persis sama** dengan context version planning saat ini.
Bila versi sudah berubah → `CONTEXT_VERSION_CONFLICT` dengan
`details {expected_context_version, current_context_version}` — **Undo stale selalu ditolak**,
tidak pernah menimpa data baru. Sukses → `200 {proposal, context_version}`, status proposal
menjadi `reverted`.

### 6.4 Chat Asisten persisten

| Method & Path | Isi kunci |
|---|---|
| `GET /v1/assistant/sessions` | `{items:[{id,title,created_at,updated_at,message_count,pending_proposals_count}]}` |
| `POST /v1/assistant/sessions` | `{title?}` → `201` summary (default `"Sesi Baru"`) |
| `GET /v1/assistant/sessions/:sessionId` | `{session, messages[], proposals[]}` |
| `DELETE /v1/assistant/sessions/:sessionId` | `204` |
| `GET /v1/assistant/sessions/:sessionId/export` | `{exported_at, session, messages, proposals}` (tanpa secret) |
| `POST /v1/assistant/sessions/:sessionId/messages` | `{content (1–4000), timezone, now?, retry_of_message_id?, execution_mode?:"smart_auto"\|"confirm_all"}` → respons `{session, user_message, assistant_message, proposals[], provider_status, provider_error, tools_used}`; bila sesi punya pertanyaan pending, pesan user baru dipakai sebagai jawaban |
| `POST /v1/assistant/proposals/:proposalId/approve` | `{proposal_hash}` — wajib cocok; menerapkan + menyimpan undo snapshot & `applied_context_version`; respons `{proposal, applied_resource_id, context_version}` |
| `POST /v1/assistant/proposals/:proposalId/reject` | body kosong → status `rejected` |
| `POST /v1/assistant/proposals/:proposalId/revise` | `{proposal_hash, session_overrides[1..100]}` — **hanya** `reschedule_plan`; meng-expire lama, membuat proposal baru |

Konteks tambahan chat: bila ada pertanyaan `ask_user` pending, jawaban dikirim sebagai pesan baru ke endpoint messages yang sama (web menggabungkan jawaban ke teks pesan). Mode `execution_mode`: `smart_auto` (default) membolehkan auto-apply aman + Undo; `confirm_all` memaksa semua proposal menunggu approval.

### 6.5 Lima arketipe agent → tool → efek akhir

Skill kanonik: `apps/server/src/ai/skills/malamin-unified.skill.ts:51-56`. Tool allowlist per turn (dengan limit panggilan): `ask_user` (1), `get_schedule_context` (2), `resolve_time` (4), `upsert_event` (4), `propose_strategy_plan` (2), `manage_schedule` (3).

| # | Arketipe | Tool utama | Efek akhir |
|---|---|---|---|
| 1 | Acara tetap pasif (rapat, kuliah, janji, kondangan) | `upsert_event` kind `fixed` | Bebas bentrok → auto-apply + receipt; bentrok → proposal `schedule_direct_block` menunggu approval |
| 2 | Aktivitas fleksibel (olahraga, belajar santai, hobi) | `upsert_event` kind `flexible` (default skema) | Sama seperti #1 |
| 3 | Acara ber-persiapan / milestone (ujian, interview, presentasi, lomba) | `propose_strategy_plan` dengan `anchor_event` (dipaksa fixed) | Selalu proposal menunggu approval; apply = anchor Commitment + Task + steps + sesi + revisi (§6.6) |
| 4 | Target/proyek bertenggat (makalah, skripsi, belajar UAS) | `propose_strategy_plan` tanpa anchor | Proposal `reschedule_plan` menunggu approval; deadline task = `anchor.start ?? payload.deadline ?? blok terakhir` |
| 5 | Todo cepat < 60 menit | `upsert_event` satu blok | Auto-apply bila bebas; proposal bila bentrok |

Perilaku tool penentu lain: `upsert_event` pada event yang sudah ada **selalu** proposal `update_commitment` (tidak pernah auto-apply). `propose_strategy_plan` yang bentrok mengembalikan `conflicts_detected` + `suggested_free_slots` untuk **satu kali** koreksi dari agent. `manage_schedule`: `update_details` pada event = auto-apply; shift/cancel/archive dan perubahan sesi = proposal (`reschedule_plan` / `cancel_commitment` / `archive_task` / `update_commitment`). Out-of-scope intent tidak memanggil tool apa pun (respons bounded 3 langkah: akui maksud, jelaskan batas, tawarkan aksi terdekat).

Konteks yang diinjeksi ke prompt tiap turn: system prompt skill + context digest (profil tidur/fokus/preferred minutes, `weekly_windows`, hari-hari berisi slot awake/busy/free, asumsi) + baris tanggal lokal/zona/`now`. Bila profil tidur kosong, digest memakai asumsi `23:00–06:00` dan mencatatnya sebagai asumsi — asumsi tidak pernah disimpan sebagai preferensi tanpa persetujuan.

### 6.6 Urutan efek transaksi `applyStrategyPlan` (kontrak yang harus dipahami klien)

Seluruhnya dalam **satu transaksi SQLite** batch; kegagalan apa pun membatalkan semuanya:

1. Parse payload `{anchor_event?, blocks[1..200]{title,start_at,end_at,reason,order?}, summary?, deadline?}`; periksa `expected_context_version` segar; validasi semua rentang; kumpulkan konflik vs jadwal aktif + overlap intra-rencana — bentrok saat apply → `approvalRequired` (tidak ada penambalan diam-diam).
2. Bila `anchor_event`: insert Commitment `source:"manual"`, `block_kind:"fixed"`.
3. Insert TaskDraft `status:"staged"`, `source:"capture"`, `staged_task_id` terisi; insert Task `status:"scheduled"`, `origin_draft_id` menunjuk draft itu.
4. Insert `PreparationProposal` (`source:"ai_proposal"`, `status:"proposed"`), lalu satu `PreparationStep` (`status:"scheduled"`, `needs_confirmation:0`, `description=block.reason`, `estimated_minutes` = durasi blok dijepit 5..1440, `step_order=index+1`) per blok terurut.
5. Buat PlanSession per blok dengan **`preparation_step_id` tertaut** ke step pasangannya, `chunk_index/count` konsisten, `reason=block.reason`.
6. Revisi aktif sebelumnya dipertahankan dan digabung: task/steps/sesi lama + baru menjadi `finalSteps/finalSessions` (JSON revisi memakai gabungan ini, bukan hanya langkah baru).
7. Bump planning context version; hitung plan hash atas set final; insert PlanDraft `status:"applied"`, `planning_source:"deterministic"`, `strategy_json` terpisah; insert Approval `scope:"unified_strategy"`, `status:"consumed"`.
8. Supersede revisi aktif lama; insert PlanRevision baru `status:"active"`; tandai task scheduled; batalkan reminder lama satu akun dan turunkan ulang dari revisi baru.
9. Kembalikan undo snapshot (`created_revision_id`, `previous_revision_id`, `created_draft_id`, `created_task_id`, `anchor_commitment_id`). Undo strategi menghapus steps+proposal buatannya agar tidak muncul lagi di listing.

Efek `upsert_event`: create → insert Commitment (`source:"manual"`, kind sesuai kandidat) + snapshot `previous:null`; update → `version+1` dengan snapshot state sebelumnya (untuk Undo). Efek `manage_schedule` pada sesi meng-update revisi **in-place** (bukan revisi baru) lalu menurunkan ulang reminder.

---

## 7. Kontrak Data Kalender, Jadwal Tetap, Tugas, & Langkah Persiapan

### 7.1 Views (sumber layar utama)

| Method & Path | Query | Respons kunci |
|---|---|---|
| `GET /v1/today` | `timezone?` | `{date, now, timezone, context_version, active_revision?, next_session, sessions[], priorities[], progress{completed_tasks_count,total_active_tasks_count,scheduled_sessions_count,total_planned_minutes,average_task_progress}, commitments[], nearest_commitments[], active_focus, reminders[], quiet_hours?, unscheduled_tasks_count}` |
| `GET /v1/calendar` | `{start_at, end_at, timezone, view?:"week"}` | Rentang maks 48 jam (day) / 35 hari (week), selain itu `INVALID_TIME_WINDOW`. Memuat commitments, sesi revisi aktif, deadline task. |
| `GET /v1/tags` | — | `{items:[{tag,count}]}` |

**Contoh respons `GET /v1/calendar`** (skema `calendarResponseSchema`,
`packages/core/src/contracts.ts:1126-1136`; item sesi/deadline adalah schema di :1110-1124):

```json
{
  "view": "week",
  "start_at": "2026-12-14T00:00:00Z",
  "end_at": "2026-12-21T00:00:00Z",
  "timezone": "Asia/Jakarta",
  "active_revision_id": "rev_…",
  "commitments": [
    { "id": "com_…", "account_id": "usr_…", "title": "Kuliah SPK", "start_at": "2026-12-15T03:00:00Z",
      "end_at": "2026-12-15T05:00:00Z", "source": "manual", "status": "active", "block_kind": "fixed",
      "version": 1, "created_at": "2026-12-14T10:00:00Z", "updated_at": "2026-12-14T10:00:00Z" }
  ],
  "sessions": [
    { "id": "ses_…", "task_id": "tsk_…", "preparation_step_id": "stp_…", "title": "Riset materi",
      "start_at": "2026-12-15T12:00:00Z", "end_at": "2026-12-15T13:30:00Z", "duration_minutes": 90,
      "chunk_index": 1, "chunk_count": 1, "energy_requirement": "medium", "reason": "Kumpulkan data dulu",
      "revision_id": "rev_…", "task_title": "Persiapan presentasi", "tags": ["kuliah"] }
  ],
  "deadlines": [
    { "task_id": "tsk_…", "tags": ["kuliah"], "title": "Persiapan presentasi",
      "deadline": "2026-12-18T06:00:00Z", "status": "scheduled", "priority": "high", "progress": 0 }
  ],
  "unscheduled": []
}
```

Setiap item `commitments[]` berbentuk persis `commitmentSchema` (`contracts.ts:261-273`):
`{id, account_id, title, start_at, end_at, source:"manual|calendar|import", status, block_kind?, version, created_at, updated_at}`.
Setiap item `sessions[]` adalah `planSessionSchema` (`:735-747`) ditambah
`{revision_id, task_title, tags[]}`. Item `deadlines[]` persis
`{task_id, tags[], title, deadline, status, priority, progress}`. Item `unscheduled[]` adalah
objek Task penuh (`taskSchema`). `block_kind` pada commitment boleh absen untuk baris lama.

**Struktur item `GET /v1/today`** (skema `todayResponseSchema`, `contracts.ts:1092-1108`).
Field di luar daftar ini: `{date, now, timezone, context_version, active_revision|null
({id, revision_number, plan_hash, context_version, window, created_at}), progress
({completed_tasks_count, total_active_tasks_count, scheduled_sessions_count, total_planned_minutes,
average_task_progress}), commitments[], nearest_commitments[], quiet_hours|null ({start,end}),
unscheduled_tasks_count}`.

`next_session` dan setiap item `sessions[]` adalah `todaySessionItemSchema`
(`planSessionSchema` + `{revision_id, task_title, tags[], is_ongoing}`):

```json
{ "id": "ses_…", "task_id": "tsk_…", "preparation_step_id": "stp_…", "title": "Riset materi",
  "start_at": "2026-12-15T12:00:00Z", "end_at": "2026-12-15T13:30:00Z", "duration_minutes": 90,
  "chunk_index": 1, "chunk_count": 1, "energy_requirement": "medium", "reason": "Kumpulkan data dulu",
  "revision_id": "rev_…", "task_title": "Persiapan presentasi", "tags": ["kuliah"], "is_ongoing": false }
```

`priorities[]` item (`todayPriorityItemSchema`, `:1058-1067`) persis
`{task_id, tags[], title, status, priority, deadline|null, progress, next_session_at|null}`:

```json
{ "task_id": "tsk_…", "tags": ["kuliah"], "title": "Persiapan presentasi", "status": "scheduled",
  "priority": "high", "deadline": "2026-12-18T06:00:00Z", "progress": 0,
  "next_session_at": "2026-12-15T12:00:00Z" }
```

`active_focus` adalah `focusSessionSchema` + `{task_title, tags[]}`, atau `null` bila tidak ada
sesi fokus aktif. Setiap item `reminders[]` adalah `reminderSchema` + `{task_title, tags[]}`
(bentuk `reminderSchema` lengkap di Bab 7.6).
### 7.2 Jadwal Tetap (`Commitment`)

| Method & Path | Request | Catatan |
|---|---|---|
| `GET /v1/commitments` | query `status?, limit?, cursor?` | `{items, next_cursor, has_more}` |
| `POST /v1/commitments` | `{title, start_at, end_at, source?:"manual"\|"calendar"\|"import", block_kind?}` (`end > start` wajib) | `201` + ETag. Overlap vs komitmen aktif/sesi revisi aktif ditolak. **Quirk terverifikasi:** route create saat ini tidak meneruskan `block_kind` ke repository — mobile tidak boleh bergantung pada `block_kind` dari respons create jalur manual; jalur agent selalu meneruskannya. |
| `PATCH /v1/commitments/:id` | `{title?, start_at?, end_at?, block_kind?}` min. 1 field + `If-Match` | Cancelled immutable. Quirk yang sama untuk `block_kind`. |
| `POST /v1/commitments/:id/cancel` | body kosong + `If-Match` | `status:"cancelled"`, `version+1`; sudah cancelled → 409 |

Tidak ada `GET /v1/commitments/:id` dan tidak ada DELETE. Di Kalender, panel kelola memakai
`hideCreateForm` (lihat Bab 8) — mobile **tidak** menyediakan form tambah jadwal tetap di Kalender.
### 7.3 Tugas (`Task`) — tidak ada create langsung

| Method & Path | Request | Catatan |
|---|---|---|
| `GET /v1/tasks` | query `status?, tag?, deadline_from?, deadline_to?, sort?:"created"\|"schedule", limit?, cursor?` | Sort `schedule`: sesi berikutnya lebih dulu (revisi aktif, `end > now`), lalu deadline/priority/created. |
| `GET /v1/tasks/:id` | — | Task + ETag |
| `PATCH /v1/tasks/:id` | `{title?, tags?, deadline?, estimate_minutes?, priority?, notes?}` min. 1 + `If-Match` | **`progress`, `energy_requirement`, `commitment_id`, `status` TIDAK dapat diubah via endpoint ini.** Archived/completed immutable. |
| `POST /v1/tasks/:id/complete` | `{}` + `If-Match` | → `completed`; archived tidak bisa complete; reminder dibatalkan |
| `POST /v1/tasks/:id/archive` | `{}` + `If-Match` | → `archived`; reminder dibatalkan |

Task lahir **hanya** dari stage draft (§7.4) dan apply strategi agent (§6.6). Tidak ada
`POST /v1/tasks`, tidak ada DELETE.
### 7.4 Draft (`TaskDraft`) + stage

| Method & Path | Request | Catatan |
|---|---|---|
| `GET /v1/task-drafts` | query `status?, limit?, cursor?` | `{items, next_cursor, has_more}` |
| `POST /v1/task-drafts` | `{title, tags?, deadline?, estimate_minutes?(5..1440), progress?, priority?, energy_requirement?="medium", commitment_id?, notes?, source?:"manual"\|"calendar"\|"import"}` | `201` + ETag; readiness (`missing/assumed_fields`, status awal) dihitung server dari estimasi. `commitment_id` divalidasi ada. |
| `GET /v1/task-drafts/:id` | — | Draft + ETag |
| `PATCH /v1/task-drafts/:id` | field create (opsional) + `status?`, min. 1 + `If-Match` | `staged/discarded` immutable; `status:"staged"` via PATCH **ditolak** (harus lewat stage); transisi divalidasi |
| `POST /v1/task-drafts/:id/stage` | `{}` + `If-Match` | `201` **Task baru** `status:"draft"`, `origin_draft_id=draft.id`; draft menjadi `staged` + `staged_task_id`; stage ganda ditolak |

Tidak ada DELETE draft; buang draft = `PATCH {status:"discarded"}`.
### 7.5 Langkah Persiapan & Planning Plan (jalur manual)

| Method & Path | Request | Catatan |
|---|---|---|
| `POST /v1/preparation-proposals` | `{task_id, source?, steps?:[{title,description?,estimated_minutes,order?,energy_requirement?}]}` (1–20 steps) | `201` proposal+steps. Steps absen → template deterministik dari judul+estimasi task. Proposal & steps `proposed`, `needs_confirmation:1`. Task archived/completed ditolak. |
| `PATCH /v1/preparation-steps/:stepId` | `{title?,description?,estimated_minutes?,order?,energy_requirement?,status?:"proposed"\|"confirmed"\|"skipped",needs_confirmation?}` min. 1 + `If-Match` | Step `scheduled/completed` immutable. |
| `POST /v1/plans/drafts` | `{task_ids[1..50], preparation_steps?(≤100), window, planning_mode?:"auto"\|"ai"\|"deterministic", planning_note?, distribution?, session_overrides?(≤100), expected_context_version?, policy?}` | Draft plan + hash + expiry. Mode `auto` memakai AI bila tersedia lalu fallback deterministik dengan asumsi eksplisit; `ai` gagal bila provider/kandidat gagal. |
| `GET /v1/plans/drafts/:draftId` | — | Draft + ETag; draft lewat `expires_at` tampil sebagai `expired` |
| `POST /v1/plans/drafts/:draftId/decision` | `{decision:"approve"\|"reject"\|"request_changes", plan_hash, expected_context_version, approval_token?, note?, changes?}` | approve → approval + token sekali tampil; request_changes → hitung ulang in-place (draft sama, `version+1`, hash baru, approval lama expire). Syarat: hash cocok, context version cocok, belum expired, tanpa konflik blocking saat approve. |
| `POST /v1/plans/drafts/:draftId/apply` | `{draft_id, plan_hash, expected_context_version, approval_token}` (`draft_id` body harus sama dengan path) | Respons `{revision, reminders[], audit_event_id}` |
| `POST /v1/replans` | `{reason, task_ids?, preparation_steps?, window, distribution?, session_overrides?, expected_context_version?, policy?}` | `201` PlanDraft baru `awaiting_approval`, selalu `planning_source:"deterministic"` (skema replan tidak punya `planning_mode`) |
| `GET /v1/plan-revisions` | query `status?, limit?, cursor?` | `{items, next_cursor, has_more}` |
| `GET /v1/plan-revisions/:revisionId` | — | Revisi + ETag = `revision_number` |

Relasi yang harus dijaga klien: `PlanSession.preparation_step_id` menunjuk `PreparationStep.id`
pasangan bloknya (null hanya untuk sesi tanpa langkah); `PlanRevision.preparation_steps` adalah
snapshot gabungan langkah semua task dalam revisi itu — dari sinilah panel detail Tugas membaca
"Langkah Persiapan". Steps listing server hanya mengambil proposal **terbaru** per task
(`listPreparationStepsForTasks`), jadi proposal strategi agent yang lebih baru mengalahkan proposal
manual lama untuk task yang sama.
### 7.6 Fokus & Reminder (endpoint pendukung)

Semua endpoint di bawah ini `requireAuth`, **wajib `Idempotency-Key`** (header, server menolak tanpa kunci), dan mengembalikan `ETag: "<version>"`. Bentuk sesi fokus (`focusSessionSchema`, `packages/core/src/contracts.ts:972-985`) persis `{id, account_id, task_id, preparation_step_id|null, plan_session_id|null, status:"active|completed|cancelled", started_at, ended_at|null, notes, version, created_at, updated_at}`. Bentuk reminder (`reminderSchema`, `:914-931`) persis `{id, account_id, revision_id, task_id, preparation_step_id|null, session_id|null, kind, title, action_label, scheduled_at, next_attempt_at, status, retry_count, version, created_at, updated_at}`.

| Method & Path | Request (JSON body) | Response sukses | Guard & error |
|---|---|---|---|
| `POST /v1/focus-sessions` | `{task_id, preparation_step_id?: string\|null (=null), plan_session_id?: string\|null (=null), notes?: string ≤1000 (="")}` — skema `startFocusSessionSchema` (`contracts.ts:1002-1007`) | `201` + `ETag "\"1\""` body `focusSessionSchema` (`status:"active"`, `ended_at:null`, `version:1`) | Task tak ada → 404; task `completed\|archived` → 409; sudah ada sesi aktif lain → 409 `details.active_focus_session_id` (satu sesi aktif per akun); step harus milik task & belum `completed\|skipped` (404/409); `plan_session_id` harus ada di revisi aktif task itu (404) |
| `POST /v1/focus-sessions/:focusSessionId/finish` | `{result:"completed\|partial\|stuck\|skipped", actual_minutes?: int 0–1440, notes?: ≤1000 (=""), barriers?: ≤500 (="")}` + `If-Match: "<version>"` — `finishFocusSessionSchema` (`:1009-1014`) | `200` + ETag baru body `{focus_session, outcome}` (`finishFocusSessionResponseSchema`, `:1016-1019`); sesi → `completed`, `ended_at=now`, `version+1`; outcome `{id, account_id, task_id, focus_session_id, result, actual_minutes, notes, barriers, occurred_at, version, created_at, updated_at}` tercipta dalam transaksi yang sama | `actual_minutes` absen → dihitung dari `started_at` (dijepit 0–1440). Tak ada → 404; versi tak cocok → 412; sesi tidak `active` → 409 |
| `POST /v1/focus-sessions/:focusSessionId/cancel` | `{}` + `If-Match` | `200` + ETag baru body `focusSessionSchema` (`status:"cancelled"`, `ended_at=now`, `version+1`). **Tidak** membuat outcome | Tak ada → 404; versi tak cocok → 412; tidak `active` → 409 |
| `POST /v1/reminders/:reminderId/snooze` | `{minutes?: int 1–1440, until?: ISO-8601 UTC}` — **salah satu wajib** (`snoozeReminderSchema`, `:958-965`) + `If-Match` | `200` + ETag baru body `reminderSchema` (`status:"snoozed"`, `next_attempt_at` = target yang sudah digeser keluar quiet hours via `shiftOutOfQuietHours`, `version+1`) | `minutes` absen & `until` absen → 422; `until ≤ now` → `400 INVALID_TIME_WINDOW`; transisi status tak sah (mis. snooze pada `dismissed`) → 409; tak ada → 404 |
| `POST /v1/reminders/:reminderId/dismiss` | `{}` + `If-Match` | `200` + ETag baru body `reminderSchema` (`status:"dismissed"`, `version+1`) | Transisi tak sah → 409; tak ada → 404 |

Contoh alur lengkap:

```json
// POST /v1/focus-sessions → 201
{ "id": "foc_…", "account_id": "usr_…", "task_id": "tsk_…", "preparation_step_id": "stp_…",
  "plan_session_id": "ses_…", "status": "active", "started_at": "2026-12-15T05:00:00Z",
  "ended_at": null, "notes": "", "version": 1,
  "created_at": "2026-12-15T05:00:00Z", "updated_at": "2026-12-15T05:00:00Z" }

// POST /v1/focus-sessions/foc_…/finish  { "result": "partial", "actual_minutes": 40 }
// → 200 { "focus_session": { … "status": "completed", "ended_at": "…", "version": 2 },
//         "outcome": { "id": "out_…", "task_id": "tsk_…", "focus_session_id": "foc_…",
//                      "result": "partial", "actual_minutes": 40, "notes": "", "barriers": "",
//                      "occurred_at": "…", "version": 1, … } }

// POST /v1/reminders/rem_…/snooze  { "minutes": 10 }  → 200 reminder status "snoozed",
// next_attempt_at = now+10m yang sudah digeser bila jatuh di quiet hours
```

Reminder hanya diturunkan dari revisi aktif yang disetujui (apply plan/strategi membatalkan
reminder lama satu akun lalu menurunkan ulang); snooze **tidak** mengubah jadwal sesi mana pun —
ia hanya mengubah `next_attempt_at` reminder itu sendiri. Kegagalan kirim tidak menyelesaikan task.

---

## 8. Panduan Parity UX per Layar (Web → Mobile)

Aturan membaca bab ini: label yang dikutip persis dari JSX web adalah kontrak copy mobile.
"Dilarang" berarti elemen itu memang tidak ada pada jalur web tersebut — jangan menambahkannya
di mobile atas nama kelengkapan.

### 8.1 Onboarding Wizard (4 step)

Stepper berlabel persis: `1. Akun`, `2. Rutinitas & Fokus`, `3. Asisten AI`, `4. HP & Selesai`.
Tidak ada tombol Lewati di Step 2; tidak ada input jam-mulai/selesai fokus di Step 2 (hanya durasi).

**Cabang First-Run Mobile** (gerbang masuk aplikasi, sebelum wizard): panggil
`GET /v1/auth/status` terhadap server yang dituju user. Bila `account_exists: true`, mobile
**tidak** menampilkan wizard — tampilkan layar sambung: **Scan QR** (urai
`malamin://pair?server=…&token=…`, Bab 3.2) atau **Fallback PIN** (form nama tampilan + PIN +
nama perangkat → `POST /v1/devices/pair`); bila sesi tersimpan & valid, langsung `GET
/v1/bootstrap` menuju layar utama. Bila `account_exists: false` (server kosong, belum ada akun),
mobile menampilkan **Wizard 4 Step** pada bab ini (register pada Step 1 membuat akun pertama;
register kedua dari perangkat lain akan ditolak server `409 account_exists`). Alasan pemisahan
ini tegas: wizard adalah alur *menciptakan* akun, sedangkan QR/PIN adalah alur *masuk* ke akun
yang sudah ada — mobile tidak boleh mencampur keduanya.

| Step | Judul | Aturan & elemen wajib | Dilarang |
|---|---|---|---|
| 1 Akun | `Buat Akun Lokal` | Field: `Nama tampilan` (≤80), `Zona Waktu (IANA)`, `PIN lokal (6–12 digit)`, `Konfirmasi PIN lokal`; input PIN menyaring non-digit. Tombol `Buat Akun & Lanjut` → `POST /v1/auth/register`. Varian akun-existing: judul `Akun Lokal Kamu` + tombol `Lanjut`. | Form email/password; cloud login |
| 2 Rutinitas & Fokus (**WAJIB**) | `Rutinitas & Fokus` | Subteks: *"Jam Tenang notifikasi mengikuti Jam Tidur dan dapat dipisahkan nanti di Pengaturan."* Field `Mulai tidur`, `Bangun`, editor mingguan (validasi Bab 4 real-time, tombol simpan `disabled` saat ada issue, pesan issue pertama + `(+N masalah lain)`). Bagian bawah berjudul **`Profil Fokus (Opsional)`** — hanya durasi sesi (5–240) & istirahat (1–120) yang boleh dikosongkan. Footer hanya `Kembali` + `Simpan Rutinitas & Lanjut`. Quiet hours disamakan jam tidur pada simpan awal. | Tombol `Lewati`; judul `(Opsional)` pada judul step; input `Mulai fokus/Selesai fokus` di step ini |
| 3 Asisten AI / BYOK (Opsional) | `Asisten AI / BYOK (Opsional)` | Urutan 3 tahap (Bab 5.3): provider select → `Base URL` (hanya custom) → `Kunci API` → tombol **`Simpan Kunci & Muat Model`** → `ModelSelect` + tombol **`Muat ulang model`** + field `Custom Model ID` → tombol **`Simpan & Uji Koneksi`** (aktif hanya setelah kunci tersimpan + model dipilih). `Atur Nanti` selalu tersedia; `Lanjut` hanya muncul setelah `aiSaved`. Provider default wizard: `opencode-go`, tanpa pre-select model statis. Ganti provider me-reset model/custom/diagnostik. | Pre-select model katalog statis; menembak test-connection sebelum model dipilih |
| 4 HP & Selesai | `Sambungkan HP & Selesai` | Komponen QR pairing (Bab 3.2) + ringkasan 4 baris (akun, zona waktu, rutinitas, AI). Footer: `Kembali`, `Lewati` (ghost, khusus step ini), `Mulai Gunakan MalamIn` → `POST /v1/onboarding/complete`. | Wajib-pairing sebelum lanjut |

Routing: wizard pasca-auth tampil persis bila `account.onboarding_completed === false`.
`POST /v1/onboarding/restart` (dari Pengaturan → `Ulangi Pengaturan Awal`) hanya membuka ulang
wizard — teks web menegaskan data tidak dihapus. Di mobile, wizard hanya relevan pada first-run perangkat baru.

### 8.2 Hari Ini

Urutan section kolom utama: (1) `CaptureComposer` — label `Ada rencana atau kegiatan apa?`,
placeholder `Contoh: Ujian Jumat 13.00–15.00, atau fokus nugas 45 menit malam ini`, chips contoh
(`Ujian Jumat 13.00–15.00`, `Kondangan Sabtu 19.00`, `Fokus nugas 45 menit malam ini`; klik hanya
mengisi teks, tidak submit), indikator mode AI 4 varian, baris bawah berisi **ModelSwitcher** +
hint Enter + `Hentikan` saat submitting + tombol submit `Jadwalkan`; (2) `AskUserCard` bila ada
pertanyaan (judul kecil `AI butuh satu klarifikasi`, chip opsi + input `Atau ketik sendiri...`,
tombol `Lanjutkan` disabled sampai semua terjawab); (3) `ProposalPreviewCard` bila ada proposal
pending (aksi `Terapkan ke Kalender`, `Minta AI Ubah` membuka input revisi + `Kirim`, `Batal`,
`Lanjut diskusi di Chat →`; per blok ada checkbox aktif dan edit jam `Ubah jam`/`Selesai`);
(4) `AutoAppliedReceiptCard` per receipt (pill `Tercatat`, badge `Tetap`/`Fleksibel`, tombol
`Batalkan` = Undo, `Ubah` = eskalasi ke Chat **bukan** form edit); (5) `CaptureConfirmationCard`
bila ada konfirmasi draft capture (jalur draft→rencana); (6) hero `Sesi Berikutnya` (pill
`Rencana Aktif · Rev #n` / `Belum Ada Rencana Aktif`, panel alasan penjadwalan, details teknis
planHash/contextVersion, tombol `Lihat di Kalender`, `Buka Daftar Tugas`, `Rencanaku terganggu`);
(7) `FocusSessionPanel`; (8) `Alur waktu hari ini`. Rail kanan: `ReminderCenter`, `Progres Hari Ini`,
`PlanRevisionHistory`, `Prioritas Utama` (aksi `Mulai fokus`, `Minta asisten menyusun rencana`),
`Komitmen Terdekat` (`Kelola`).

States: loading awal skeleton; error dengan retry `Muat Ulang`; empty alur/prioritas dengan teks
pengarah; quiet hours ditampilkan sebagai baris info bila ada (`{start} · Jam Tenang dimulai hingga {end} ({tz})`).
Submit composer disabled selama sesi agent aktif; Esc mengaburkan textarea, Enter submit,
Shift+Enter baris baru.

### 8.3 Kalender

- Toggle `Minggu`/`Hari`; default `week` ≥1024px, `day` di bawahnya. Grid mingguan: 06:00–23:00,
  80px/jam (mobile: padanan sentuh yang proporsional, rentang jam sama).
- **Arsiran rutinitas** per sel jam dengan `data-slot-state`: `sleep` (bg gelap lembut),
  `inactive` (sand lembut — hari Off / di luar `weekly_windows`), `active` (tanpa arsiran).
  Logika identik `getCalendarSlotState` Bab 4: overlap tidur → sleep; tanpa availability → active;
  tanpa windows sama sekali → active; hari tanpa window → inactive.
- **Garis waktu sekarang** hanya di kolom hari ini pada view mingguan (`data-testid="current-time-line"`),
  diperbarui tiap 60 detik + saat tab kembali terlihat; hanya bila kini dalam 06:00–23:00.
  **Tidak ada di view harian/agenda.**
- View harian adalah **agenda list** (strip 7 hari + kartu per jam), tombol tambahnya satu-satunya:
  **`Jadwalkan dengan AI`** (header dan empty-state) → membuka Asisten dengan prefill
  `` `Jadwalkan kegiatan pada ${tanggal} — ceritakan kegiatan dan waktu yang diinginkan.` ``.
- Klik slot jam di grid mingguan membuka composer manual pada slot itu (`onCreateAtSlot`) — pintu
  manual slot dipertahankan; tidak ada tombol tambah lain di view harian.
- Panel lipat **`Kelola Jadwal Tetap`** (tertutup default, subteks `Acara satu kali yang tidak boleh
  digeser planner`): daftar + filter `Aktif | Dibatalkan | Semua`, aksi `Ubah` (form inline) dan
  `Batalkan` (konfirmasi `Ya, Batalkan`). Empty-state jujur: *"Belum ada jadwal tetap. Cukup
  ceritakan jadwal rapat, ujian, atau janji ke Asisten agar dikunci otomatis."*
- Modal detail blok: komitmen → `Kelola Jadwal Tetap` + `Minta Asisten Ubah`; sesi →
  `Planning Plan & Pratinjau` + `Minta Asisten Reschedule`; deadline → `Planning Plan & Pratinjau`.
- Section bawah `Belum terjadwal` dengan tombol `Planning Plan` per item.

**Dilarang di Kalender mobile:** form input manual `Tambah Jadwal Tetap` (judul/tanggal
`dd/mm/yyyy`/`Simpan Jadwal Tetap`) dalam bentuk apa pun; tombol tambah ganda bernama berbeda.

### 8.4 Tugas

- **Kotak Masuk Draft**: TIDAK dirender sama sekali bila tidak ada draft aktif. Bila ada, tampil
  sebagai `<details>` lipat (tertutup default) `Kotak Masuk Draft (N)` berisi kartu kompak
  (judul, pill status, `Target: …`) + aksi `Jadikan Kegiatan` dan `Buang Draft` (dialog
  `Buang draft kegiatan ini?` / `Ya, Buang Draft`). Filter status draft di dalam panel;
  opsi pertama `Draft Aktif` menyembunyikan `staged`/`discarded`.
- Filter bar: `Tag` (`Semua Tag`, `#{tag} ({count})`), `Status` (`Semua Status` + label status),
  `Target / Deadline` lokal klien (`Semua Target`, `Memiliki Deadline`, `Tanpa Deadline`,
  `7 Hari Ke Depan`). Catatan perilaku web: filter status `all` menyembunyikan task `completed`
  di klien.
- CTA primer satu-satunya: **`Rencanakan dengan AI`** (filter bar dan empty-state
  `Belum ada kegiatan`) → membuka Asisten. Jalur manual hanya lewat sidebar `+ Tambah Manual`.
- Daftar: judul `Daftar Kegiatan ({n})`, baris terpilih otomatis item pertama terfilter, tombol
  centang `Tandai selesai` (dialog `Selesaikan kegiatan ini?`), pagination `Muat Lebih Banyak`.
- Panel detail (fokus pantau): metadata (Prioritas, Estimasi, Progres % + bar), catatan bila ada,
  tombol `Planning Plan & Pratinjau` (primer), **`Atur ulang dengan AI`** (prefill
  `` `Atur ulang rencana untuk: ${judul}` ``), `Selesaikan`, `Arsipkan` (keduanya berkonfirmasi).
  Daftar **Langkah Persiapan** bernomor `{order}. {title} · {n} menit` dari
  `activeRevision.preparation_steps`; bila kosong tetapi ada sesi → teks
  *"Langkah persiapan belum tercatat untuk kegiatan ini. Blok terjadwal dari strategi tetap tampil di bawah."*;
  bila keduanya kosong → *"Belum ada langkah persiapan atau blok terjadwal. Ceritakan kebutuhanmu
  ke Asisten, atau buka Planning Plan untuk menyusunnya."* Lalu daftar **Sesi Terjadwal di Rencana Aktif (n)**.

**Dilarang di Tugas mobile:** form `Ubah Kegiatan` inline di panel detail; form edit inline draft
yang panjang; tombol `+ Tambah Kegiatan` manual di halaman ini; ajakan paksa membuka Planning Plan
manual untuk task yang strateginya sudah dibuat agent.

### 8.5 Asisten

- Composer bawah: **ModelSwitcher** ringkas (kiri) + tombol `Kirim` + `Hentikan` saat streaming.
  Enter kirim, Shift+Enter baris baru. Starter prompts ditampilkan saat percakapan kosong dan
  **langsung mengirim** saat diklik (bukan mengisi kotak):
  `Atur jam tidur 23:00–06:30 dan jam tenang 22:00–07:00`, `Tambah komitmen kuliah SPK besok jam 10:00–12:00`,
  `Jadwalku penuh hari ini, bantu jadwalkan ulang tugas yang ada`, `Main game hari Minggu jam 10:00–13:00`,
  `Ringkas tugas & jadwal saya minggu ini`.
- Kartu in-chat memakai permukaan yang sama dengan Hari Ini: `AskUserCard`, `ProposalPreviewCard`,
  `AutoAppliedReceiptCard` (Undo `Batalkan`). Jawaban `ask_user` di chat dikirim sebagai pesan
  lanjutan ke endpoint messages yang sama (web menggabungkannya menjadi teks pesan).
- "Revise preview" di chat **bukan** endpoint revise: alur web adalah reject usulan lama lalu kirim
  pesan baru `` `Ubah usulan "${judul}": ${instruksi}` ``. Endpoint `POST
  /v1/assistant/proposals/:id/revise` hanya untuk layar detail proposal `reschedule_plan`.
- Stream selalu aktif dari klien web (callback streaming dipasang) — mobile meniru: kirim pesan
  dengan `?stream=true` dan menggambar `thinking` secara transient (tidak disimpan lokal permanen
  sebagai transkrip; jangan pernah mengirim `thinking` kembali ke server).

### 8.6 Pengaturan

Tab terpisah persis: **`Rutinitas & Jam Sibuk`** | **`AI`** | **`Akun & Data`** (default tab
routine). Tidak ada tab gabungan "Rutinitas & AI".

- **Rutinitas & Jam Sibuk** (`RoutineCommitmentsScreen`): section `Rutinitas & Ketersediaan Mingguan`
  (field `Zona waktu (IANA)`, `Jam mulai tidur`, `Jam bangun`; panel editor mingguan; tombol
  `Simpan Rutinitas`, disabled saat ada issue dengan daftar masalah berjudul
  `Perbaiki jam aktif berikut sebelum menyimpan:`) dan section `Profil Fokus & Ritme Kerja` dengan
  label **`Jam Paling Produktif (Opsional)`** (di layar inilah label itu hidup — bukan di wizard)
  berisi `Mulai fokus`/`Selesai fokus` (dapat diedit di sini) + durasi sesi/istirahat, tombol
  `Simpan Profil Fokus`. Jam Tenang terpisah lewat checkbox inline
  `Bedakan Jam Tenang notifikasi dari Jam Tidur` — bila dicentang baru muncul field mulai/selesai;
  bila tidak, quiet hours mengikuti jam tidur. Bila rutinitas belum diisi, tampilkan teks jujur:
  *"Rutinitas belum diisi. MalamIn tidak menganggap kamu bebas komitmen — saat resolusi waktu atau
  perencanaan, sistem akan meminta jendela waktu satu kali secara eksplisit."*
- **AI**: alur 3 tahap Bab 5.3 dengan heading persis `1. Simpan Kunci & Muat Model`,
  `2. Pilih Model`, `3. Simpan & Uji Koneksi`; daftar provider searchable (`Cari provider`);
  field `Model ID Kustom` hidup **hanya di sini** (dan wizard); blok mode `Auto (Recommended)` /
  `Manual (Advanced)` + override Temperature/Max tokens/Thinking level lewat tombol
  `Simpan Parameter AI` terpisah; `Hapus Kunci` berkonfirmasi (`Hapus kunci API ini?` →
  `Ya, Hapus Kunci`) hanya bila provider terkonfigurasi.
- **Akun & Data**: section `Akun Lokal & Pengaturan Awal` (pill `Tersambung`, timezone aktif,
  details Account ID, tombol `Ulangi Pengaturan Awal`, `Keluar Sesi`); section
  `Keamanan & Ubah PIN` (field `PIN Lama`, `PIN Baru`, `Konfirmasi PIN Baru`, tombol `Ubah PIN` —
  validasi klien web hanya cek non-kosong + konfirmasi cocok; panjang 6–12 digit ditegakkan server);
  section QR pairing `Hubungkan Perangkat HP (QR Pairing)` (tombol `Buat Kode QR Pairing`,
  countdown `mm:ss`, kode teks yang disalin adalah **token saja**, tombol `Buat Kode Baru` /
  `Buat Ulang Kode QR`); **Zona Bahaya** `Zona Bahaya — Reset Akun & Hapus Semua Data` (border danger):
  form tunggal berisi `PIN Akun` + ketikan persis `HAPUS SEMUA DATA` → tombol
  `Reset Akun & Hapus Semua Data`. **Tidak ada ConfirmDialog** — "konfirmasi ganda" adalah
  PIN + ketikan teks dalam satu form. Sukses reset → kembali ke Pengaturan Awal (wizard first-run).

**Dilarang di Pengaturan mobile:** daftar perangkat terhubung/revoke dari layar ini (web tidak
memilikinya di Pengaturan — endpoint devices tetap tersedia di API Bab 3 untuk layar perangkat
khusus bila dibuat); dialog konfirmasi terpisah sebelum form reset; menampilkan ulang API key
tersimpan (write-only).

### 8.7 Konvensi UI lintas layar

- Waktu selalu 24 jam `"HH:mm"`. TimePicker web: jam 00–23, menit klik persis kelipatan 5
  (`00,05,…,55`), tetapi ketikan manual bebas tidak di-snap (`10:07` valid). Mobile meniru:
  kelipatan 5 untuk roda/daftar pilihan, teks bebas tervalidasi regex yang sama.
- Editor mingguan: maks 3 slot/hari, slot bawaan `08:00–21:00`, preset `Samakan hari kerja`
  (Senin–Jumat) dan `Setiap hari`.
- Loading = skeleton; error = banner actionable dengan retry (label retry kontekstual);
  `PROVIDER_NOT_CONFIGURED` selalu mengarahkan ke Pengaturan → AI, bukan pesan generik.
- Token visual web (padanan mobile: tema terang hangat, kartu `surface`, aksen gelap `primary`
  untuk model aktif/CTA, `sage` sukses, `warning` peringatan, `danger` destruktif, `coral`
  deadline; teks waktu `tabular-nums`). Status tidak boleh hanya warna — selalu disertai label teks.
- Aksesibilitas minimum: label terasosiasi semua field, target sentuh memadai, fokus terlihat
  satu garis bersih (tanpa double border), `Escape`/tap-luar menutup popover.

---

## 9. Checklist & Urutan Eksekusi yang Disarankan untuk Agent Mobile

Kerjakan berurutan; setiap fase selesai hanya bila terverifikasi terhadap server nyata
(bukan mock yang meng-echo asumsi sendiri):

1. **Data/API Layer + Auth & Account** — base URL + secure token storage; `GET /v1/auth/status`
   → routing first-run/login; register/login/logout; `GET /v1/bootstrap`; pairing QR
   (urai `malamin://pair`, fallback `POST /v1/devices/pair`); tangani `SESSION_EXPIRED`;
   header `Idempotency-Key` + `If-Match` pada semua mutasi sejak awal.
2. **Routine & Validation** — model availability persis Bab 4; validasi anti-overlap klien
   identik core termasuk `findNextAvailableWeeklySlot`; ETag create/update; Android/iOS
   timezone IANA dari perangkat.
3. **BYOK & Model Switcher** — 10 provider Bab 5.1, alur 3 tahap, live models + filter,
   tanpa default selection, ModelSwitcher ringkas + effort; verifikasi `412
   PROVIDER_NOT_CONFIGURED` ter-render sebagai kartu pengarah Pengaturan.
4. **Agentic Flow** — capture sessions lifecycle, SSE fetch-stream 9 event, AskUserCard,
   ProposalPreviewCard, receipt + Undo (termasuk penolakan stale), chat persisten + escalate.
5. **Calendar & Tasks Parity** — views today/calendar; arsiran `data-slot-state` + garis waktu
   sekarang; `Jadwalkan dengan AI` + panel Kelola tanpa form buat; Tugas kondisional
   (Kotak Masuk lipat, CTA `Rencanakan dengan AI`, panel detail ringkas + `Atur ulang dengan AI`).
6. **Wizard & Pengaturan Parity** — 4 step persis Bab 8.1/8.6 termasuk Step 2 wajib,
   `Profil Fokus (Opsional)` vs `Jam Paling Produktif (Opsional)` pada tempatnya masing-masing,
   Ubah PIN, Zona Bahaya satu form, Ulangi Pengaturan Awal.
7. **Pembersihan Legacy + Test** — pastikan tidak ada satu pun pemanggilan endpoint terlarang
   Bab 2.2 (grep bersih), tidak ada form manual Jadwal Tetap di Kalender, Custom Model ID hanya di
   Pengaturan/Wizard, tidak ada token/key di log atau storage non-secure; uji E2E minimal:
   register → wizard → BYOK 3 tahap → quick prompt streaming → preview approve → muncul di
   Kalender+Tugas dengan steps tertaut → Undo → pairing perangkat kedua.