# MalamIn — Core Domain, API & Workflow Contracts

- **Status:** baseline kontrak implementasi; M1–M4.5 Phase A/B/C + Smart Auto terimplementasi dan terverifikasi lokal sebelum M5
- **Tanggal:** 26 November 2026
- **Acuan:** [PRODUCT.md](../PRODUCT.md), [TECHNICAL_REQUIREMENTS.md](TECHNICAL_REQUIREMENTS.md), [APP_FLOW.md](APP_FLOW.md)
- **Cakupan:** domain state, REST inti, deterministic planner, approval, reminder, mobile online-first, dan agent intent
- **Di luar cakupan:** keputusan yang masih terbuka di [AGENTS.md](../AGENTS.md) §28 serta operasional deploy di [OPERATIONS.md](OPERATIONS.md)

Dokumen ini menetapkan **intended contract** agar Web, Flutter, backend, test, dan mock memiliki sumber yang sama. Saat implementasi tersedia, OpenAPI yang dihasilkan dari kode harus sesuai dokumen ini; perubahan perilaku memperbarui dokumen ini terlebih dahulu. Dokumen ini bukan bukti bahwa endpoint sudah berjalan.

## 1. Konvensi bersama

- Base path: `/v1`; payload dan response berbentuk JSON.
- Timestamp memakai ISO 8601 UTC dengan sufiks `Z`. Planning window juga membawa IANA `timezone`; tidak ada waktu lokal tanpa timezone.
- Field mesin memakai `snake_case`; UI copy tetap Bahasa Indonesia. Field error `requestId` adalah pengecualian yang disengaja agar konsisten dengan header `X-Request-Id`.
- Setiap response membawa `X-Request-Id`. Client boleh mengirim ID yang valid; server menolak ID berbahaya dan menghasilkan ID baru.
- ID bersifat opaque dan stabil. Client tidak menyusun ID server.
- List utama memakai cursor pagination: `limit` default `50`, maksimum `100`, dan `cursor` opaque. Response berisi `items`, `next_cursor`, dan `has_more`.
- Resource mutable membawa `version` dan `ETag`. `PATCH` dan action endpoint yang mengubah resource memerlukan `If-Match`; mismatch menghasilkan `412 SYNC_CONFLICT`, bukan overwrite diam-diam.
- Semua POST yang mengubah state, menjalankan agent, atau menghasilkan efek samping memerlukan `Idempotency-Key`. Replay key yang sama dengan payload canonical yang sama mengembalikan hasil awal; key yang sama dengan payload berbeda menghasilkan `409 IDEMPOTENCY_CONFLICT`. Endpoint yang menerbitkan token plaintext (`/auth/register`, `/auth/sessions`, `/devices/pair`, serta `approve` pada `/plans/drafts/{id}/decision`) dikecualikan dari penyimpanan response replay; client harus menangani `409 account_exists`, membuat session baru, atau menerima token approval baru secara eksplisit.
- Idempotency dicakup per account, method, dan path; endpoint pra-autentikasi dicakup per method/path dan payload hash. Retensi minimum 24 jam. Replay diperiksa sebelum validasi version agar retry setelah response hilang tetap aman.
- Error memakai envelope yang sudah ditetapkan di `TECHNICAL_REQUIREMENTS.md`; `details` tidak boleh berisi secret atau dokumen sensitif.
- API tidak pernah mengembalikan provider key, password, PIN, token pairing, cookie, atau authorization header.

## 2. Canonical domain states

Nilai berikut adalah nama kanonis untuk persistence, OpenAPI, audit, dan client. Label Bahasa Indonesia hanya untuk UI.

| Entity | States | Aturan utama |
|---|---|---|
| `Task` | `draft`, `scheduled`, `active`, `completed`, `archived` | `draft` berarti task aktif yang belum dijadwalkan; `scheduled` memiliki sesi dari approved revision; `active` memiliki focus session berjalan; mendukung `tags: string[]` (lowercase, maks. 8/task, terdeduplikasi) |
| `TaskDraft` | `draft`, `incomplete`, `ready`, `staged`, `discarded` | `staged` berarti sudah menjadi Task; satu draft hanya dapat di-stage sekali; mendukung `tags: string[]` (lowercase, maks. 8/task, terdeduplikasi) |
| `PreparationStep` | `proposed`, `confirmed`, `scheduled`, `completed`, `skipped` | Proposal AI/template selalu `proposed`; approval terpadu mengaktifkan `scheduled` |
| `PlanDraft` | `draft`, `awaiting_approval`, `rejected`, `expired`, `applied` | Edit setelah preview membuat versi/hash baru dan kembali ke `draft` |
| `Approval` | `pending`, `approved`, `rejected`, `expired`, `consumed` | Approval approved baru dapat dikonsumsi oleh apply yang valid |
| `PlanRevision` | `active`, `superseded` | Hanya satu revision aktif per account/planning scope |
| `FocusSession` | `planned`, `active`, `paused`, `completed`, `missed` | Sesi planned berasal dari approved revision |
| `Outcome` | `completed`, `partial`, `stuck`, `skipped` | Outcome tidak otomatis mengubah preference durable |
| `Reminder` | `scheduled`, `snoozed`, `delivered`, `dismissed`, `cancelled`, `failed` | Reminder tidak mengubah Task atau PlanRevision |
| `IntegrationConnection` | `not_connected`, `authorization_required`, `connecting`, `importing`, `ready`, `error`, `disconnected` | Import selalu menghasilkan draft, bukan data aktif |
| `AssistantProposal` | `pending`, `approved`, `rejected`, `expired`, `reverted` | Proposal perubahan dari `Asisten`; aksi aman dapat `auto_applied` dengan Undo, aksi berisiko menunggu *Setujui Perubahan*. `schedule_diff` dipakai untuk `reschedule_plan`/`schedule_direct_block`; `AssistantSession` & `AssistantMessage` menyimpan sesi/pesan konsultasi lokal |

`Commitment` memakai `active` / `cancelled`. `Tag` adalah daftar string bebas huruf kecil (`tags: string[]`, maks. 8 per task, terdeduplikasi) pada `Task` dan `TaskDraft`. Tabel `areas` / `area_id` hanya dipertahankan sebagai penyimpanan legacy internal DB untuk migrasi nama Area non-default menjadi `tags` dan tidak diekspos pada API publik. Status legacy hanya boleh dipetakan saat migrasi dan tidak boleh muncul sebagai nilai API baru.

### 2.1 Legal transitions

```text
TaskDraft:
  draft -> incomplete | ready | staged | discarded
  incomplete -> ready | staged | discarded
  ready -> staged | discarded

Task:
  draft -> scheduled | active | completed | archived
  scheduled -> active | completed | archived
  active -> scheduled | draft | completed | archived
  completed -> archived

PreparationStep:
  proposed -> confirmed | scheduled | skipped
  confirmed -> scheduled | completed | skipped
  scheduled -> completed | skipped

PlanDraft:
  draft -> awaiting_approval | expired
  awaiting_approval -> applied | rejected | expired
  awaiting_approval -> draft  (edit; hash/version baru, approval lama invalid)

Approval:
  pending -> approved | rejected | expired
  approved -> consumed | expired

PlanRevision:
  active -> superseded

FocusSession:
  planned -> active | missed
  active -> paused | completed | missed
  paused -> active | completed | missed

Reminder:
  scheduled -> delivered | snoozed | cancelled | failed
  snoozed -> scheduled | delivered | dismissed | cancelled | failed
  delivered -> dismissed | snoozed | cancelled
  failed -> scheduled | cancelled
```

