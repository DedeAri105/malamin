# SYSTEM_MAP

Peta arsitektur MalamIn pada kondisi saat ini. Dokumen ini menggambarkan sistem yang **sudah ada di kode**, bukan rencana. Untuk aturan kerja lihat [AGENTS.md](AGENTS.md); untuk aturan test lihat [TESTING_GUIDELINES.md](TESTING_GUIDELINES.md); untuk indeks dokumen produk lihat [docs/README.md](docs/README.md).

## 1. Identitas sistem

MalamIn adalah **adaptive activity planner** self-hosted, local-first, dan single-user. Satu akun lokal, satu server, satu database SQLite. Web React/PWA dan (kelak) Mobile Flutter memakai REST/OpenAPI yang sama; server adalah satu-satunya sumber otoritatif untuk jadwal, approval, dan reminder.

Prinsip runtime:

- **Strict agentic BYOK.** Quick Prompt dan Chat/Asisten hanya berjalan lewat model AI yang dipilih user dengan kredensial BYOK tersimpan. Tidak ada fallback non-AI, regex, atau parser deterministik untuk jalur ini. Bila provider/model/kredensial belum siap, server mengembalikan error terstruktur `PROVIDER_NOT_CONFIGURED` (HTTP 412) dengan arahan ke **Pengaturan → AI**.
- **Kode memegang otoritas.** AI menulis kandidat (blok jadwal, proposal strategi, pertanyaan); validator deterministik dan approval user menentukan perubahan aktif.
- **Local-first.** Data tetap di SQLite milik user; cloud inference hanya opt-in melalui BYOK dan dipanggil dari backend lokal.

```text
Web React/PWA ─────┐
                   ├── REST/OpenAPI ── Fastify API (Bun)
Mobile Flutter ────┘                         │
                                     TypeScript domain core
                                     planner + validator + approval + reminders
                                            │
                                        SQLite (bun:sqlite)
```

## 2. Monorepo

Bun workspaces (`apps/*`, `packages/*`), satu repository, bukan microservices.

| Path | Isi | Tanggung jawab |
|---|---|---|
| `packages/core/` | TypeScript murni | Kontrak Zod (`contracts.ts`, `schema.ts`), domain (`domain.ts`), waktu & timezone Luxon (`time.ts`), planner deterministik (`planner.ts`), reminder (`reminders.ts`), hash/ID/pagination/error, dan resolver parameter model (`model-parameters.ts`). Tidak mengakses DB, network, atau provider. |
| `apps/server/` | Fastify + Bun + `bun:sqlite` | `app.ts` (komposisi + keamanan), `routes/` (HTTP), `repositories/` (SQL), `services/` (apply/undo terpadu, konteks workspace), `ai/` (harness, katalog, credential store, digest, soft guard), `http/` (auth, SSE, idempotency, audit, error), `db/migrations/` (SQL berurutan). |
| `apps/web/` | React 19 + Vite + Tailwind PWA | `screens/` (Hari Ini, Kalender, Tugas, Asisten, Pengaturan, onboarding, auth, detail perubahan jadwal), `components/` termasuk `components/hybrid/`, client API tipis di `api/` (tipe generated `openapi-typescript`, jangan diedit manual). |
| `e2e/` | Playwright | Skenario Web desktop + mobile dengan database sementara per run dan auth state bersama. |
| `docs/` | Dokumentasi produk/teknis | Kontrak, alur, keamanan, operasi, self-hosting, handoff Mobile. |

Build: `bun run build` = `build:core` → `build:server` → `build:web`. OpenAPI dihasilkan server (`generate:api` → `apps/server/openapi.json` → tipe Web).

## 3. Runtime dan lapisan server

```text
HTTP request
  -> Fastify (security headers, Host/Origin allowlist, rate limit)
  -> requireAuth (opaque Bearer session / cookie)
  -> route (Zod parse, idempotency, audit)
  -> service/repository (transaksi SQLite)
  -> domain core (validasi, planner, reminder)
  -> response (JSON envelope atau SSE)
```

- Auth: PIN lokal 6–12 digit, hash Argon2id (`Bun.password`), session token opaque yang disimpan sebagai hash di SQLite. Cookie `Secure` saat public HTTPS. Ganti PIN lewat `POST /v1/auth/change-pin` (sesi aktif + PIN lama wajib); reset total akun lewat `POST /v1/auth/reset-account` (PIN + teks `HAPUS SEMUA DATA`, menghapus seluruh data dan file kredensial BYOK dalam satu transaksi); pemulihan PIN tanpa hapus data lewat CLI lokal `bun run reset-pin` di `apps/server` (mencabut semua sesi).
- Idempotency: `Idempotency-Key` + tabel `idempotency_keys` untuk mutasi penting.
- Context version: naik saat data relevan planning berubah; approval dan Undo terikat versi ini.
- Public self-host: satu origin di balik TLS reverse proxy; Host/Origin allowlist; trust proxy terbatas; Swagger UI hanya dengan `MALAMIN_ENABLE_API_DOCS=true`.

