# MalamIn — Technical Requirements

- **Status:** kontrak teknis terkini
- **Tanggal:** 26 November 2026
- **Runtime:** Web React/PWA + Mobile Flutter + local Fastify backend on Bun 1.4.x + SQLite via `bun:sqlite`
- **Prinsip:** server/domain core memiliki otoritas; client adalah representasi dan input
- **Kontrak domain/API/workflow:** [CORE_CONTRACTS.md](CORE_CONTRACTS.md)
- **Verifikasi:** [VERIFICATION_PLAN.md](VERIFICATION_PLAN.md)
- **Threat model:** [SECURITY_THREAT_MODEL.md](SECURITY_THREAT_MODEL.md)
- **Operasi lokal:** [OPERATIONS.md](OPERATIONS.md)

## 1. Tujuan

Dokumen ini menetapkan batas tanggung jawab, domain, API, planner, backward planning, reminder, agent tools, keamanan, MCP, integrasi, dan verification sebelum implementasi.

## 2. Komponen runtime

| Komponen | Boleh | Tidak boleh |
|---|---|---|
| Web | Capture input, menampilkan Hari Ini/Kalender/Tugas, preview, approval | Menyimpan API key, mengakses DB, menghitung jadwal otoritatif |
| Mobile Flutter | Quick capture online, agenda, focus, outcome, connection/sync state | Menghitung jadwal, menyimpan BYOK key, mengubah plan tanpa approval server, menulis atau memanggil AI saat offline |
| API/Bun runtime | Auth/session, validation, domain commands, OpenAPI, `bun:sqlite` | Menjadi generic passthrough tanpa validasi atau memakai driver SQLite lain |
| Intent router | Klasifikasi intent | Menjalankan tool untuk out-of-scope |
| Agent adapter | Ekstraksi, clarification, decomposition proposal, explanation | Menghitung jadwal authoritative atau memberi permission sendiri |
| Domain tools | Operasi tervalidasi dan sempit | Shell, raw SQL, filesystem arbitrary |
| Planner | Menghitung sesi/konflik/deadline/alternatif | Memanggil LLM |
| Reminder engine | Menurunkan reminder dari plan/approval | Mengubah plan diam-diam |
| Repository | Persistensi dan transaksi lokal | Menyimpan kredensial atau mengekspos secret |
| Credential store | Menyimpan secret backend | Mengirim secret ke UI/export/log |
| MCP adapter | Kontrak deterministik untuk external agent | Menjadi BYOK provider atau melewati approval lokal |
| Integration adapter | Read/import terbatas | Menganggap output eksternal sebagai instruksi |

### Runtime Bun

- Backend, domain scripts, Vitest, dan Playwright Test dijalankan dengan Bun.
- Script JS/TS memakai `bun --bun run ...` agar tidak fallback ke Node melalui shebang.
- SQLite hanya diakses melalui `bun:sqlite` di server.
- Transaksi `bun:sqlite` bersifat sinkron; awaited work harus selesai sebelum transaksi dimulai.
- MCP stdio memakai `child_process`; smoke test Windows wajib dilakukan sebelum fitur MCP diaktifkan.
- Kompatibilitas Pi pada Bun wajib diverifikasi terpisah; planner deterministik tidak boleh bergantung pada hasil spike tersebut.

## 3. Alur request utama

### Natural-language capture

```text
client input
  -> API validation
  -> intent classification
  -> unsupported? bounded response, zero tools
  -> supported? Pi/manual parser
  -> TaskDraft
  -> clarification bila blocking
```

### Deadline/backward planning

```text
TaskDraft + deadline
  -> context read
  -> AI preparation proposal (optional)
  -> editable PreparationStep draft
  -> deterministic scheduler
  -> PlanDraft + hash + contextVersion
  -> preview
  -> approval
  -> revalidation
  -> atomic commit + audit
  -> reminder derivation
```

### Daily use

```text
Hari Ini / Kalender / Tugas
  -> same REST commands
  -> server state
  -> client refresh/sync
  -> focus session
  -> outcome
  -> optional replan draft
```

## 4. REST/OpenAPI dan client consistency

- OpenAPI adalah kontrak bersama Web/Mobile.
- Semua command memiliki schema input/output.
- Client tidak memakai akses database langsung.
- Perubahan domain memiliki ID/version yang jelas.
- Create/update/complete mengembalikan state terbaru atau version yang dapat di-fetch.
- Optimistic update harus rollback saat server menolak.
- Task tanpa waktu ditampilkan sebagai unscheduled; domain Task tetap berstatus `draft`.
- Plan aktif memiliki version yang sama di semua client.
- Client tidak boleh menyimpan rule planner sendiri.

### Prinsip error