Commitment:
  active -> cancelled

IntegrationConnection:
  not_connected -> authorization_required | connecting | disconnected
  authorization_required -> connecting | error | disconnected
  connecting -> importing | ready | error | disconnected
  importing -> ready | error | disconnected
  ready -> error | disconnected
  error -> authorization_required | connecting | disconnected

Outcome adalah record immutable; koreksi membuat outcome baru dan mempertahankan histori.

Catatan:

- `PlanDraft.applied` hanya terjadi setelah commit atomik berhasil.
- Reject atau expiry tidak mengubah active plan.
- Restore revision membuat `PlanDraft` baru; revision lama tidak dibuka kembali.
- Task completed tidak otomatis berarti semua PreparationStep selesai; outcome dan progres step dicatat terpisah.
- Saat FocusSession berakhir sebagai `missed`, Task tidak boleh tetap `active`: kembali ke `scheduled` bila masih ada sesi approved, atau `draft` bila tidak ada sesi aktif tersisa.
- Arsip adalah soft-delete. Hard-delete/retention belum ditetapkan dan bukan bagian MVP.

## 3. Core REST inventory

Endpoint action dipakai hanya ketika operasi tidak dinyatakan dengan aman sebagai update resource, misalnya `stage`, `apply`, `pause`, `snooze`. Semua endpoint di bawah memerlukan session Bearer kecuali pada alur auth/pairing yang memang belum terautentikasi.

### 3.1 Account, session, pairing, bootstrap

| Method | Path | Tujuan | Success |
|---|---|---|---|
| `GET` | `/auth/status` | Memeriksa apakah akun lokal sudah dibuat | `200` |
| `POST` | `/auth/register` | Membuat akun lokal tunggal dan session awal | `201` |
| `POST` | `/auth/sessions` | Membuat session akun lokal | `201` |
| `DELETE` | `/auth/sessions/current` | Logout/revoke session saat ini | `204` |
| `GET` | `/devices` | List metadata session perangkat yang aman | `200` |
| `POST` | `/devices/pair` | Pairing URL + PIN lokal menjadi session perangkat | `201` |
| `DELETE` | `/devices/{deviceSessionId}` | Revoke device session | `204` |
| `GET` | `/bootstrap` | Account, profile, preferences, active tag counts, connection/sync metadata | `200` |
| `POST` | `/onboarding/complete` | Menandai first-run selesai atau dilewati | `200` |
| `POST` | `/onboarding/restart` | Membuka ulang first-run tanpa menghapus data aktif | `200` |

Web M1 memakai PIN lokal 6–12 digit, hash Argon2id melalui `Bun.password`, dan opaque Bearer token yang hanya disimpan sebagai hash. Pairing Mobile memakai QR one-time challenge sebagai jalur utama dan URL + PIN sebagai fallback; spesifikasi ada di [`mobile/PAIRING_AND_SESSION.md`](mobile/PAIRING_AND_SESSION.md) dan endpoint QR belum diimplementasikan. API tidak pernah mengembalikan token pada response list device selain metadata aman.

**Transport sesi Web (M4).** `POST /auth/register` dan `POST /auth/sessions` mengembalikan token di body **dan** menyetel cookie `malamin_session` (`HttpOnly`, `SameSite=Strict`, `Path=/`, `Max-Age` = sisa umur sesi). Cookie tanpa `Secure` untuk LAN HTTP; public HTTPS wajib `MALAMIN_SECURE_COOKIES=true` (default jika `MALAMIN_PUBLIC_ORIGIN` HTTPS). `requireAuth` menerima `Authorization: Bearer` **atau** cookie tersebut, sehingga Mobile/CLI/tests tetap memakai Bearer sementara browser bertahan setelah reload tanpa menyimpan token di `localStorage`/`sessionStorage`. Host/Origin menerima loopback/IP interface host secara default, atau domain/ origin exact dari `MALAMIN_PUBLIC_ORIGIN`/`MALAMIN_ALLOWED_HOSTS`/`MALAMIN_ALLOWED_ORIGINS`; wildcard ditolak. Mutasi yang terautentikasi lewat cookie dengan `Sec-Fetch-Site: cross-site` ditolak `401 AUTH_REQUIRED`. `DELETE /auth/sessions/current` mencabut sesi dan mengosongkan cookie (`Max-Age=0`).

### 3.2 Tag, draft, dan time

| Method | Path | Tujuan | Success |
|---|---|---|---|
| `GET` | `/tags` | List tag aktif beserta jumlah pemakaiannya (`{ tag, count }`) | `200` |
| `POST` | `/captures` | Natural-language capture; M4, memakai `existing_tags` sebagai konteks | `201` / `200` |
| `POST` | `/agent/capture-sessions` | Sesi capture AI-first; pertanyaan/konfirmasi dikembalikan sebagai popup | `200` |
| `POST` | `/agent/capture-sessions/{sessionId}/answers` | Kirim jawaban popup kembali ke agen AI yang sama | `200` |
| `POST` | `/agent/capture-sessions/{sessionId}/confirm` | Setujui proposal; agen memanggil tool penyimpanan | `200` |
| `POST` | `/captures/{draftId}/undo` | Batalkan komitmen yang dibuat capture dengan proteksi context version | `200` |
| `GET` | `/task-drafts` | List draft dengan cursor dan filter status (`tags: string[]` pada tiap item) | `200` |
| `POST` | `/task-drafts` | Buat draft manual terstruktur dengan `tags?: string[]` | `201` |
| `GET` | `/task-drafts/{draftId}` | Ambil draft (termasuk `tags: string[]`) | `200` |
| `PATCH` | `/task-drafts/{draftId}` | Edit field draft (termasuk `tags`) | `200` |
| `POST` | `/task-drafts/{draftId}/stage` | Jadikan Task aktif (mempertahankan `tags: string[]`); draft sederhana boleh berhenti di sini | `201` |
| `GET` | `/tasks` | List Task (filter `tag`, status, deadline) | `200` |
| `GET` | `/tasks/{taskId}` | Detail Task (termasuk `tags: string[]`) | `200` |
| `GET` | `/availability` | Ambil rutinitas/availability mingguan dan quiet hours | `200` |
| `PUT` | `/availability` | Create-first dengan `If-None-Match: *`; update wajib `If-Match` | `200` |
| `GET` | `/commitments` | List commitment aktif/cancelled | `200` |
| `POST` | `/commitments` | Buat commitment tetap | `201` |
| `PATCH` | `/commitments/{commitmentId}` | Ubah commitment | `200` |
| `POST` | `/commitments/{commitmentId}/cancel` | Batalkan commitment | `200` |
| `POST` | `/time-resolutions` | Resolusi deterministik waktu relatif | `201` |

Endpoint `/areas*` dan field publik `area_id` dihapus mulai M4.5 Phase A; `Task` dan `TaskDraft` memakai `tags: string[]` (dinormalisasi lowercase, maksimal 8 tag per item, terdeduplikasi). Tenggat/estimasi yang tidak disebut **bukan** pertanyaan blocking: draft tetap dibuat dan kekurangannya muncul di `missing_fields`. Klarifikasi hanya untuk waktu yang tidak bisa diselesaikan (mis. "malam ini" tanpa availability) atau pertanyaan blocking dari agent.