## 4. Unified Agent Harness v2.0

Implementasi: `apps/server/src/ai/unified-harness.ts`. System prompt: `apps/server/src/ai/skills/malamin-unified.skill.ts` (id `malamin-unified`, versi `2.0.0`, mode `quick` dan `chat`).

Entry point:

- Capture/Quick Prompt: `POST /v1/agent/capture-sessions` (lanjutan: `answers`, `confirm`, `revise`, `escalate`).
- Chat/Asisten: `POST /v1/assistant/sessions` lalu `POST /v1/assistant/sessions/:sessionId/messages`.

### System Prompt v2.0

Satu prompt untuk dua mode:

- `quick`: jawaban 1–3 kalimat, maksimal satu pertanyaan blocking, utamakan aksi aman langsung.
- `chat`: penjelasan singkat boleh lebih panjang, maksimal dua pertanyaan blocking.

Pilar prompt: identitas/scope, lima arketipe kegiatan, aturan `ask_user`, pemilihan jam natural, kejujuran status (`applied` vs `requires_approval`), few-shot, dan disiplin tool. Konten user/tool output diperlakukan sebagai data tidak tepercaya.

### Enam tool

| Tool | Jenis | Fungsi |
|---|---|---|
| `ask_user` | interruptible | Pertanyaan blocking (1–2 per giliran) dengan chip opsi; menghentikan giliran. |
| `get_schedule_context` | read-only | Konteks jadwal di luar digest default (window 1–14 hari, default 14; horizon digest 14 hari). |
| `resolve_time` | read-only | Ekspresi waktu relatif/ambigu → ISO + IANA timezone; maksimal 4 kali. |
| `upsert_event` | write sempit | Tambah/ubah satu blok kalender; blok baru bebas konflik auto-apply, bentrok/perubahan lama menunggu approval. |
| `propose_strategy_plan` | proposal | `anchor_event` opsional + blok strategi beralasan; melewati soft guard. |
| `manage_schedule` | write sempit | Edit detail, geser, batalkan, atau arsipkan blok; edit ringan auto-apply, perubahan berisiko approval. |

Tool dizinkan lewat allowlist; setiap argumen divalidasi Zod; ada limit step/tool/waktu/token/biaya, cancel, audit, dan redaction.

### Lima arketipe kegiatan

1. Acara tetap pasif (rapat, kuliah, janji, kondangan) → `fixed`, 0 blok strategi.
2. Aktivitas fleksibel (olahraga, belajar santai, hobi) → `flexible`, 0 blok strategi.
3. Acara ber-persiapan/milestone (ujian, interview, presentasi, lomba) → `anchor_event` fixed + blok persiapan bertahap.
4. Target/proyek ber-tenggat (makalah, skripsi, proposal, UAS) → blok bertahap tersebar sampai tenggat.
5. Todo cepat < 60 menit → satu blok singkat tanpa strategi berlapis.

### `ask_user` pause/resume via `tool_result`

`ask_user` menghentikan giliran dengan status `waiting_for_user`. Jawaban user dikirim ke endpoint lanjutan; `resumeUnifiedTurn` mengganti isi pesan `tool_result` untuk **tool call id yang sama**, lalu loop agent berlanjut dengan transkrip yang dipulihkan. Turn store persisten:

- capture: `agent_capture_sessions` (kolom `messages_json`, `pending_tool_call_id`, `pending_tool_name`, `pending_questions_json`, `proposal_ids_json`, `receipt_json`; migrasi 0015–0016);
- Asisten: `assistant_sessions` (kolom harness yang sama; migrasi 0016).

### Lightweight Context Digest

Implementasi: `apps/server/src/ai/context-digest.ts`. Setiap giliran membangun blok konteks ringan: waktu lokal, hari, zona waktu, blok sibuk/komitmen, dan slot kosong dari availability. Horizon standar 7 hari; bentuk compact 4 hari ketika model berkonteks kecil (resolver menandai `contextProfile: "compact"` di bawah 16.000 token). Digest dirender sebagai teks Indonesia yang padat, bukan dump data penuh.
Digest juga memuat `weekly_windows` aktual (7 hari; hari tanpa window ditandai Off dengan instruksi agar AI tidak menjadwalkan blok otomatis di hari Off kecuali diminta eksplisit) dan Focus Profile lengkap termasuk `preferred_break_minutes`.