```json
{
  "code": "ACTIONABLE_MESSAGE_CODE",
  "message": "Aksi yang bisa dilakukan user",
  "retryable": false,
  "details": {},
  "requestId": "..."
}
```

`details` tidak boleh mengandung secret, token, cookie, atau dokumen sensitif.

### Minimum error codes

- `INVALID_TIME_WINDOW`.
- `CONTEXT_VERSION_CONFLICT`.
- `APPROVAL_REQUIRED`.
- `CONSTRAINT_VIOLATION`.
- `PROVIDER_UNAVAILABLE`.
- `OUT_OF_SCOPE_INTENT`.
- `INTEGRATION_AUTH_REQUIRED`.
- `AUTH_REQUIRED`.
- `SESSION_EXPIRED`.
- `SYNC_CONFLICT`.
- `STORAGE_FAILURE`.

## 5. Domain model minimum

- `User/Account`.
- `DeviceSession`.
- `Profile`.
- `Tag` (`tags: string[]` pada `Task` dan `TaskDraft`, lowercase, maks. 8/task, terdeduplikasi).
- `Area` & `AreaSource` (legacy internal DB saja untuk migrasi nama Area non-default menjadi `tags`; tidak diekspos ke UI atau API publik).
- `WeeklyAvailability`.
- `Commitment`.
- `Task`.
- `TaskDraft`.
- `PreparationStep`.
- `PlanDraft`.
- `PlanRevision`.
- `FocusSession`.
- `Outcome`.
- `Reminder`.
- `Preference`.
- `Approval`.
- `AuditEvent`.
- `IntegrationConnection`.
- `ActivityGuide`.
- `AssistantSession`.
- `AssistantMessage`.
- `AssistantProposal`.

### Aturan data

- Timestamp ISO 8601/UTC.
- IANA timezone disimpan bersama planning window.
- Draft dipisahkan dari data aktif.
- External import selalu draft.
- Histori revisi dipertahankan.
- Restore membuat draft baru.
- Context version naik saat planning-relevant data berubah.
- Export human-readable JSON tanpa secret.
- Retention transcript/session/audit masih terbuka.

## 6. Tag dan Task

### Tag

- Atribut `tags: string[]` pada `Task` dan `TaskDraft`, dinormalisasi lowercase, maksimal 8 tag per item, terdeduplikasi.
- `GET /v1/tags` mengembalikan daftar tag aktif beserta jumlahnya.
- Tabel `areas` / `area_id` di SQLite tetap dipertahankan secara ketat sebagai penyimpanan legacy internal agar migrasi mengonversi nama Area non-default lama menjadi `tags`.
- First-run onboarding disederhanakan tanpa langkah setup Area atau sumber per-Area; integrasi/sumber diatur di `Pengaturan`.

### TaskDraft

Field:

- title.
- tags (`string[]`, opsional, maks. 8 lowercase terdeduplikasi).
- deadline.
- estimate.
- progress.
- priority.
- commitmentId opsional.
- notes.
- missingFields.
- assumedFields.
- source.
- status `draft` / `incomplete` / `ready` / `staged` / `discarded`; transisi kanonis mengikuti [CORE_CONTRACTS.md](CORE_CONTRACTS.md).

*(Catatan: fitur energi dihapus dari UX dan agen; field `energy_requirement` tetap opsional pada schema input dengan default `"medium"`, dan kolom DB legacy bernilai default `"medium"` tanpa migrasi.)*

Field tidak boleh diisi tebakan tanpa status konfirmasi.

### Task aktif

Task aktif memiliki status dan histori. Mengubah jadwal/plan mengikuti lifecycle approval, bukan update DB langsung dari client.

## 7. Time resolver deterministik

Input:

- expression.
- `now`.
- IANA timezone.
- availability.
- commitments.
- profile/routine.

Output:

- start timestamp.
- end timestamp.
- timezone.
- source window.
- assumptions.
- `requiresConfirmation`.
- status resolved/needs_clarification/invalid.

Aturan “malam ini”:

1. Gunakan tanggal lokal user.
2. Mulai dari now plus prep time yang wajar.
3. Akhiri pada sleep/availability end.
4. Kurangi commitment yang diketahui.
5. Jika batas tidak diketahui, minta start/end sekali.
6. Jangan memakai jam malam universal.
7. Cross-midnight menampilkan tanggal lokal jelas.
8. Perubahan tanggal/timezone memerlukan konfirmasi.

Resolver tidak boleh memanggil LLM.

### Capture & clarification round-trip (`POST /v1/captures`)