`POST /captures` aktif mulai M4. Request menerima `{ text, timezone, now?, source?: "web" | "mobile" | "import", clarification_id?, answers? }` dengan header `Idempotency-Key` wajib. Konteks planning yang dikirim ke agent memuat `existing_tags` (daftar tag aktif user) untuk membantu konsistensi penandaan tanpa `area_id` dan tanpa konsep energi. Pipeline berjalan berurutan: (1) intent router deterministik sebelum LLM/tool, (2) ekstraksi deterministik lokal + `time-resolutions` sebagai baseline/fallback, (3) jalur Pi agent + narrow tool allowlist hanya bila provider/model dipilih dan credential tersedia, (4) server-authoritative merge yang membentuk `TaskDraft` editable (dan `proposal` langkah persiapan editable bila tugas membutuhkannya; `0..N` langkah adaptif) atau mengembalikan sesi klarifikasi bila ada informasi blocking yang belum lengkap.

> **Penghapusan fitur energi:** Konsep beban energi/kognitif dihapus dari UX dan agen (tidak muncul di UI, prompt/tool agen, maupun `updateTaskSchema`). Field `energy_requirement` / `current_energy` tetap opsional pada beberapa input schema (`createTaskDraftSchema`, `createPreparationStepInputSchema`, `capturePreparationStepSchema`, `planDraftInputStepSchema`, `createPlanDraftSchema`, `createReplanRequestSchema`) dengan default `"medium"` untuk kompatibilitas kontrak, dan kolom DB legacy (`task_drafts.energy_requirement`, `tasks.energy_requirement`, `preparation_steps.energy_requirement`, `plan_drafts.current_energy`) tetap ada bernilai default `"medium"` tanpa migrasi.

Response `POST /captures` (`200`) membawa:
- `disposition`: `"draft_created"`, `"needs_clarification"`, atau `"out_of_scope"`;
- `intent`: salah satu intent kanonis §9;
- `provider_status`: `"not_used"`, `"not_configured"`, `"used"`, `"partial"`, atau `"unavailable"`;
- `provider_error`: `{ code, message }` atau `null` — `rate_limited` | `auth` | `model_access_disabled` | `model_unavailable` | `timeout` | `provider_error`. Wajib ditampilkan sebagai penjelasan yang aman; `partial` berarti AI sudah menghasilkan draft valid tetapi langkah akhir tidak selesai;
- `clarification_id`: ID sesi klarifikasi (`clr_...`) saat `needs_clarification` (terikat pada akun dan teks capture, TTL dari config server, dikembalikan lewat `expires_at`);
- `questions`: array maksimal 3 pertanyaan blocking `{ id: "q_...", code, question, field, options?: string[] }` (`MISSING_DEADLINE`, `MISSING_ESTIMATE`, `AMBIGUOUS_TIME_WINDOW`, `CLARIFY_DETAILS`); `options` (opsional) berisi pilihan cepat klik-pilih yang dirender di atas input teks kustom sebagai fallback; kode `MISSING_AREA` sudah dihapus;
- `expires_at`: timestamp UTC kedaluwarsa sesi klarifikasi (atau `null`);
- `explanation` & `nearest_action`: terisi untuk `out_of_scope` (respons bounded, `draft: null`, `proposal: null`, `tools_used: []`, nol model call, nol tool call);
- `draft`: `TaskDraft` editable (atau `null` saat `out_of_scope` / `needs_clarification`);
- `proposal`: proposal langkah persiapan editable hanya ketika agent secara eksplisit mengajukan langkah (`CapturePreparationProposal | null`, `source: "ai_proposal"`, `status: "proposed"`, `steps` 1..20 dengan `needs_confirmation: true`) atau `null` bila tidak ada usulan (`0..N` langkah adaptif). Capture dan klarifikasi tidak lagi menyuntikkan template otomatis; template deterministik hanya tersedia lewat `POST /v1/preparation-proposals` atau aksi eksplisit `Gunakan template standar` di Planning Plan;
- `applied_commitment`: `Commitment | null`; terisi bila input memiliki rentang eksplisit dan blok Kalender berhasil dibuat otomatis tanpa konflik. TaskDraft result memakai `commitment_id` tersebut dan `deadline = start_at`. Bentrok dengan komitmen aktif menghasilkan `409 CONSTRAINT_VIOLATION` tanpa mutasi;
- `expected_context_version`: versi context setelah komitmen otomatis dibuat, dipakai untuk `POST /captures/{draftId}/undo`;
- `assumptions`, `requires_confirmation`, `clarification_questions` (maksimal 3), dan `tools_used`.

`POST /captures/{draftId}/undo` membatalkan komitmen yang dibuat oleh capture dan tercatat dengan provenance draft. Request `{ expected_context_version }`. Server menolak stale undo dengan `409 CONTEXT_VERSION_CONFLICT`, menolak commitment manual/terkait yang bukan milik capture, dan task persiapan yang sudah di-stage tetap tersedia.

#### Alur capture AI-first

Ketika provider AI aktif, Web memakai sesi `POST /agent/capture-sessions` alih-alih merge deterministik:

1. Server menjalankan agen capture dengan teks asli dan timezone. Agen boleh memanggil `resolve_time_window`, `get_planning_context`, `stage_task`, dan `propose_preparation_plan`.
2. Jika agen meminta klarifikasi, response berstatus `waiting_for_user` dan UI menampilkan popup pertanyaan. Jawaban dikirim ke `POST /agent/capture-sessions/{id}/answers` dan diteruskan kembali ke agen; server tidak menggabungkan jawaban secara deterministik.
3. Jika rancangan siap, response berstatus `waiting_for_confirmation` dan UI menampilkan popup berisi judul, rentang, langkah persiapan, dan catatan.
4. Saat user menekan setuju, `POST /agent/capture-sessions/{id}/confirm` menjalankan agen commit. Agen memanggil tool `commit_capture_plan`; tool tersebut memakai validasi/transaksi server untuk menyimpan commitment dan TaskDraft. AI tidak menulis database langsung dan tidak memberi approval sendiri.
5. Jika provider belum dikonfigurasi, Web memakai mode lokal/manual (`POST /captures` deterministik) dengan label jujur. Kegagalan provider setelah mode AI dipilih tidak jatuh diam-diam ke parser lokal.

Sesi disimpan di `agent_capture_sessions` (`waiting_for_user`, `waiting_for_confirmation`, `completed`, `failed`, `cancelled`) dengan teks asli, timezone, jawaban, proposal, dan hasil. Judul AI melewati `sanitizeCaptureTitle` sebagai pengaman terakhir.

#### Alur round-trip klarifikasi `POST /captures`

1. Giliran pertama yang ambigu mengembalikan `200` dengan `disposition: "needs_clarification"`, `clarification_id`, `expires_at`, `questions` (maksimal 3 pertanyaan blocking), `draft: null`, dan `tools_used`.
2. Client mengirim ulang ke `POST /captures` dengan `{ text: "<teks awal>", timezone, clarification_id: "clr_...", answers: { "q_...": "besok jam 10" } }` dan `Idempotency-Key` baru.
3. Server memverifikasi bahwa `clarification_id` milik akun yang sedang login (`404 NOT_FOUND` bila tidak ada/milik akun lain), belum kedaluwarsa (`410 PLAN_EXPIRED`), belum selesai (`409 CONSTRAINT_VIOLATION`), dan cocok dengan `text` awal (`422 VALIDATION_FAILED`).
4. Server menggabungkan **hanya** jawaban untuk `field` yang ditanyakan (tidak pernah mengarang atau menimpa field yang tidak ditanyakan). Jawaban `time_window` hanya memperbarui waktu/asumsi dan tidak menambah notes; jawaban `notes` yang hanya konfirmasi aksi diabaikan. Hasil lanjutan: `draft_created`, atau `needs_clarification` lagi (maksimum 3 giliran total).