### Soft-Guard Validator

Implementasi: `apps/server/src/ai/soft-guard.ts`. Memeriksa setiap kandidat waktu AI terhadap jam tidur, komitmen, blok sibuk, dan ketersediaan. Hasil berisi konflik dan `suggested_free_slots`; agent diberi kesempatan satu kali koreksi sebelum mengusulkan ulang. Soft guard bersifat saran/validasi awal, bukan pengganti approval atau validator plan.

### Streaming SSE

Kontrak event: `AssistantStreamEvent` di `packages/core/src/contracts.ts` (`thinking`, `text`, `step`, `activity`, `ask_user`, `proposal_preview`, `receipt`, `final`, `error`). Stream `thinking` hanya state UI transien (tidak disimpan ke DB/audit; audit mencatat `thinking_chars`). Argumen tool sensitif tidak dikirim ke browser.

## 5. Tiga Kartu Hybrid

Di `apps/web/src/components/hybrid/`:

| Kartu | Kapan muncul | Isi |
|---|---|---|
| `AutoAppliedReceiptCard` | Aksi aman sudah diterapkan server | Ringkasan perubahan, status `applied`, aksi Undo/Batalkan. |
| `AskUserCard` | Harness memanggil `ask_user` | Pertanyaan blocking + chip opsi; jawaban melanjutkan turn yang sama. |
| `ProposalPreviewCard` | Perubahan berisiko butuh persetujuan | Diff sebelum → sesudah, konflik/asumsi, tombol Setujui/Tolak/Ubah. |

`viewModels.ts` memetakan event harness ke props kartu; `types.ts` memuat tipe bersama. Kartu ini melengkapi tiga kanvas, bukan menggantikannya.

## 6. BYOK Capability-Aware Parameter Resolver

Kontrak murni: `packages/core/src/model-parameters.ts`. Adapter server: `apps/server/src/ai/parameter-resolver.ts`.

Input: kapabilitas model (`reasoning`, `contextWindow`), mode tugas (`quick`/`chat`/`plan`), limit server (`maxOutputTokens`), mode pilihan user (`auto`/`manual`), dan override manual.

Mode `auto`:

- `contextWindow < 16000` → `contextProfile: "compact"` (digest 4 hari); selain itu `standard` (7 hari).
- Model reasoning: tanpa `temperature`, output minimal 4096 token, `thinkingLevel` `low` untuk semua mode (quick, chat, plan).
- Model non-reasoning: `temperature` 0.2 (quick) / 0.4 (chat/plan), output minimal 2048 token, thinking off.

Mode `manual`: override user diterapkan di atas hasil auto lalu di-clamp (output 256–16384 token, temperature 0–2); `thinking_level` dapat dioverride; `temperature` selalu dibuang untuk model reasoning; `contextProfile` tetap dari kapabilitas.

Katalog provider/model berasal dari pi-ai (`builtinModels()`), tidak di-hardcode, dan default pilihan kosong sampai user memilih di Pengaturan → AI. Provider publik dikurasi menjadi provider API-key teruji (`opencode-go` pertama, `openai`, `anthropic`, `google`, `openrouter`, `groq`, `deepseek`, `mistral`, `xai`) plus `custom-openai` (Lokal/Custom OpenAI-compatible; `base_url` wajib, API key opsional). `GET /v1/ai/models` melakukan live fetch ke endpoint `/models` provider (cache in-memory 5 menit; `?refresh=true` bypass) dengan fallback katalog statis dan `warning` bila fetch gagal; Model ID bebas di luar katalog diterima. `POST /v1/ai/test-connection` memakai budget token aman (32 non-reasoning / 1024 reasoning), mengukur latensi, mengklasifikasi error (`auth`/`model`/`network`/`rate_limit`/`app_error`), dan mencatat status verifikasi 3 tingkat (`untested`/`verified`/`failed`) yang ditampilkan `GET /v1/ai/status`. Mode dan override manual user (`ai_selections`) diteruskan ke semua call-site harness dan plan author.

## 7. Focus Profile

Bagian dari availability user (bukan entitas terpisah), disimpan di tabel `availability`:

- `focus_start` / `focus_end` — jam fokus,
- `preferred_session_minutes` / `preferred_break_minutes` — durasi sesi dan jeda favorit.