- Bila input bahasa alami tidak memiliki detail blocking yang cukup (misalnya tidak ada deadline dan tidak ada estimasi durasi, atau ekspresi waktu menghasilkan `needs_clarification`), `POST /v1/captures` mengembalikan `200` dengan `disposition: "needs_clarification"`, `clarification_id` (`clr_...`), `expires_at`, dan `questions` (`[{ id, code, question, field }]`, maksimal 3 pertanyaan per giliran, `draft: null`).
- State pending disimpan di tabel SQLite `capture_clarifications` terikat pada `(account_id, text_hash)` dengan TTL dari config server (`DEFAULT_AGENT_LIMITS.clarificationTtlMinutes`, tidak dihardcode di client).
- Client mengirim jawaban kembali ke `POST /v1/captures` dengan `text` awal, `clarification_id`, dan `answers: { [questionId]: "<jawaban>" }`. Server hanya memproses field yang ditanyakan, tidak mengarang field lain, membatasi maksimum 3 giliran klarifikasi, dan menolak `clarification_id` milik akun lain (`404 NOT_FOUND`) atau kedaluwarsa (`410 PLAN_EXPIRED`).

## 8. Backward planning

### Tujuan

Mengubah deadline/target menjadi preparation steps yang dapat diedit dan dijadwalkan.

### Tahap

1. Task draft memiliki deadline atau kebutuhan persiapan.
2. Sistem mengambil konteks: estimasi, progres, availability, commitment, prioritas.
3. AI menghasilkan **proposal** `PreparationStep[]` adaptif `0..N` langkah hanya bila diperlukan. Goal berjadwal (ujian, interview, presentasi, seminar) biasanya memakai langkah persiapan; acara tetap tanpa persiapan dan todo sederhana boleh `0` langkah. `buildDefaultPreparationSteps` tetap menjadi builder template eksplisit (`[]` tanpa deadline atau `<= 60` menit, 2 langkah untuk `61..120`/deadline tanpa estimasi, 3 langkah untuk `> 120`) dan tidak lagi dipanggil otomatis oleh capture/klarifikasi/Planning Plan.
4. User dapat edit/add/remove/reorder (termasuk mengosongkan menjadi `0` langkah).
5. AI author menulis kandidat sesi jadwal saat provider BYOK tersedia; mode `auto` jatuh ke planner deterministik dengan asumsi eksplisit bila provider tidak tersedia atau semua kandidat invalid. Mode `deterministic` tetap manual.
6. Validator reject-only memeriksa kandidat tanpa memperbaiki slot; maksimal tiga kandidat AI diuji sebelum fallback/error.
7. Plan preview menampilkan langkah + sesi + alasan + konflik + sumber planning.
8. Approval mengaktifkan revision.
9. Reminder diturunkan dari revision aktif.

### PreparationStep minimum

- id.
- taskId.
- title.
- description opsional.
- estimatedMinutes.
- order.
- status.
- source (`ai_proposal`, `template`, `user`).
- needsConfirmation.
- version.

*(Kolom DB legacy `energy_requirement` tetap bernilai default `"medium"` tanpa migrasi dan tidak diekspos sebagai kontrol UX/agen.)*

### Aturan

- AI proposal bukan data aktif; kandidat sesi baru menjadi rencana aktif setelah lolos validator dan approval user.
- Preparation steps dan jadwalnya menggunakan satu approval terpadu.
- Active plan berubah setelah approval untuk aksi berisiko; penambahan aman tanpa konflik dapat auto-apply server dengan Undo.
- Deadline berubah menghasilkan review baru.
- Preparation step tidak boleh ditandai selesai oleh AI.

### Kegagalan

- Provider unavailable → mode `auto` memakai planner deterministik dengan asumsi/audit fallback; mode `ai` mengembalikan `PROVIDER_UNAVAILABLE`; mode manual/template tetap tersedia.
- Waktu tidak cukup → conflict + alternatives.
- Estimasi tidak diketahui → clarification.
- Core constraint invalid → tidak menghasilkan plan invalid.

## 9. AI-led planner dan validasi reject-only

`POST /v1/plans/drafts` menerima `planning_mode: "auto" | "ai" | "deterministic"` (default `"auto"`) dan menyimpan `planning_source: "ai" | "deterministic"` pada draft/revision.

- Mode `auto`: memakai AI author bila provider/model/kredensial tersedia; fallback deterministik ditandai eksplisit pada asumsi dan audit.
- Mode `ai`: kegagalan provider/limit menjadi `PROVIDER_UNAVAILABLE`; kandidat yang tetap invalid menjadi constraint error dan tidak menyimpan draft.
- Mode `deterministic`: perilaku planner lama tetap tersedia untuk manual/provider-failure.
- AI author memakai satu tool sempit `submit_plan`, maksimal tiga percobaan kandidat, timeout/step/cost bounds, serta ID sesi yang ditetapkan server. Validator hanya menolak; tidak menggeser, memendekkan, atau memperbaiki jadwal.
- Hash, context version, approval, apply atomik, audit, reminder, dan Undo tetap dimiliki domain/server.