`POST /captures?stream=true` mempertahankan kontrak response akhir yang sama, tetapi mengirim event SSE `activity` (`{ stage, label }`), `step` (`{ tool, label, status: "start" | "end" }`), `text` (`{ delta, reset? }`), `thinking` (`{ delta }`, dibatasi 24.000 karakter saat `model.reasoning` aktif), lalu `final` berisi response capture atau `error` berisi pesan aman dan request ID. Stream `thinking` hanya bersifat transient UI state (in-memory) dan tidak pernah disimpan ke DB atau raw audit log (audit hanya mencatat `thinking_chars`); argumen tool sensitif tidak pernah dikirim ke browser. Client yang tidak meminta stream tetap menerima JSON biasa.

Batas agent capture adalah 90 detik. Jika draft AI valid sudah terbentuk sebelum timeout/error, server mempertahankannya dengan `provider_status: "partial"`; parser lokal hanya menjadi fallback bila draft AI valid belum ada. Exhaustion batas internal langkah/tool/biaya untuk input capture biasa memakai parser deterministik `partial`, bukan `429 RATE_LIMITED`; pembatasan rate limit request tetap dapat mengembalikan `429`. Adapter tool agent menormalkan datetime ber-offset ke UTC sebelum validasi kontrak; alasan blokir argumen menyebut field tanpa nilai.

### 3.5 AI settings dan BYOK (M4)

| Method | Path | Tujuan | Success |
|---|---|---|---|
| `GET` | `/ai/status` | Daftar provider terkonfigurasi (`{ provider, type, configured: true }`) dan pilihan `{ provider, model }` aktif tanpa secret | `200` |
| `GET` | `/ai/providers` | Daftar provider ID stabil dan terurut dari katalog `@earendil-works/pi-ai` | `200` |
| `GET` | `/ai/models` | Daftar model chat `{ id, name, contextWindow }` untuk query `?provider=<id>` | `200` |
| `PUT` | `/ai/credentials/{provider}` | Menyimpan BYOK `{ api_key }` terenkripsi (AES-256-GCM + DPAPI/`MALAMIN_MASTER_KEY`); mengembalikan status saja | `200` |
| `DELETE` | `/ai/credentials/{provider}` | Menghapus ciphertext dan wrapped key untuk provider terkait | `200` |
| `PUT` | `/ai/selection` | Menyimpan pilihan `{ provider, model }` aktif setelah validasi katalog (tanpa key) | `200` |
| `POST` | `/ai/test-connection` | Menguji credential + model dengan permintaan provider minimal; mengembalikan status aman dan `checked_at` tanpa output/secret | `200` |

Semua endpoint `/v1/ai/*` memerlukan session Bearer, diaudit dengan redaksi secret, dan mutasi memakai `Idempotency-Key` serta rate limiting. `GET /ai/status` hanya membuktikan credential tersimpan, bukan koneksi live. `POST /ai/test-connection` mengembalikan response aman yang boleh di-cache untuk replay; status yang mungkin: `connected`, `rate_limited`, `auth`, `model_access_disabled`, `model_unavailable`, `timeout`, atau `provider_error`.

Semua request ke provider AI wajib mengirim identitas client MalamIn (`User-Agent` dan atribusi provider) serta `sessionId`. `sessionId` dibuat sekali per agent run dan dipakai pada seluruh turn; Test Connection memakai ID baru per uji. Provider yang tidak memakai session ID boleh mengabaikannya. OpenCode Go memakai `sessionId` untuk header `x-opencode-session`, sehingga token yang valid tidak ditolak dengan `MissingSessionID`.

`POST /time-resolutions` hanya menerima expression atau start/end eksplisit, `timezone`, dan `now` opsional. Server memuat availability dan commitment dari SQLite; client tidak dapat mengganti constraint. Response: `resolution_id`, `status` (`resolved`, `needs_clarification`, `invalid`), `start_at`, `end_at`, `timezone`, `source_window`, `assumptions`, `requires_confirmation`. Status `invalid` memakai error terstruktur, bukan timestamp karangan. Idiom tanggal bahasa Indonesia `"besok <hari>"` maupun `"<hari> besok"` (mis. `"besok Jumat"` atau `"Jumat besok"`) diselesaikan secara deterministik ke hari target terdekat yang dimaksud dan **tidak** diperlakukan sebagai konflik atau ekspresi ambigu antara `"besok"` dan nama hari tersebut.

### 3.3 Planning, approval, dan replan

| Method | Path | Tujuan | Success |
|---|---|---|---|
| `POST` | `/preparation-proposals` | Buat proposal langkah editable dari AI/template/manual | `201` |
| `PATCH` | `/preparation-steps/{stepId}` | Edit judul, estimasi, urutan, atau keputusan langkah proposal | `200` |
| `POST` | `/plans/drafts` | Susun PlanDraft AI-led atau deterministik dari task/step/window/context | `201` |
| `GET` | `/plans/drafts/{draftId}` | Ambil preview, hash, context version, dan expiry | `200` |
| `POST` | `/plans/drafts/{draftId}/decision` | `approve`, `request_changes`, atau `reject` | `200` |
| `POST` | `/plans/drafts/{draftId}/apply` | Revalidate lalu commit revision + audit + reminder | `201` |
| `POST` | `/replans` | Buat PlanDraft baru setelah disruption/outcome/context change | `201` |
| `GET` | `/plan-revisions` | List histori revision | `200` |
| `GET` | `/plan-revisions/{revisionId}` | Detail approved revision | `200` |

`POST /plans/drafts` minimum menerima (`planning_mode` default `"auto"`: `"auto"` memakai AI bila provider tersedia lalu fallback deterministik, `"ai"` mewajibkan AI, `"deterministic"` memakai planner manual; `planning_note` opsional maksimal 500 karakter sebagai instruksi revisi AI; `preparation_steps` dapat `0..100` langkah; `distribution` default `"auto"` pada planner; `session_overrides` opsional hingga `100` item dengan `sessionOverrideSchema`: `{ task_id, preparation_step_id, start_at }`; `current_energy` & `energy_requirement` opsional dengan default `"medium"` karena fitur energi dihapus dari UX/agen):

```json
{
  "task_ids": ["tsk_..."],
  "preparation_steps": [
    {
      "id": "step_...",
      "task_id": "tsk_...",
      "title": "Kumpulkan referensi",
      "estimated_minutes": 45,
      "order": 1
    }
  ],
  "window": {
    "start_at": "2026-11-25T18:00:00Z",
    "end_at": "2026-11-25T21:30:00Z",
    "timezone": "Asia/Jakarta"
  },
  "distribution": "auto",
  "planning_mode": "auto",
  "session_overrides": [
    {
      "task_id": "tsk_...",
      "preparation_step_id": "step_...",
      "start_at": "2026-11-25T19:00:00Z"
    }
  ],
  "expected_context_version": 12
}
```

Response PlanDraft minimum:

```json
{
  "id": "pln_...",
  "status": "awaiting_approval",
  "planning_source": "ai",
  "distribution": "auto",
  "session_overrides": [],
  "version": 1,
  "plan_hash": "sha256:...",
  "expected_context_version": 12,
  "expires_at": "2026-11-25T11:15:00Z",
  "sessions": [],
  "reasons": [],
  "assumptions": [],
  "conflicts": [],
  "alternatives": [],
  "diff": {"before": [], "after": []}
}
```