Dibaca/ditulis lewat `GET`/`PUT /v1/availability`; field `null` menghapus nilai, field yang tidak dikirim mempertahankan nilai lama. Focus Profile dipakai Context Digest sebagai "Profil Kebiasaan"; Soft-Guard memakai jam tidur, komitmen, blok sibuk, dan availability untuk menyarankan slot. UI-nya ada di tab **Pengaturan → Rutinitas & Jam Sibuk**.

## 8. QR Device Pairing

Dua jalur:

1. **QR/one-time token (utama):** `POST /v1/auth/pairing-tokens` (butuh sesi Web) membuat token sekali pakai ber-TTL 5 menit; Web menampilkannya sebagai QR. Device memanggil `POST /v1/auth/pair` dengan token untuk menukar menjadi session. Token disimpan di tabel `device_pairing_tokens`.
2. **PIN manual (fallback):** `POST /v1/devices/pair` dengan `display_name` + `pin` membuat session baru untuk device.

Manajemen device: `GET /v1/devices`, `DELETE /v1/devices/:deviceSessionId` (revoke). Session token opaque, bukan PIN permanen.

## 9. Unified SSE Emitter

Implementasi: `apps/server/src/http/sse.ts`.

- `text/event-stream; charset=utf-8`, header anti-buffering (`X-Accel-Buffering: no`, `no-transform`).
- `createSseEmitter(sink)` membungkus satu response; `writeSseEvent` bertipe terhadap kontrak `AssistantStreamEvent` sehingga payload salah tipe gagal di compile time.
- Event diformat `event: <nama>` + satu baris `data: <JSON>` + baris kosong; komentar keep-alive didukung.
- Dipakai oleh stream capture dan Asisten; abort client dihormati dan tidak dianggap sukses palsu.

## 10. Satu pipeline approval/undo

Tabel `assistant_proposals` menyimpan proposal beserta hash, expected context version, status, dan payload. `apps/server/src/services/unified-apply.ts` menerapkan proposal unified (event upsert, strategy plan, schedule change) di dalam transaksi, membuat Undo snapshot, dan menolak eksekusi bila context version sudah berubah. Endpoint: `POST /v1/assistant/proposals/:proposalId/{approve,reject,revise,undo}`. Batch non-konflik diterapkan atomik; item yang masih konflik kembali pending untuk approval eksplisit.

## 11. API surface (ringkas)

Semua di bawah `/v1`, JSON, auth Bearer/cookie kecuali registrasi/login/status:

| Grup | Endpoint utama |
|---|---|
| Auth & pairing | `auth/status`, `auth/register`, `auth/sessions`, `auth/sessions/current`, `auth/change-pin`, `auth/reset-account`, `auth/pairing-tokens`, `auth/pair` |
| Devices | `devices`, `devices/pair`, `devices/:deviceSessionId` |
| Bootstrap/onboarding | `bootstrap`, `onboarding/:action` |
| Task & sumber | `task-drafts`, `task-drafts/:id`, `task-drafts/:id/stage`, `tasks`, `tasks/:id`, `tasks/:id/complete`, `tasks/:id/archive`, `tags` |
| Rutinitas | `availability`, `commitments`, `commitments/:id`, `commitments/:id/cancel` |
| View | `today`, `calendar` |
| Planning | `preparation-proposals`, `preparation-steps/:stepId`, `plans/drafts`, `plans/drafts/:draftId`, `plans/drafts/:draftId/apply`, `plans/drafts/:draftId/decision`, `plan-revisions`, `plan-revisions/:revisionId` |
| Lifecycle | `focus-sessions`, `focus-sessions/:id/finish`, `focus-sessions/:id/cancel`, `outcomes`, `replans` |
| Reminder | `reminders`, `reminders/:id/snooze`, `reminders/:id/dismiss` |
| AI (BYOK) | `ai/status`, `ai/providers`, `ai/models`, `ai/selection`, `ai/credentials/:provider`, `ai/test-connection` |
| Agent capture | `agent/capture-sessions`, `.../:sessionId/answers`, `/confirm`, `/revise`, `/escalate` |
| Asisten | `assistant/sessions`, `assistant/sessions/:sessionId`, `/messages`, `/export`, `assistant/proposals/:proposalId/{approve,reject,revise,undo}` |

Dokumentasi interaktif (`/docs`) hanya dev-only; kontrak utama `/openapi.json`. Catatan: `POST /v1/plans/drafts` masih menerima `planning_mode` eksplisit `auto`/`ai`/`deterministic`; mode `auto` memakai AI bila tersedia dan planner deterministik dengan asumsi eksplisit bila tidak. Ini terpisah dari jalur strict BYOK Quick Prompt/Chat yang tidak punya fallback.