Input minimum:

- task/preparation IDs (`0..N` langkah).
- window.
- `distribution` (default `"auto"`), disimpan pada PlanDraft.
- `session_overrides` opsional, disimpan sebagai `pinned_sessions` authoring pada PlanDraft.
- `request_changes` mewarisi `distribution` dan `session_overrides` bila field tersebut tidak dikirim; daftar override yang dikirim menggantikan daftar lama, dan array kosong menghapus semua pin.
- context version.
- constraints tervalidasi.

*(Fitur energi dihapus dari UX dan agen; `current_energy`/`energy_requirement` hanya opsional pada schema input dengan default `"medium"` dan kolom DB legacy tetap bernilai default `"medium"` tanpa migrasi.)*

Output minimum:

- draft ID.
- hash.
- sessions.
- reasons.
- assumptions.
- conflicts.
- alternatives.
- expiry.

Invariant:

- Tidak ada sesi di luar window (bila ada `pinned_sessions` di luar rentang awal, `effectiveWindow` diperluas otomatis dengan asumsi eksplisit).
- Tidak ada overlap dengan commitment pada penempatan otomatis; bentrokan `pinned_sessions` ditandai `PINNED_CONFLICT` (`severity: "warning"`) dan tetap memerlukan approval manual.
- Deadline diperiksa; pelanggaran ditandai.
- Duration/min/max session dihormati.
- Jeda dipertahankan.
- Pada mode deterministik `"auto"`, tugas multi-langkah `> 60` menit dengan tenggat `> 24` jam dicicil lintas hari yang valid; tugas ringkas atau tenggat dekat (`<= 24` jam) dijadwalkan berurutan. AI author menerima aturan distribusi sebagai konteks, tetapi validator hanya menegakkan constraint yang dapat diverifikasi.
- Prioritas mempertimbangkan deadline, dampak, progres, ukuran langkah; planner deterministik memakai urutan/tie-break stabil, sedangkan AI menjelaskan pilihan kandidatnya.
- Keputusan penting memiliki alasan.
- Core constraint tidak terpenuhi → conflict/alternatives, bukan jadwal palsu.
- Window 20 menit dengan minimum 25 menit → alternatif/clarification.

Validator deterministik tidak memanggil LLM. AI author dipisahkan dari validator dan tidak memiliki permission approval/apply.

## 10. Reminder engine

Input:

- active plan revision.
- preparation step.
- deadline.
- reminder rules.
- quiet hours.
- channel capabilities.

Output:

- reminder draft/schedule.
- actionable payload.
- expiry/cancellation state.

Aturan:

- Hanya berasal dari approved plan/rule.
- Tidak mengubah plan.
- Snooze hanya mengubah reminder.
- Plan berubah memperbarui/membatalkan reminder terkait.
- Kegagalan kirim tidak menyelesaikan task.
- Frekuensi dibatasi.
- Quiet hours dihormati.
- Payload tidak mengandung secret atau raw dokumen sensitif.

Kanal final masih terbuka.

## 11. Plan lifecycle, approval, revision, audit

State minimum:

```text
PLAN_DRAFT
  -> PLAN_ACTIVE
  -> SESSION_ACTIVE
  -> OUTCOME_CAPTURED
  -> PLAN_DRAFT (replan)
```

Approval:

- draft ID.
- `planHash`.
- expected `contextVersion`.
- approval token.
- expiry.
- scope action.

Aturan:

- `approved: true` dari agent bukan bukti approval.
- Approval lama tidak berlaku untuk hash/revision baru.
- Apply revalidate sebelum commit.
- Commit revision + audit atomik.
- Storage failure rollback dan tidak menampilkan sukses.

Audit minimum:

- run/request ID.
- intent.
- tool.
- summarized input.
- output status.
- duration.
- approval status.
- error code.
- provider/model tanpa key.
- estimated cost bila tersedia.

Jangan log secret, cookie, authorization header, LMS password, raw transcript, atau dokumen sensitif lengkap.

## 12. Agent runtime

Pi bukan sandbox. Setiap run wajib memiliki:

- tool allowlist.
- schema validation.
- step limit.
- tool-call limit.
- token limit.
- time limit.
- cost limit.
- cancel.
- audit.
- redaction.

Numeric default harus diputuskan sebelum agent diaktifkan (batas operasional terpusat di `apps/server/src/config.ts`: `maxSteps: 6`, `maxToolCalls: 8`, `timeoutMs: 90_000`, `maxOutputTokens: 1_024`, `maxCostUsd: 0.05`, `maxToolOutputChars: 8_000`).