Nilai `expires_at` wajib dikembalikan server; default durasi expiry masih terbuka dan tidak boleh dihardcode di client.

`POST .../decision` menerima `decision`, `plan_hash`, `expected_context_version`, `approval_token` bila diterbitkan, serta `changes?` (untuk `request_changes`: `window?`, `distribution?`, `session_overrides?`, `preparation_steps?`, `policy?`, `current_energy?`). `approve` menerbitkan/mengonfirmasi satu Approval untuk preparation steps **dan** jadwal (ditolak `409 CONSTRAINT_VIOLATION` bila masih ada konflik ber-`severity: "blocking"`; `PINNED_CONFLICT` ber-`severity: "warning"` tidak memblokir). `request_changes` atau edit mengubah PlanDraft menjadi versi baru; approval lama menjadi tidak berlaku. `POST /replans` juga mendukung `distribution?`, `session_overrides?`, dan `current_energy?` (default `"medium"`).

Pada `request_changes`, field dalam `changes` yang tidak dikirim diwarisi dari PlanDraft sebelumnya. `distribution` dan `session_overrides` disimpan sebagai opsi authoring draft. Jika `session_overrides` dikirim, daftar tersebut menggantikan pin sebelumnya; `session_overrides: []` secara eksplisit menghapus semua pin.

`POST .../apply` menerima `draft_id`, `plan_hash`, `expected_context_version`, dan `approval_token`. Server memeriksa ulang hash, context version, expiry, constraints, dan authorization sebelum transaksi. Apply sukses menaikkan `context_version` atomik sehingga draft atau Undo lama menjadi stale. Response `201` membawa `PlanRevision` aktif, reminder yang diturunkan, dan audit reference.

### 3.4 Hari Ini, Kalender, Tugas, focus, outcome, reminder

| Method | Path | Tujuan | Success |
|---|---|---|---|
| `GET` | `/today` | Prioritas, sesi berikutnya, progres, commitment terdekat, `active_focus`, dan `reminders` aktif 7 hari (item membawa `tags: string[]`); hanya sesi ongoing/upcoming, sesi berakhir tidak dihitung pada progres | `200` |
| `GET` | `/focus-sessions` | Daftar sesi fokus, filter `task_id`/`status` | `200` |
| `POST` | `/focus-sessions` | Mulai satu sesi fokus aktif per akun | `201` |
| `POST` | `/focus-sessions/{id}/finish` | Selesaikan sesi + catat Outcome | `200` |
| `POST` | `/focus-sessions/{id}/cancel` | Batalkan sesi tanpa Outcome | `200` |
| `GET` | `/outcomes` | Riwayat Outcome, filter `task_id` | `200` |
| `GET` | `/tasks` | Filter `tag`/status/deadline + cursor pagination dan `sort=created|schedule`; `schedule` mengurutkan sesi terdekat, tenggat, prioritas, lalu waktu dibuat | `200` |
| `GET` | `/calendar` | Commitment, approved session, deadline, dan unscheduled tasks dalam rentang waktu (item task membawa `tags: string[]`) | `200` |
| `GET` | `/tasks/{taskId}` | Detail Task (`tags: string[]`) dan preparation progress | `200` |
| `PATCH` | `/tasks/{taskId}` | Ubah field Task (termasuk `tags`); transisi status dilakukan lewat command terkait | `200` |
| `POST` | `/tasks/{taskId}/archive` | Arsipkan Task | `200` |
| `POST` | `/tasks/{taskId}/complete` | Selesaikan Task; outcome tetap dicatat terpisah | `200` |
| `POST` | `/focus-sessions` | Mulai sesi dari planned session atau task yang eligible | `201` |
| `POST` | `/focus-sessions/{sessionId}/pause` | Jeda sesi | `200` |
| `POST` | `/focus-sessions/{sessionId}/resume` | Lanjutkan sesi | `200` |
| `POST` | `/focus-sessions/{sessionId}/complete` | Selesaikan sesi dan minta outcome | `200` |
| `POST` | `/outcomes` | Catat `completed` / `partial` / `stuck` / `skipped` | `201` |
| `GET` | `/reminders` | List reminder aktif dan histori yang dibutuhkan UI | `200` |
| `POST` | `/reminders/{reminderId}/snooze` | Menunda reminder tanpa mengubah jadwal | `200` |
| `POST` | `/reminders/{reminderId}/dismiss` | Menutup reminder tanpa menyelesaikan Task | `200` |

`GET /calendar` menerima `start_at`, `end_at`, `timezone`, dan `view` (`day` / `week`). Desktop memakai full week; viewport mobile (`< lg` / `< 1024px`) dan Mobile Flutter secara default memakai agenda harian dan strip tujuh hari. Task tanpa waktu muncul sebagai unscheduled, bukan commitment palsu. Deadline marker untuk task yang terhubung ke komitmen dengan `deadline == commitment.start_at` tidak dikembalikan terpisah agar acara berrentang tidak tampil ganda.

**Status Phase A, Phase B & Phase C:**
- **M4.5 Phase A (selesai & terverifikasi lokal):** UX simplification (first-run ringkas, default Kalender mobile) + migrasi Area → Tag (tabel DB `areas`/`area_id` tetap legacy internal untuk konversi nama Area non-default menjadi `tags`).
- **M4.5 Phase B (terimplementasi lokal):** Navigasi 5 bagian dengan panel `'Asisten'` (sesi konsultasi persisten di SQLite lokal, deletable/exportable), usulan perubahan pengaturan melalui **diff approval cards** yang dieksekusi deterministik + teraudit setelah *Setujui Perubahan*, serta `options?: string[]` pada klarifikasi capture dan resolusi idiom `"besok <hari>"` / `"<hari> besok"`.
- **M4.5 Phase C + Smart Auto (penyempurnaan UX agentik & penjadwalan adaptif, selesai & terverifikasi lokal):** Penghapusan energi dari UX dan agen (kolom DB legacy bernilai default `"medium"` tanpa migrasi), `distribution` default `"auto"`, edit langsung per jadwal (`session_overrides` / `pinned_sessions` + `PINNED_CONFLICT` + perluasan window otomatis), `0..N` langkah persiapan adaptif, SSE stream `thinking`/`text`/`step` (dengan `thinking` hanya transient UI state), `retry_of_message_id`, `schedule_diff` pada `AssistantProposal`, `POST /v1/assistant/proposals/{proposalId}/revise`, shortcut `Enter` kirim / `Shift+Enter` baris baru, serta chat viewport-locked.

### 3.6 Asisten konsultasi & diff approval (M4.5 Phase B & Phase C)