## 12. SQLite

SQLite via `bun:sqlite`, migrasi SQL berurutan di `apps/server/src/db/migrations/` dengan tabel `schema_migrations`. Tidak ada ORM. Path default `malamin.sqlite` (dapat dioverride `MALAMIN_DB_PATH`). WAL dan transaksi dipakai untuk apply + audit atomik.

| Migrasi | Isi utama |
|---|---|
| `0001_initial` | `users`, `sessions`, `areas`, `commitments`, `availability`, `task_drafts`, `tasks`, `audit_events`, `idempotency_keys` |
| `0002_planning` | `planning_contexts`, `preparation_proposals`, `preparation_steps`, `plan_drafts`, `approvals`, `plan_revisions`, `reminders` |
| `0003_ai` | `ai_selections`, `capture_clarifications` |
| `0004_tags` | kolom `tags` pada task/draft (Area → Tag) |
| `0005_assistant` | `assistant_sessions`, `assistant_messages`, `assistant_proposals` |
| `0006_assistant_reschedule` | rebuild `assistant_proposals_next` |
| `0007_assistant_smart_auto` | rebuild `assistant_proposals_next` (smart auto) |
| `0008_ai_plan_source` | kolom `planning_source` |
| `0009_agent_capture_sessions` | `agent_capture_sessions` |
| `0010_assistant_message_tokens` | kolom token/usage pesan Asisten |
| `0011_agent_capture_resilience` | kolom ketahanan capture |
| `0012_commitment_timestamp_precision` | presisi timestamp komitmen |
| `0013_plan_draft_options` | opsi distribution/pin pada draft |
| `0014_focus_outcomes` | `focus_sessions`, `outcomes` |
| `0015_unified_harness_byok_pairing` | `device_pairing_tokens`; harness state capture; `block_kind`; `strategy_json`; Focus Profile; mode/override `ai_selections` |
| `0016_unified_wiring_parity` | harness state Asisten + `proposal_ids_json`, `receipt_json`, `pending_questions_json` capture |

`areas`/`area_id` dipertahankan hanya sebagai penyimpanan legacy internal untuk migrasi nama Area non-default menjadi `tags`; tidak diekspos di UI/API publik.

## 13. Web app

- Lima bagian navigasi: **Hari Ini**, **Kalender**, **Tugas**, **Asisten**, **Pengaturan**.
- Pengaturan berisi tab **Rutinitas & Jam Sibuk** (rutinitas 7 hari On/Off, quiet hours opsional terpisah dari jam tidur, availability, Focus Profile), **AI** (BYOK: provider terkurasi, live fetch model + Custom Model ID, status verifikasi 3 tingkat, mode parameter Auto/Manual, test koneksi diagnostik), dan **Akun & Data** (Pengaturan Awal tanpa hapus data, Ubah PIN, QR pairing, Zona Bahaya reset akun).
- First-run membuka Wizard 4 langkah langsung pada pembuatan akun lokal (Akun → Rutinitas & Fokus → Asisten AI → HP & Selesai); tombol "Ulangi Pengaturan Awal" hanya ada di Pengaturan → Akun & Data, bukan di sidebar.
- ModelSwitcher adalah chip provider·model aktif di Quick Prompt (Hari Ini/modal capture) dan Asisten; hanya menampilkan provider terkonfigurasi dan menyimpan pilihan via `PUT /v1/ai/selection`.
- Kalender desktop = grid minggu penuh; viewport mobile (< 1024px) default agenda harian + strip 7 hari.
- Asisten = panel konsultasi persisten dengan tiga kartu hybrid, SSE streaming, Retry, Undo, dan detail perubahan jadwal (`ScheduleChangeDetailScreen`).
- Client API: fetch wrapper tipis + tipe generated; tidak menyimpan API key dan tidak menghitung jadwal otoritatif.

## 14. Keamanan dan batas

- BYOK credential store terenkripsi (DPAPI per-user di Windows; `MALAMIN_MASTER_KEY` 32-byte base64 di Linux/container). Tidak ada fallback plaintext.
- Secret tidak boleh masuk UI, localStorage, log, export, fixture, screenshot, atau dokumentasi.
- Konten eksternal (dokumen, LMS, browser, tool output) adalah data tidak tepercaya, bukan instruksi.
- Out-of-scope intent ditolak tanpa tool call.
- Multi-tenant/SaaS di luar scope; public deployment hanya single-tenant di balik TLS reverse proxy.