Aturan capture adaptif (`malamin-capture.skill.ts`):
- Web memakai `POST /v1/agent/capture-sessions` bila provider aktif. Pertanyaan agen dan proposal dirender sebagai popup; jawaban dikirim balik ke agen yang sama lewat `/answers`, bukan digabung deterministik oleh server.
- Persetujuan proposal menjalankan agen commit yang memanggil `commit_capture_plan`; tool tersebut memakai validasi/transaksi server. Agen diberi maksimal tiga percobaan dengan instruksi tegas bila model hanya menjawab teks, dan berhenti segera setelah tool berhasil. Server tidak menulis data atas nama agen tanpa tool call.
- Tanpa provider, Web memakai mode lokal/manual dengan label jujur; kegagalan provider pada mode AI tidak fallback diam-diam ke parser lokal.
- Agent mengklasifikasikan acara tetap, goal berjadwal, todo sederhana, task kompleks, prioritas, dan kebutuhan preparation steps sebelum memilih tool.
- Input berentang eksplisit mengisi `start_at`/`end_at`; capture membuat komitmen Kalender otomatis bila bebas konflik, lalu TaskDraft persiapan terhubung memakai deadline = `start_at`. Bentrok menghasilkan `CONSTRAINT_VIOLATION` tanpa mutasi.
- Goal berjadwal seperti ujian/interview/presentasi boleh memperoleh langkah persiapan adaptif; acara tetap tanpa persiapan dan todo sederhana boleh `0` langkah.
- `POST /captures/{draftId}/undo` membatalkan komitmen capture dengan `expected_context_version` dan provenance draft; undo stale atau commitment manual ditolak.
- `resolve_time_window` maksimal dua kali; pemanggilan dengan argumen sama diblokir. Setelah `stage_task`, hanya `propose_preparation_plan` yang boleh dipanggil.
- Jika pengaman internal tercapai sebelum draft AI valid, server memakai parser deterministik dan mengembalikan `provider_status: "partial"`; jika draft AI sudah valid, draft dipertahankan.
- Parser deterministik memahami tanggal bernama Indonesia/Inggris seperti `3 Des 2026`, menandai jam yang diasumsikan, dan tidak mengarang estimasi.

Aturan streaming & reasoning pada agent (`capture-agent.ts` & `assistant-agent.ts`):
- `thinkingLevel` disetel ke `model.reasoning ? "low" : "off"`.
- Event SSE `thinking` (`{ delta }`) dibatasi maksimal `MAX_STREAM_THINKING_CHARS = 24_000` karakter per run; selain itu stream mengirim `activity`, `step` (`{ tool, label, status }`), `text` (`{ delta, reset? }`), `final`, dan `error`.
- Stream `thinking` hanya merupakan transient UI state (in-memory) dan **tidak pernah** disimpan ke SQLite (`assistant_messages` / `assistant_proposals`) atau raw audit log (audit hanya mencatat jumlah karakter `thinking_chars`). Argumen tool sensitif tidak pernah dikirim ke browser.

### Alur agent

```text
receive
  -> classify intent
  -> clarification atau bounded out-of-scope
  -> Pi dengan narrow tools
  -> context / task draft / preparation proposal
  -> deterministic planner
  -> preview
  -> approval
  -> apply + audit
  -> reminder / outcome / replan
```

## 13. Internal tools

| Tool | Tanggung jawab |
|---|---|
| `resolve_time_window` | Resolve expression atau clarification |
| `stage_task` | Buat/edit `TaskDraft` |
| `get_planning_context` | Ambil konteks minimum |
| `propose_preparation_plan` | Buat proposal langkah, bukan active data |
| `propose_plan` | Hitung plan draft deterministik |
| `apply_plan` | Apply setelah approval dan revalidation |
| `record_outcome` | Catat hasil sesi |
| `replan` | Hitung draft baru setelah disruption |
| `explain_plan` | Jelaskan plan tanpa mengubahnya |
| `schedule_reminder` | Jadwalkan reminder dari approved plan/rule |
| `get_preference_memory` | Baca preference disetujui |
| `update_preference` | Proposal/update sesuai approval |
| `export_data` | Export tanpa secret |

Kontrak penting:

- `resolve_time_window` → `needs_clarification` bila window tidak diketahui.
- `propose_preparation_plan` → proposal editable, tidak aktif.
- `propose_plan` → menolak window invalid, tanpa LLM.
- `apply_plan` → draft ID + hash + approval token + expected context version.
- `schedule_reminder` → menolak sumber non-approved.

### Arsitektur Asisten & Pengaturan Berbasis Approval (M4.5 Phase B & Phase C)