| Method | Path | Tujuan | Success |
|---|---|---|---|
| `GET` | `/assistant/sessions` | List sesi konsultasi Asisten persisten lokal | `200` |
| `POST` | `/assistant/sessions` | Buat sesi konsultasi Asisten baru | `201` |
| `GET` | `/assistant/sessions/{sessionId}` | Ambil detail sesi beserta riwayat pesan dan diff proposal | `200` |
| `DELETE` | `/assistant/sessions/{sessionId}` | Hapus sesi konsultasi lokal setelah konfirmasi user | `204` |
| `GET` | `/assistant/sessions/{sessionId}/export` | Export sesi konsultasi sebagai JSON human-readable bebas secret | `200` |
| `POST` | `/assistant/sessions/{sessionId}/messages` | Kirim pesan konsultasi (`retry_of_message_id?`, `execution_mode: "smart_auto" | "confirm_all"`, SSE `?stream=true` opsional); menghasilkan pesan dan proposal, serta auto-apply batch aman | `200` |
| `POST` | `/assistant/proposals/{proposalId}/approve` | Validasi `proposal_hash` + `expected_context_version` dan terapkan proposal berisiko secara deterministik + audit atomik | `200` |
| `POST` | `/assistant/proposals/{proposalId}/undo` | Batalkan proposal `approved` bila context version masih sama; stale Undo ditolak | `200` |
| `POST` | `/assistant/proposals/{proposalId}/reject` | Tolak diff proposal tanpa memutasi domain | `200` |
| `POST` | `/assistant/proposals/{proposalId}/revise` | Revisi manual waktu mulai jadwal pada proposal `reschedule_plan` berstatus `pending` memakai `session_overrides` (`pinned_sessions`) | `200` |

Kontrak diff approval, revisi, retry, & keamanan Asisten (`/v1/assistant/*`):
- **Diff proposal fields & `schedule_diff`:** Setiap `AssistantProposal` membawa `id`, `session_id`, `message_id`, `action_type` (`update_availability`, `create_commitment`, `update_commitment`, `cancel_commitment`, `create_task_draft`, `update_task`, `archive_task`, `reschedule_plan`, `schedule_direct_block`), `title`, `summary`, `diff` (ringkasan `before` / `after`), `schedule_diff` (`AssistantScheduleDiff | null`, default `null`: `{ timezone, changes: [{ key, task_id, preparation_step_id, title, change: "moved" | "added" | "removed" | "unchanged", before: { start_at, end_at } | null, after: { start_at, end_at } | null }] }`), `auto_applied`, `can_undo`, `proposal_hash`, `expected_context_version`, `status` (`pending`, `approved`, `rejected`, `expired`, `reverted`), `applied_resource_id`, `decided_at`, dan `created_at`.
- **Reschedule parsial:** `propose_plan_reschedule` menerima `session_ids` opsional. Bila diisi, hanya sesi tersebut yang dipindahkan; sesi lain pada task yang sama dipertahankan persis, termasuk durasi dan `chunk_index`/`chunk_count`. `session_ids` disimpan di payload proposal dan dipakai ulang saat approve/revise. Tanpa `session_ids`, perilaku lama (menjadwalkan ulang pekerjaan task target) tetap berlaku.
- **Revisi jadwal ulang (`POST /v1/assistant/proposals/{proposalId}/revise`):** Request `ReviseAssistantProposalRequest` menerima `{ proposal_hash, session_overrides }` (`session_overrides` minimal 1 dan maksimal 100 item `sessionOverrideSchema`, header `Idempotency-Key` wajib). Hanya berlaku untuk proposal berstatus `pending` dengan `action_type: "reschedule_plan"` dan `proposal_hash` cocok (`409 CONSTRAINT_VIOLATION` bila tidak); server memvalidasi `session_overrides`, menghitung ulang rencana lewat `computeRescheduleProposal` dengan `pinnedSessions`, menandai proposal lama sebagai `expired`, dan mengembalikan `ReviseAssistantProposalResponse` (`{ proposal: AssistantProposal }`) berisi kartu `pending` baru.
- **Retry pesan (`retry_of_message_id`):** `SendAssistantMessageRequest` (`POST /v1/assistant/sessions/{sessionId}/messages`) menerima `{ content, timezone, now?, retry_of_message_id?, execution_mode? }` dengan `execution_mode` default `"smart_auto"`. Bila `retry_of_message_id` diisi, server memverifikasi target ada (`404 NOT_FOUND`), merupakan pesan `role: "assistant"` terakhir di sesi dan didahului pesan `role: "user"` (`409 CONSTRAINT_VIOLATION`), serta tidak memiliki proposal berstatus `approved` (`409 CONSTRAINT_VIOLATION`). Jika valid, server menghapus pasangan pesan user+assistant terakhir lalu menjalankan ulang pesan user sebelumnya (audit `assistant.message.retry`).
- **Smart Auto + Undo:** Server menentukan aksi aman secara deterministik. `smart_auto` mengizinkan blok baru bebas konflik dan jam tidur, komitmen baru bebas konflik, draf baru, edit non-jadwal, dan reschedule tanpa geser/hapus untuk auto-apply atomik + audit. Semua conflict, termasuk warning `PINNED_CONFLICT`, memaksa kartu approval; overlap commitment/sesi dan jam tidur divalidasi kembali saat apply. `confirm_all` memaksa semua proposal `pending`. Beberapa task wajib memakai satu `propose_plan_reschedule`/`schedule_diff`; bila batch mengandung aksi berisiko, seluruh batch menunggu approval. Undo memeriksa context, active revision, dan versi resource yang terpengaruh.
- **Zero risky mutations before *Setujui*:** Tool agent tidak dapat memberi approval sendiri. Proposal berisiko tidak mengubah domain sebelum `POST /v1/assistant/proposals/{proposalId}/approve` dan revalidasi `proposal_hash`/`expected_context_version`; proposal aman hanya diapply oleh server setelah validasi deterministik.
- **Out-of-scope zero tool calls:** Intent router berjalan sebelum model/tool; intent di luar scope menghasilkan respons bounded dengan `tools_used: []` dan nol tool call.
- **Secret-free export:** `GET /v1/assistant/sessions/{sessionId}/export` mengembalikan JSON human-readable yang bersih dari API key, token sesi, cookie, header auth, payload sensitif, maupun stream `thinking`.
- **SSE opsional (`?stream=true`):** Mengirim event bertipe `assistantStreamEventSchema` — `thinking` (`{ delta }`), `text` (`{ delta, reset?: boolean }`), dan `step` (`{ tool, label, status: "start" | "end" }`) — di samping `activity` (`{ stage, label }`), `final`, dan `error`. **Aturan persistensi:** `thinking` hanya merupakan **transient UI state (in-memory)** selama sesi berjalan dan **tidak pernah** disimpan ke database (`assistant_messages` / `assistant_proposals`) atau raw audit log (audit hanya mencatat panjang karakter `thinking_chars`); argumen tool sensitif tetap tidak pernah dikirim ke browser.

`POST /outcomes` menerima `outcome`, `task_id`, opsional `focus_session_id` / `preparation_step_id`, `actual_minutes`, dan `note`. Outcome parsial/stuck membuka tindakan replan, bukan apply otomatis.

`PATCH /preparation-steps/{stepId}` hanya berlaku untuk proposal sebelum approval. Perubahan step setelah plan approved harus membuat replan draft dan approval baru, bukan mengubah active revision diam-diam. Perubahan planning-relevant pada Task, step, availability, atau commitment menaikkan `context_version`; preview lama menjadi stale dan apply lama ditolak sampai user menyetujui draft baru.

## 4. HTTP dan error mapping