- Panel/halaman khusus `'Asisten'` menyediakan sesi konsultasi persisten di SQLite lokal (`AssistantSession`, `AssistantMessage`, `AssistantProposal`) yang dapat dihapus dengan konfirmasi dan diekspor sebagai JSON bebas secret oleh user (lihat kontrak REST pada [CORE_CONTRACTS.md](CORE_CONTRACTS.md) §3.6).
- Agent pada `'Asisten'` memakai tool baca (`get_workspace_snapshot`, `get_calendar_free_slots`, `resolve_time_window`) dan tool tulis sempit (`schedule_direct_block`, `propose_*`). Tool mengembalikan proposal ter-hash; server yang menentukan aman/berisiko.
- `get_workspace_snapshot` hanya memuat sesi approved yang masih ongoing/upcoming; sesi berakhir tetap di histori tetapi tidak menjadi konteks jadwal.
- M5 menambahkan tabel `focus_sessions` dan `outcomes`. Satu akun maksimal memiliki satu FocusSession `active` (unique partial index). Finish menulis FocusSession + Outcome + audit secara atomik; outcome tidak mengubah Task atau PlanRevision.
- `GET /v1/tasks?sort=schedule` membaca sesi revision aktif dan mengurutkan seluruh hasil filter sebelum memotong halaman; cursor menyimpan offset urutan. Shortcut: pemindaian penuh per akun lokal; ganti ke ranking SQL bila jumlah task per akun melewati sekitar 1.000.
- Hari Ini memuat maksimal 8 reminder aktif untuk 7 hari ke depan; snooze/dismiss hanya mengubah reminder.
- Mode default `smart_auto`: blok baru bebas konflik dan jam tidur, komitmen baru bebas konflik, draf baru, edit non-jadwal, dan reschedule tanpa geser/hapus dapat auto-apply atomik + audit. Semua conflict, termasuk warning, serta overlap commitment/sesi/jam tidur memerlukan approval. `confirm_all` memaksa semua proposal menunggu approval.
- Beberapa task wajib memakai satu `propose_plan_reschedule` dan satu `schedule_diff`; batch dengan satu item berisiko seluruhnya menunggu approval.
- Bila user hanya memilih sebagian sesi, `propose_plan_reschedule.session_ids` membatasi perubahan ke sesi itu. Server mempertahankan sesi lain pada task yang sama dan mempertahankan durasi serta identitas chunk; approve/revise menghitung ulang dari daftar sesi yang sama.
- `POST /v1/assistant/proposals/:proposalId/undo` hanya membatalkan proposal `approved` bila context version, active revision, dan versi resource yang terpengaruh masih sama; stale Undo ditolak `CONTEXT_VERSION_CONFLICT`.
- Perubahan berisiko diterapkan deterministik + audit hanya setelah *Setujui Perubahan* dan revalidasi `proposal_hash`/`expected_context_version`; out-of-scope tetap nol tool.
- Untuk proposal `reschedule_plan` berstatus `pending`, `POST /v1/assistant/proposals/:proposalId/revise` memvalidasi `session_overrides` (`pinned_sessions`), menghitung ulang rencana deterministik melalui `computeRescheduleProposal`, menandai proposal lama `expired`, dan menerbitkan proposal baru.
- `POST /v1/assistant/sessions/:sessionId/messages` mendukung `retry_of_message_id` untuk mengulang balasan asisten terakhir (ditolak `409` jika sudah ada proposal `approved`) serta SSE streaming `thinking`/`text`/`step` dengan aturan non-persisten untuk `thinking`.

## 14. Memori dan Activity Guide

### Memori

- Curated dan bounded.
- Source/confidence/update time/approval status.
- View/edit/delete.
- Tidak ada raw transcript/credential/dokumen sensitif.
- Usulan tidak otomatis durable.

### Activity Guide

- Markdown/JSON.
- Versioned/readable/shareable.
- Bukan kode arbitrer.
- Dapat menjadi template preparation umum.
- Final format masih terbuka.

## 15. Privasi, keamanan, BYOK

### Prinsip

- Local-first.
- Least privilege.
- Minimum context ke provider.
- User tahu tujuan provider.
- Manual planning tetap berfungsi tanpa provider.
- Server lokal aman untuk perangkat pribadi. Public single-tenant self-host wajib TLS reverse proxy, API loopback, `Secure` cookie, allowlist Host/Origin, dan trust proxy terbatas; multi-tenant/SaaS bukan scope. Lihat [`SELF_HOSTING.md`](SELF_HOSTING.md) dan [`SECURITY_REVIEW.md`](SECURITY_REVIEW.md).

### Alur BYOK