| HTTP | Code | Kapan dipakai |
|---|---|---|
| `400` | `INVALID_REQUEST` | JSON, header, cursor, atau bentuk request tidak valid |
| `401` | `AUTH_REQUIRED` | Session tidak ada atau tidak valid |
| `401` | `SESSION_EXPIRED` | Session kedaluwarsa; client harus re-authenticate |
| `403` | `OUT_OF_SCOPE_INTENT` | Operasi yang secara policy dilarang; intent chat out-of-scope memakai respons bounded `200` |
| `404` | `NOT_FOUND` | Resource tidak ada atau tidak boleh dibuka |
| `409` | `CONTEXT_VERSION_CONFLICT` | Planning context berubah sebelum apply |
| `409` | `APPROVAL_REQUIRED` | Approval hilang, rejected, atau tidak cocok |
| `409` | `CONSTRAINT_VIOLATION` | Constraint inti belum terpenuhi |
| `412` | `SYNC_CONFLICT` | Semua kegagalan `If-Match`/version resource; client harus refresh |
| `409` | `IDEMPOTENCY_CONFLICT` | Key dipakai ulang dengan payload berbeda |
| `410` | `PLAN_EXPIRED` | PlanDraft/Approval expired; buat draft baru |
| `422` | `INVALID_TIME_WINDOW` | Bentuk waktu valid tetapi tidak dapat diterima domain |
| `422` | `VALIDATION_FAILED` | Schema field lengkap tetapi melanggar aturan domain |
| `429` | `RATE_LIMITED` | Batas request/agent tercapai; `retryable` mengikuti kondisi |
| `500` | `INTERNAL_ERROR` | Kegagalan tak terduga tanpa detail sensitif |
| `503` | `PROVIDER_UNAVAILABLE` | AI provider tidak tersedia; manual/template tetap tersedia |
| `503` | `INTEGRATION_AUTH_REQUIRED` | Sumber perlu otorisasi ulang |
| `500` | `STORAGE_FAILURE` | Persistensi gagal; tidak ada sukses yang ditampilkan |

Contoh error:

```json
{
  "code": "CONTEXT_VERSION_CONFLICT",
  "message": "Konteks rencana berubah. Muat ulang pratinjau sebelum menyetujui.",
  "retryable": false,
  "details": {"expected_context_version": 12, "actual_context_version": 13},
  "requestId": "req_..."
}
```

## 5. Planner authoring dan validasi contract

`planning_mode` menentukan authorship: `"auto"` memakai AI bila provider tersedia dan fallback deterministik dengan asumsi eksplisit; `"ai"` gagal tanpa silently fallback; `"deterministic"` memakai planner lama. `planning_source` (`"ai"`/`"deterministic"`) dipersist pada draft/revision. Saat task terpilih berprioritas tinggi dan revisi aktif memuat task dengan tenggat lebih longgar, server dapat menarik task tersebut ke draft yang sama (bukan mempertahankannya sebagai sesi beku), menjadwalkan ulang keduanya, dan mencatat asumsi serta `rescheduled_active_tasks` di audit.

AI author mengirim maksimal tiga kandidat melalui `submit_plan`. Server menetapkan ID sesi, lalu `validatePlanSessions` memeriksa struktur, window, lead time, durasi, availability, commitment/preserved session, deadline, pinned start, overlap, break, kelengkapan work item, total durasi, chunk, dan `same_day`. Validator hanya menolak; tidak mengubah kandidat. Kandidat invalid diberi feedback untuk replan; setelah batas habis mode `auto` fallback, mode `ai` error, dan tidak ada draft invalid yang disimpan.

Alur deterministik fallback/manual:

1. Validasi input (`0..N` langkah persiapan, `distribution` default `"auto"`, `pinned_sessions` opsional dari `session_overrides`), timezone, window, durasi, min/max sesi, break, availability, commitment, dan context version.
2. Perluas `effectiveWindow` secara otomatis bila ada `pinned_sessions` yang berada di luar rentang `window` awal (tambahkan asumsi `"Rentang diperluas mengikuti jadwal yang kamu pilih"`).
3. Tempatkan `pinned_sessions` lebih dulu pada `start_at` eksplisitnya; bila bertabrakan dengan commitment atau sesi pinned lain, tambahkan konflik `PINNED_CONFLICT` dengan `severity: "warning"` (non-blocking).
4. Bangun kandidat slot dari availability dikurangi commitment, `pinned_sessions` (termasuk jeda `break_minutes`), dan waktu di luar `effectiveWindow`. Planner tidak mengarang availability.
5. Susun item kerja (dari `PreparationStep` `order` atau satu blok `Task` bila 0 langkah); task dengan deadline lebih dekat (atau overdue) didahulukan, lalu `priority`, `progress` terendah, dan ID stabil sebagai tie-break.
6. Pecah langkah besar menjadi chunk yang menghormati min/max session dan break. Pada mode `distribution: "auto"`, tugas multi-langkah dengan total durasi `> 60` menit dan tenggat `> 24` jam dicicil lintas hari yang valid sebelum tenggat, sedangkan tugas ringkas atau tenggat dekat (`<= 24` jam) dijadwalkan berurutan.
7. Periksa deadline setelah penempatan. Pelanggaran (`DEADLINE_VIOLATION`) atau kapasitas kurang (`INSUFFICIENT_CAPACITY`) menghasilkan conflict `blocking`/alternatives; constraint inti yang belum terpenuhi memblokir apply.
8. Hasilkan alasan untuk keputusan penting, asumsi, diff, alternatives, `plan_hash`, dan `expires_at`.
9. Ulangi perhitungan untuk input yang sama harus menghasilkan jadwal, alasan, dan hash yang sama.

### 5.2 Prioritas dan distribusi otomatis

- Deadline risk: overdue lebih dulu, lalu target terdekat (tenggat `<= 24` jam dijadwalkan lebih awal tanpa dipencar lintas hari).
- Priority/impact: prioritas user (`high`, `medium`, `low`).
- Progress: langkah/task dengan progres belum selesai dipertimbangkan tanpa menghapus histori.
- Distribusi: default `"auto"` (mengatur pencicilan multi-hari atau pemadatan 1 hari secara otomatis; mode `"same_day"` dan `"spread_days"` tetap tersedia pada kontrak API); fitur energi dihapus dari UX/agen dan tidak memengaruhi pemilihan slot.
- Tie-break final: `task_id`, `preparation_step_id`, `order`, lalu `start_at` terawal.

Bobot numeric akhir boleh ditambahkan nanti sebagai keputusan domain, tetapi urutan dan tie-break harus deterministik serta tercakup test.

### 5.3 Conflict dan alternatives

- Window 20 menit dengan minimum 25 menit menghasilkan conflict, bukan sesi 20 menit yang melanggar aturan.
- Alternatives hanya dari tindakan nyata: ubah window, ubah estimasi/durasi, edit/remove step, geser sesi prioritas lebih rendah, atau tambah hari dalam availability yang valid.
- Planner tidak mengubah commitment, routine, deadline, atau approval user.
- Deadline violation selalu terlihat di preview. Apply diblokir selama core constraint masih gagal; user harus mengubah input atau constraint secara eksplisit.

### 5.4 Hash

`plan_hash` dihitung dari canonical JSON dengan key terurut yang mencakup preparation steps, sessions, window, timezone, constraints, planning-relevant input, dan context version. Field presentasi, request ID, timestamp pembuatan, dan label UI tidak masuk hash. Perubahan salah satu field tersebut membuat hash baru.

## 6. Approval dan revision workflow

1. Planner menghasilkan PlanDraft dan hash, baik dari kandidat AI yang lolos validator maupun dari planner deterministik.
2. User melihat preview berisi steps, sessions, alasan, asumsi, konflik, alternatives, dan diff.
3. `approve` mengikat Approval pada `draft_id`, `plan_hash`, `expected_context_version`, account, scope aksi, dan `expires_at`.
4. Edit/request changes membuat PlanDraft versi baru dan hash baru; Approval lama menjadi tidak berlaku.
5. Apply memeriksa ulang semua binding serta constraint. Jika valid, server melakukan satu transaksi: menaikkan context version, membuat PlanRevision, menandai PlanDraft applied, mengonsumsi Approval, supersede revision lama, membatalkan/memperbarui reminder lama, membuat reminder baru, dan menulis AuditEvent.
6. Kegagalan satu langkah me-rollback seluruh transaksi. Client tidak menampilkan sukses.
7. Request concurrent dengan key sama di-coalesce sebelum awaited work. Untuk route async, persistence akhir dan record idempotency berada dalam satu transaksi; kegagalan commit melakukan rollback keduanya. `reject`/`request_changes` memakai replay idempotency biasa. Karena response `approve` berisi token plaintext dan tidak dicache, retry sequential dapat menerbitkan token approval baru dan membatalkan token lama; client harus memakai token dari response terakhir. Apply tetap idempotent terhadap revision yang sudah diterapkan.
8. Reject/expired tidak mengubah PlanRevision aktif. Replan selalu membuat draft baru.

## 7. Reminder workflow

1. Reminder hanya diturunkan dari approved PlanRevision atau rule yang disetujui user.
2. Engine menghitung waktu lokal memakai IANA timezone. Quiet hours yang melewati tengah malam diperiksa sebagai rentang lokal; kandidat di dalamnya digeser ke akhir quiet hours.
3. Payload hanya berisi tindakan konkret dan referensi resource, bukan raw dokumen atau secret.
4. Plan berubah membatalkan reminder lama dan membuat reminder dari revision baru dalam transaksi apply.
5. Snooze mengubah `next_attempt_at` reminder saja; jadwal dan Task tidak berubah.
6. Dismiss menutup reminder; dismiss tidak menyelesaikan Task atau focus session.
7. Delivery adapter bersifat at-least-once dengan dedup `(reminder_id, version)`. Setelah percobaan awal, maksimum tiga retry dengan jeda 1, 5, dan 15 menit; setelah retry habis state `failed`.
8. Kegagalan kirim tidak menyelesaikan Task. Kanal final dan agresivitas notifikasi masih terbuka; engine tidak boleh mengasumsikan channel tersedia.

## 8. Mobile online-first contract

- Android-first Material 3; QR pairing one-time challenge utama dengan URL + PIN fallback.
- Streaming Mobile memakai SSE `?stream=true`; WebSocket ditunda sampai ada kebutuhan live sync dua arah.
- Detail kontrak Mobile ada di [`mobile/API_CONTRACT.md`](mobile/API_CONTRACT.md), [`mobile/PAIRING_AND_SESSION.md`](mobile/PAIRING_AND_SESSION.md), dan [`mobile/STREAMING.md`](mobile/STREAMING.md).
- Semua quick capture, AI, approval, outcome, replan, snooze, focus write, dan mutasi lain memerlukan koneksi server.
- Saat `OFFLINE`, UI menonaktifkan aksi tulis dan AI serta menjelaskan bahwa perubahan belum dapat disimpan.
- Cache read-only untuk Hari Ini/Kalender/Tugas terakhir adalah opsional pasca-MVP. Jika diaktifkan, UI menampilkan stempel sinkronisasi terakhir dan tidak menawarkan replay queue.
- Tidak ada local write queue, antrean draft offline, scheduler lokal, atau AI offline.
- Retry request online memakai idempotency key dan version server. Client tidak boleh overwrite versi server secara diam-diam.
- Mobile tidak menyimpan BYOK key dan tidak menghitung jadwal otoritatif.

## 9. AI intent routing dan tool allowlist

Intent router berjalan sebelum Pi/tool. Setiap intent hanya mendapatkan allowlist minimum; input tool divalidasi schema. Output dokumen, LMS, browser, Calendar, dan tool lain selalu data tidak tepercaya.

| Intent | Tool yang boleh dipakai | Batas |
|---|---|---|
| `capture_task` | `stage_task`, `resolve_time_window`, `get_planning_context` | Menghasilkan TaskDraft editable |
| `clarify_task` | `get_planning_context`, `resolve_time_window` | Maksimal tiga pertanyaan blocking |
| `propose_preparation` | `get_planning_context`, `propose_preparation_plan` | Proposal, bukan active data |
| `propose_plan` | `get_planning_context`, `propose_plan` | Jalur internal Asisten masih deterministik; Planning Plan Web memakai `/plans/drafts` AI-led |
| `explain_plan` | `explain_plan`, `get_planning_context` | Tanpa mutasi |
| `apply_plan` | `apply_plan` | Hanya dengan approval user yang valid; agent tidak dapat memberi approval |
| `record_outcome` | `record_outcome` | Mencatat outcome; tidak mengubah durable preference |
| `replan` | `get_planning_context`, `replan` | Menghasilkan draft baru |
| `schedule_reminder` | `schedule_reminder` | Hanya approved plan/rule |
| `manage_preference` | `get_preference_memory`, `update_preference` | Bounded, visible, editable, deletable |
| `assistant_consult` | `get_workspace_snapshot`, `get_calendar_free_slots`, `resolve_time_window`, `schedule_direct_block`, `propose_*` | Server memisahkan aksi aman (auto-apply + Undo) dan aksi berisiko (approval); batch multi-task memakai satu diff |
| `export_data` | `export_data` | Tanpa secret |
| `out_of_scope` | tidak ada | Respons bounded; nol tool call |

Fallback:

- Provider unavailable: Planning Plan mode `auto` memakai planner deterministik dengan asumsi/audit fallback; mode `ai` mengembalikan `PROVIDER_UNAVAILABLE`; capture manual dan template eksplisit tetap bekerja.
- AI offline: tidak tersedia; mobile hanya dapat memakai data online atau cache read-only opsional.
- Intent ambigu: satu pertanyaan klarifikasi bila blocking, maksimal tiga per giliran.
- Agent tidak boleh mengarang waktu, menyimpan kredensial, menjalankan shell/SQL/filesystem arbitrer, atau menyatakan pekerjaan user selesai.

## 10. Minimum verification sebelum implementasi dianggap siap

- Unit/domain: semua legal/illegal transition, canonical enum mapping, soft archive, dan single active revision.
- Planner: window/commitment/deadline/duration/break, split, `distribution: "auto"` deterministik, `pinned_sessions` (`PINNED_CONFLICT` & perluasan window), `0..N` langkah, conflict, alternatives, determinism, dan hash stability; AI author: schema kandidat, reject-only validation, maksimal tiga replan, server-owned IDs, fallback eksplisit, dan tidak ada draft invalid.
- Approval: reject, edit, expiry, hash mismatch, context mismatch, double decision/apply, concurrent apply, dan rollback storage.
- API: schema, status/error mapping, Bearer auth, request ID, cursor pagination, idempotency replay/conflict, ETag mismatch, dan secret redaction.
- Reminder: quiet hours lintas tengah malam, timezone/DST, snooze, dismiss vs complete, cancellation, retry, dan failure.
- Mobile: offline menonaktifkan AI/semua write; tidak ada queue; retry online aman; session expired recovery.
- Agent: intent taxonomy, allowlist, maksimal tiga pertanyaan, out-of-scope nol tool, provider unavailable, dan external content untrusted.
- Contract test harus dibangun dari OpenAPI yang sebenarnya setelah scaffold tersedia; dokumen ini sendiri belum dijalankan sebagai test.