```text
UI input (PUT /v1/ai/credentials/{provider})
  -> local Fastify backend (Bearer auth + rate limit + Idempotency-Key)
  -> EncryptedCredentialStore (AES-256-GCM ciphertext + DPAPI/master-key-wrapped 32-byte key per provider)
  -> builtinModels({ credentials }) dari @earendil-works/pi-ai (43 provider / 1696 chat model)
  -> provider request hanya bila selection aktif + credential tersedia
  -> status-only ke UI ({ provider, type, configured: true })
```

Aturan implementasi BYOK M4:

- Katalog provider dan model berasal dari `@earendil-works/pi-ai@1.6.1` (`GET /v1/ai/providers`, `GET /v1/ai/models?provider=<id>`).
- Pilihan aktif `{ provider, model }` divalidasi terhadap katalog dan disimpan di SQLite (`ai_selections`) tanpa key.
- Credential disimpan di server-side `EncryptedCredentialStore` (satu file `.cred.json` per provider id): payload dienkripsi dengan AES-256-GCM dan data key 32-byte dibungkus per-user menggunakan Windows DPAPI (`CryptProtectData` / `CryptUnprotectData` melalui `bun:ffi` ke `crypt32.dll` dengan `CRYPTPROTECT_UI_FORBIDDEN`) atau `MALAMIN_MASTER_KEY` pada Linux/container. Menghapus credential (`DELETE /v1/ai/credentials/{provider}`) menghapus file beserta ciphertext dan wrapped key-nya.
- UI dan endpoint `GET /v1/ai/status` hanya menerima status konfigurasi, tidak pernah menerima secret. Status ini bukan bukti koneksi live.
- `POST /v1/ai/test-connection` memvalidasi provider/model/credential lalu melakukan permintaan minimal ke provider. Response hanya berisi status aman (`connected` atau klasifikasi kegagalan), pesan actionable, dan `checked_at`; output model dan secret tidak dikembalikan.
- Semua panggilan `streamSimple`/`completeSimple` memakai identitas client MalamIn dan `sessionId`. Satu agent run mempertahankan ID yang sama pada setiap turn; OpenCode Go mengubahnya menjadi header `x-opencode-session`. Provider lain dapat mengabaikan opsi tersebut.
- Bila belum ada provider terkonfigurasi, capture memakai parser lokal (`provider_status: "not_configured"`). Bila provider gagal sebelum draft AI valid terbentuk, capture memakai parser lokal (`provider_status: "unavailable"`). Bila draft AI valid sudah terbentuk lalu timeout/error, draft dipertahankan dengan `provider_status: "partial"` dan peringatan yang jujur.

Dilarang:

- Menyimpan key di SQLite, plaintext `localStorage`, hardcoded/source control, URL/prompt/log/audit/export, atau screenshot/fixture/test snapshot.

### Trust boundaries

Wajib:

- Intent routing sebelum tool execution.
- Allowlist/schema validation.
- Approval token/revalidation.
- Audit/redaction.
- Limit/cancel.
- Browser allowlist/read-only/takeover.
- Export/delete confirmation.
- Dummy demo data.
- External content sebagai data.

## 16. Mobile auth, pairing, sync

Kebutuhan:

- URL server.
- Connection validation.
- Account/session/pairing.
- Secure token storage.
- Expired session recovery.
- Device/session management.
- Last sync timestamp.
- Version conflict handling tanpa overwrite diam-diam.

Prinsip:

- Mobile tidak menyimpan BYOK provider key.
- Mobile tidak menghitung schedule.
- Mobile tidak overwrite server version diam-diam.
- Mobile online-first; semua aksi tulis dan AI agent memerlukan koneksi server.
- Cache read-only data terakhir opsional pasca-MVP; tidak ada write queue atau antrean draft offline.
- QR pairing one-time challenge + PIN fallback; spesifikasi di [`mobile/PAIRING_AND_SESSION.md`](mobile/PAIRING_AND_SESSION.md).
- Streaming chat/capture memakai SSE `?stream=true`; WebSocket ditunda. Detail di [`mobile/STREAMING.md`](mobile/STREAMING.md).

State minimum:

```text
NEEDS_SERVER_URL
CHECKING_CONNECTION
AUTHORIZATION_REQUIRED
PAIRING_PENDING
CONNECTED
SYNCING
OFFLINE
SYNC_FAILED
SESSION_EXPIRED
SIGNED_OUT
```

## 17. MCP

Transport awal: local `stdio`. Remote HTTP ditunda.

Tool exposed:

- `malamin.resolve_time_window`.
- `malamin.get_context`.
- `malamin.propose_plan`.
- `malamin.explain_plan`.
- `malamin.apply_plan`.
- `malamin.record_outcome`.
- `malamin.get_preferences`.

Natural-language/decomposition proposal tidak diekspos default.

Resource profile/tasks/plan/preferences hanya dengan otorisasi eksplisit.

Write memerlukan:

- local approval challenge.
- short-lived token.
- revalidation.
- audit.

External agent dapat memakai deterministic tools tanpa MalamIn BYOK. MCP server tidak meminta/menyediakan BYOK MalamIn.

## 18. Integrasi

### Calendar

- Narrow read-only OAuth lebih dulu.
- Pilih calendar eksplisit.
- Normalisasi event menjadi commitment.
- Exclusion dihormati.
- Write hanya setelah preview/approval.
- Jangan mengubah seluruh kalender.

### Notion

- Official hosted MCP `mcp.notion.com/mcp` atau official API.
- OAuth Code + PKCE.
- Pilih page/database eksplisit.
- Hasil masuk sebagai draft.
- Tidak ada two-way sync MVP.
- Output untrusted.

### LMS/browser

Urutan:

1. Official API.
2. Read-only Playwright MCP di luar agent core.
3. Manual paste/import.
4. LTI nanti.

Aturan:

- Domain/origin allowlist.
- User login manual.
- Aktivitas terlihat dan takeover.
- Password tidak masuk memori agent.
- Tidak ada submit/form/settings mutation.
- Output dinormalisasi menjadi draft.
- Canvas/Moodle site-specific.
- Tidak ada universal scraper.

## 19. Observability

Audit trace:

- run ID.
- intent.
- tool.
- summarized input.
- output status.
- duration.
- approval status.
- error code.
- provider/model.
- estimated cost.

Local metrics:

- provider error/latency.
- planner conflict rate.
- approval reject rate.
- replan frequency.
- reminder delivery/failure.
- mobile sync failure/conflict.

Metrics tidak boleh berisi secret atau raw konten sensitif.

## 20. Testing

Matriks skenario, evidence level, dan gate per fase dijelaskan di [VERIFICATION_PLAN.md](VERIFICATION_PLAN.md). Skenario keamanan terkait mengikuti [SECURITY_THREAT_MODEL.md](SECURITY_THREAT_MODEL.md).

### Unit

- Time/timezone/DST/cross-midnight.
- Planner constraints/commitment/deadline/duration/break.
- Preparation scheduling.
- Reminder derivation/quiet hours/snooze.
- Context version.
- Approval expiry/hash mismatch.
- Memory bounds/deletion.

### Contract

- REST/OpenAPI input/output.
- Error shape.
- Auth/session.
- MCP exposure/approval.
- Secret redaction.
- External output untrusted.

### E2E minimum

1. First use + skip.
2. Mobile URL salah/login expired.
3. Input ambigu + clarification.
4. “Malam ini” tanpa rutinitas.
5. Deadline → preparation steps.
6. Edit/reject preparation.
7. Window pendek.
8. Task dibuat di Kalender muncul di Tugas/Hari Ini.
9. Task selesai di Mobile muncul di Web.
10. Approval expired/context conflict.
11. Outcome parsial + replan.
12. Commitment baru.
13. Reminder snooze/quiet hours.
14. Out-of-scope zero tools.
15. Provider mati.
16. Source delete atau penghapusan tag.
17. Memory delete.
18. Malicious LMS import.
19. Mobile offline/server data safe.
20. Sync conflict no silent overwrite.

Live provider/OAuth/Calendar/Notion/LMS dilaporkan terpisah.

## 21. Non-functional requirements

- One-command startup setelah scaffold tersedia.
- Manual/planner/data tetap berfungsi tanpa provider.
- Web/Mobile memakai kontrak sama.
- Atomic writes.
- Accessibility/responsive.
- Preview interaktif.
- Windows/Linux Bun 1.4.x; baseline pengujian lokal 1.4.4.
- Flutter build target ditetapkan setelah device decision.
- Maintainability tanpa microservices.
- Demo fallback/dummy data.

## 22. Keputusan teknis terbuka

1. Implementasi endpoint QR pairing; desain one-time challenge + PIN fallback sudah diputuskan.
2. OpenAPI client generation Dart/Mobile; TypeScript Web M1 sudah diputuskan.
3. Flutter state management dan secure storage; cache read-only opsional pasca-MVP.
4. Provider AI yang akan diuji live; credential store DPAPI/`MALAMIN_MASTER_KEY` dan katalog/default model sudah diputuskan.
5. Lisensi open-source final; file `LICENSE` belum ada.
6. Numeric agent limits.
7. Memory limits/retention.
8. Reminder channel.
9. Plan/approval expiry.
10. Activity Guide format.
11. Integrasi pertama/target LMS/packaging juri.
12. MCP write exposure.
13. Dukungan iOS dan Dark Mode pasca-MVP.
