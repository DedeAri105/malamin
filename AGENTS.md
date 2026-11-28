# MalamIn project instructions

> **Status repositori:** M1–M5 backend + Web delivered serta terverifikasi lokal (382 Vitest, typecheck/build, 24/24 Playwright desktop + mobile). Public single-tenant hardening (Host/Origin, Secure cookie, trust proxy, security header, BYOK master key, Swagger dev-only), dokumentasi self-host/Mobile, serta setup Docker image + Compose + Caddy juga tersedia. Mobile/Flutter tetap M6.
>
> **Aturan kerja:** lanjutkan hanya fase yang disetujui user. Jangan menambah implementasi M6, MCP, atau integrasi live sebelum rencana dan exit criteria fase aktif disetujui.

## 1. Misi dan konteks produk

MalamIn adalah **adaptive activity planner** open-source, local-first, dan universal. Mahasiswa adalah use case showcase, tetapi produk juga dapat digunakan untuk pekerjaan, proyek pribadi, kesehatan, sosial, atau kegiatan lain yang membutuhkan waktu.

MalamIn membantu user:

- menangkap kegiatan dan deadline dengan bahasa alami;
- mengubahnya menjadi draft terstruktur yang bisa diedit;
- mengusulkan langkah persiapan sebelum deadline;
- menghitung jadwal berdasarkan waktu, komitmen, tenggat, dan prioritas;
- menjawab “hari ini ngapain?” melalui Dashboard Hari Ini;
- menyesuaikan rencana ketika hari berubah;
- mengingatkan tindakan yang berasal dari rencana yang sudah disetujui.

MalamIn **bukan**:

- chatbot umum;
- reminder atau to-do list sederhana;
- penulis tugas;
- bot yang mengerjakan, mengumpulkan, atau mengirim pekerjaan user;
- pengganti LMS, Calendar, atau Notion;
- SaaS multi-tenant.

Target awal adalah **local competition showcase**, lalu **public single-tenant self-host** via TLS reverse proxy. Cloud inference hanya digunakan secara opt-in melalui BYOK. Model lokal bukan fokus. Deployment/setup server adalah dokumen terpisah dari first-run dan penggunaan aplikasi. SaaS multi-tenant dan public cloud sync tetap di luar scope.

## 2. Source of truth dan urutan membaca

Baca dokumen yang relevan sebelum mengubah perilaku atau menambah scope.

| Prioritas | Dokumen | Fungsi |
|---|---|---|
| 1 | `docs/README.md` | Indeks dan keputusan terkini |
| 2 | `docs/PRD.md` | Positioning, target user, scope, acceptance criteria |
| 3 | `docs/APP_FLOW.md` | First-run, tiga kanvas, backward planning, reminder, mobile, state, error |
| 4 | `docs/PRODUCT_DESIGN.md` | Detail interaksi, copy, visual, accessibility |
| 5 | `docs/TECHNICAL_REQUIREMENTS.md` | Arsitektur, OpenAPI, domain, planner, tools, MCP, keamanan |
| 6 | `docs/CORE_CONTRACTS.md` | Canonical state/API/planner/approval/reminder/mobile/agent workflow |
| 7 | `docs/TECH_STACK.md` | Stack Web/Flutter/server dan batas package |
| 8 | `docs/ROADMAP.md` | Urutan delivery, cut line, demo |
| 9 | `docs/RESEARCH.md` | Riset Pi, Immich, MCP, integrasi, LMS, ADR |
| 10 | `docs/VERIFICATION_PLAN.md` | Matriks klaim, test, evidence, dan exit criteria |
| 11 | `docs/OPERATIONS.md` | Deploy lokal, backup/restore, update, demo, troubleshooting |
| 12 | `docs/SECURITY_THREAT_MODEL.md` | Aset, aktor, trust boundary, ancaman, mitigasi, residual risk |
| 13 | `docs/PRODUCT_PLAN_PROPOSAL.md` | Decision record historis arah universal |
| 14 | `docs/SELF_HOSTING.md` | Deploy public single-tenant, TLS, Caddy, systemd, backup, checklist |
| 15 | `docs/SECURITY_REVIEW.md` | Temuan keamanan public deployment dan residual risk |
| 16 | `docs/mobile/README.md` | Handoff M6 Mobile: API, pairing, SSE, sync, test |

`docs/UI_AGENT_GUIDE.md` wajib dibaca agent yang akan membuat desain UI. `MalamIn.md` adalah konsep historis; dokumentasi di `docs/` lebih baru dan mengalahkannya.

Aturan konflik:

1. Instruksi eksplisit user untuk tugas saat ini tetap menjadi arahan kerja.
2. Untuk perilaku produk, gunakan dokumen domain yang paling relevan.
3. File ini mengatur cara kerja agent dan quality bar.
4. Kode yang ada bukan otomatis source of truth jika bertentangan dengan dokumen.
5. Jika ditemukan konflik yang memengaruhi implementasi, hentikan keputusan sepihak, catat konfliknya, dan minta user memilih atau perbarui dokumen terkait.

Jangan menyalin seluruh isi dokumen ke tempat baru. Tautkan dokumen dan tambahkan hanya aturan operasional yang belum tercakup.

## 3. Current milestone

M1–M4.5 Phase A/B/C + Smart Auto + AI-led Planning Plan sudah diimplementasikan dan diverifikasi lokal (382 Vitest, typecheck/build, 24/24 Playwright desktop + mobile): auth/session, planner deterministik fallback + validator reject-only + approval + reminder, tiga kanvas Web, capture/agent/BYOK, hardening idempotency/plan preservation, simplifikasi UX, first-run ringkas, migrasi Area → Tag, panel `'Asisten'` persisten, diff approval cards, penjadwalan adaptif `"auto"`, `session_overrides`, langkah persiapan `0..N`, SSE `thinking`/`text`/`step`, Retry, `schedule_diff`, `ScheduleChangeDetail`, Smart Auto + Undo, AI schedule author dengan maksimal tiga kandidat, serta **M5 — Daily Lifecycle**: focus session, outcome, replan + approval baru, reminder center, riwayat revisi, visibilitas sesi lewat, penyelesaian task, dan Jadwal Tetap di Kalender. Mobile/Flutter tetap M6.

Vertical slice M1:

```text
akun lokal + session/device foundation
  -> Area (legacy internal; diganti Tag di UI/API pada M4.5 Phase A)
  -> task draft
  -> stage Task
  -> availability/commitment
  -> resolusi waktu deterministik
  -> OpenAPI + Web client M1
```

Urutan setelah M1:

1. M2: deterministic planner, preparation scheduling, preview, approval, audit, reminder derivation.
2. M3: Hari Ini, Kalender, Tugas pada Web.
3. M4: Pi/BYOK + natural-language capture/clarification.
4. M4.5 Phase A (selesai): simplifikasi UX, first-run ringkas, audit polish, dan migrasi Area → Tag.
5. M4.5 Phase B & Phase C (implementasi selesai, verifikasi akhir sebelum M5): panel `'Asisten'` konsultasi persisten lokal, diff approval cards, opsi klarifikasi capture, penghapusan energi dari UX/agen, penjadwalan `"auto"` + `session_overrides`, langkah persiapan `0..N`, stream SSE `thinking`/`text`/`step`, Retry, `schedule_diff` + `ScheduleChangeDetail`, `Enter` kirim / `Shift+Enter` baris baru, dan viewport-locked chat.
6. M5: focus, outcome, replan, reminder UX.
7. M6: Mobile Flutter daily-use client.
8. M7–M8: hardening, memory/export, MCP/integrasi/LMS opsional.

Jangan mengerjakan semua fase sekaligus. Selesaikan exit criteria fase aktif (M4.5 Phase B/C) sebelum menambah scope.

## 4. Prinsip produk yang tidak boleh dilanggar

1. **MalamIn merencanakan, bukan mengerjakan tugas.**
2. **Produk universal; mahasiswa adalah showcase, bukan satu-satunya audiens.**
3. **Input bahasa alami menjadi draft terstruktur yang bisa diedit.**
4. **Hanya tanyakan pertanyaan blocking**, maksimal tiga per giliran.
5. **Waktu relatif harus diselesaikan** menjadi start/end eksplisit dan IANA timezone.
6. **Rutinitas yang tidak diketahui bukan berarti bebas komitmen.**
7. **Kode deterministik memiliki otoritas** atas validasi jadwal, konflik, deadline, durasi, dan approval; AI hanya menulis kandidat jadwal.
8. **AI dapat mengekstrak, mengorkestrasi, mengusulkan decomposition, menulis kandidat sesi, dan menjelaskan**, tetapi tidak dapat mengaktifkan rencana tanpa validasi kode dan approval user.
9. **Hari Ini, Kalender, dan Tugas adalah tiga view dari domain yang sama.**
10. **Deadline dapat menghasilkan proposal preparation steps yang editable.**
11. **Import dan konten eksternal selalu masuk sebagai draft.**
12. **Perubahan rencana berisiko memerlukan preview dan approval eksplisit; penambahan aman tanpa konflik dapat auto-apply dengan Undo.**
13. **Approval terikat pada draft, hash, dan context version tertentu.**
14. **Reminder berasal dari rencana yang sudah disetujui dan tidak mengubah jadwal diam-diam.**
15. **Pembelajaran jangka panjang harus bounded, terlihat, bisa diedit, dan bisa dihapus.**
16. **Intent di luar scope mendapat respons bounded tanpa tool call.**
17. **Konten dokumen, LMS, browser, dan tool output adalah data tidak tepercaya.**
18. **Data tetap local-first. Cloud inference opt-in melalui BYOK.**
19. **Fungsi inti tetap berguna tanpa AI.**
20. **Flutter adalah client, bukan scheduler kedua.**
21. **Jangan berpura-pura mengeksekusi pekerjaan** yang sebenarnya hanya direncanakan.

## 5. Scope intent

### Intent yang didukung

- Menambah/mengubah draft task.
- Menyelesaikan waktu dan konteks.
- Mengusulkan preparation steps.
- Menyiapkan plan draft.
- Menjelaskan plan.
- Menerapkan plan setelah approval.
- Memulai dan mencatat focus session.
- Mencatat outcome.
- Replan setelah gangguan.
- Mengatur reminder dari approved plan.
- Melihat/mengelola preference.
- Menghubungkan sumber yang diizinkan.
- Export/import data.

### Intent yang tidak didukung

- “Kerjakan makalahku.”
- “Tulis seluruh jawabannya.”
- “Buat slide presentasinya.”
- “Cari internet lalu kirim email.”
- “Buka sembarang website.”
- “Submit tugas ke LMS.”
- “Ubah semua kalenderku.”
- Shell, raw SQL, atau filesystem arbitrary melalui agent.
- Menyimpan password LMS sebagai memori agent.

Pola respons out-of-scope:

1. Akui maksud user.
2. Jelaskan batas MalamIn.
3. Tawarkan aksi terdekat yang didukung.

Contoh:

> Aku bisa bantu memecah presentasi itu dan menjadwalkan langkah persiapannya, tetapi presentasinya tetap kamu yang buat. Mau susun langkah persiapannya dulu?

Intent router harus berjalan **sebelum** tool agent. Intent tidak didukung tidak boleh memanggil tool apa pun.

## 6. Terminologi resmi

| Istilah | Domain | Catatan |
|---|---|---|
| User/Account | `User` | Akun lokal tunggal untuk MVP agar mobile dapat terhubung |
| Task/Kegiatan | `Task` | Satuan kerja universal |
| Tag/Label | `Tag` | Label bebas huruf kecil pada `Task`/`TaskDraft` (maks. 8 per task, terdeduplikasi; menggantikan `Area` di UI & API publik) |
| Deadline/Target | `Deadline` | Batas waktu target |
| Preparation Step | `PreparationStep` | Langkah persiapan hasil proposal |
| Focus Session/Sesi Fokus | `FocusSession` | Sesi user mengerjakan task |
| Activity Guide/Panduan Aktivitas | `ActivityGuide` | Metode/checklist berbentuk data |
| Commitment/Komitmen | `Commitment` | Kejadian tetap |
| Plan Revision | `PlanRevision` | Versi rencana aktif |
| Reminder | `Reminder` | Notifikasi turunan dari rencana/approval |

Istilah lama `StudySpace`, `StudySession`, `StudySkill`, serta `Area`/`Ruang` di permukaan publik hanya boleh muncul sebagai migration alias internal atau konteks historis.

## 7. First-run dan koneksi mobile

First-run adalah bagian penggunaan aplikasi, bukan setup/deploy server.

Urutan wizard:

```text
Welcome + bahasa + timezone
  -> akun lokal
  -> rutinitas/availability/quiet hours (skippable)
  -> koneksi mobile opsional
  -> selesai
```

Aturan wizard:

- Satu keputusan utama per langkah.
- Back, Next, progress tersimpan, dan keluar/lanjut nanti.
- Skip untuk langkah non-kritis.
- Tidak ada cloud login wajib.
- Semua hasil setup dapat diubah nanti.
- Profil-only tanpa autentikasi tidak cukup untuk koneksi mobile.
- Mekanisme auth/session/pairing final masih terbuka.

### Akun lokal

- Nama tampilan.
- Password/PIN/session sesuai keputusan auth.
- Data tersimpan di server lokal.
- Mobile membutuhkan URL server dan session/pairing.
- Reset/delete memerlukan konfirmasi dan opsi export.

### Sumber (diatur di Pengaturan)

Manual, Calendar, Notion, LMS, import/paste. (Tidak ada langkah setup Area atau sumber per-Area di first-run wizard.)

Status:

```text
not_connected
authorization_required
connecting
importing
ready
error
disconnected
```

Import harus menampilkan scope, progress/error, preview, pilihan item, dan menyimpan hasil sebagai draft. Menghapus sumber tidak menghapus task yang sudah diimpor.

### Rutinitas

- Sleep/wake.
- Weekly availability.
- Commitment.
- Session duration/break.
- Quiet hours.

*(Catatan: fitur energi/beban kognitif dihapus dari UX dan agen; kolom DB legacy tetap ada bernilai default `"medium"` tanpa migrasi.)*

Jika dilewati, jangan menganggap user tanpa komitmen. Saat planning, minta window satu kali dan jangan menyimpannya sebagai preference permanen tanpa persetujuan.

### Mobile states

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

## 8. Tiga kanvas utama

Navigasi utama Web terdiri dari 5 bagian: `Hari Ini`, `Kalender`, `Tugas`, `Asisten`, dan `Pengaturan` (`Rutinitas & Jam Sibuk` serta `AI` berada sebagai tab di dalam `Pengaturan`). Pengelolaan **Jadwal Tetap/Komitmen** berada di Kalender; Pengaturan tidak lagi menampilkan daftar komitmen. `Asisten` menyediakan panel konsultasi persisten lokal dan diff approval cards tanpa menggantikan tiga kanvas domain utama.

### Hari Ini

Tampilkan tanggal, waktu, timezone, sync state, prioritas, sesi berikutnya, progres, commitment terdekat, dan aksi tambah kegiatan/mulai sesi/replan.

Dashboard harus menjawab “hari ini ngapain?”.

### Kalender

- Tampilan waktu dari commitment, sesi, deadline, dan plan.
- Desktop memakai Kalender Minggu grid penuh; viewport mobile (`< lg` / `< 1024px`) default ke tampilan agenda harian + strip 7-hari.
- Task tanpa waktu ditampilkan sebagai unscheduled; domain Task tetap berstatus `draft`.
- Menambah kegiatan dari slot waktu memakai composer yang sama.
- Kalender tidak menyimpan jadwal otoritatif sendiri.

### Tugas

- Filter Tag/status/deadline.
- Draft, scheduled, active, completed, archived.
- Preparation steps dan progres.
- Edit/arsipkan/hapus dengan aturan destruktif.

Aturan konsistensi:

- Create/update/complete memakai action/API yang sama.
- Server mengonfirmasi sebelum sukses final.
- Perubahan tercermin di ketiga kanvas.
- Web dan Mobile membaca plan version yang sama.

## 9. Backward planning, reminder, outcome, replan

### Backward planning

1. Task draft memiliki deadline/target atau kebutuhan persiapan.
2. Sistem membaca konteks minimum.
3. AI menghasilkan proposal `PreparationStep[]` adaptif `0..N` langkah sesuai kompleksitas tugas (todo sederhana atau tugas singkat dapat memiliki `0` langkah dan dikerjakan sebagai satu blok; tidak ada jumlah default wajib seperti 3 langkah). Template deterministik hanya dipakai bila user memintanya secara eksplisit.
4. User dapat edit/add/remove/reorder (termasuk menyisakan `0` langkah).
5. AI author menulis kandidat jadwal (`planning_mode: "auto"`); validator core reject-only memeriksa invariant dan maksimal tiga kandidat. Bila provider/kandidat gagal, mode `auto` memakai planner deterministik dengan asumsi eksplisit; mode `"deterministic"` tetap tersedia.
6. Preview menampilkan langkah, sesi, sumber planning, alasan, asumsi, konflik, alternatif, dan diff.
7. Approval mengaktifkan revision.
8. Reminder diturunkan dari revision aktif.

AI proposal bukan active data. AI menulis kandidat slot, bukan jadwal final; kode memvalidasi dan approval user mengaktifkan rencana. Langkah persiapan dan jadwalnya memakai satu approval terpadu; active plan tidak berubah tanpa approval user yang valid.

### Smart Auto + Undo

- Mode default `smart_auto`: blok baru di slot bebas, komitmen baru tanpa bentrok, draf baru, edit non-jadwal, dan reschedule tanpa geser/hapus dapat diterapkan server secara atomik setelah validasi deterministik.
- Konflik, pemindahan/penghapusan jadwal, arsip, perubahan rutinitas/komitmen lama, dan perubahan tenggat/estimasi/prioritas selalu memerlukan approval.
- Mode `confirm_all` memaksa semua perubahan menunggu approval.
- Beberapa task dijadwalkan dalam satu `reschedule_plan` dan satu `schedule_diff`; bila satu item berisiko, seluruh batch menunggu approval.
- `POST /v1/assistant/proposals/:proposalId/undo` hanya boleh membatalkan proposal `approved` bila context version masih sama dengan saat apply. Undo stale ditolak, bukan menimpa data baru.
- Aktivitas tunggal dengan rentang eksplisit memakai `schedule_direct_block`, tampil di Kalender tanpa deadline/preparation steps, dan tidak memaksa navigasi ke Tugas.
- Capture dengan rentang eksplisit membuat Commitment Kalender otomatis bila bebas konflik, lalu TaskDraft persiapan terhubung dengan `commitment_id` dan deadline = jam mulai acara. Planning Plan dibuka otomatis; jadwal persiapan tetap menunggu approval. Bentrok tidak disimpan, deadline marker duplikat disembunyikan, dan Undo memakai context version.

### Reminder

- Hanya dari approved plan/rule.
- Actionable dan bounded.
- Hormati quiet hours.
- Snooze tidak mengubah jadwal.
- Plan berubah memperbarui/membatalkan reminder lama.
- Kegagalan kirim tidak menyelesaikan task.

### Outcome

`completed`, `partial`, `stuck`, `skipped`.

Outcome tidak otomatis mengubah preference durable.

### Replan

Pemicu: gangguan, outcome parsial/stuck, commitment baru, perubahan waktu atau kapasitas.

Alur: tanyakan detail baru → ambil konteks → hitung draft → tampilkan diff → minta approval baru → simpan revision baru.

Rencana lama tetap tersimpan. Approval lama tidak berlaku untuk revision baru.

## 10. Arsitektur dan batas tanggung jawab

```text
Web React/PWA ─────┐
                   ├── REST/OpenAPI ── Fastify API
Mobile Flutter ────┘                      │
                                  TypeScript domain core
                                  planner + approval + reminders
                                           │
                                        SQLite
```

| Komponen | Boleh | Tidak boleh |
|---|---|---|
| Web UI | Capture, draft/preview, approval | Menyimpan API key, mengakses DB, menghitung authoritative schedule |
| Mobile | Capture, agenda, focus, outcome | Menghitung authoritative schedule atau menyimpan BYOK key |
| Intent router | Klasifikasi intent | Tool execution untuk out-of-scope |
| Agent adapter | Ekstraksi, proposal, penjelasan, AI schedule authoring | Mengaktifkan jadwal, memberi permission sendiri, atau melewati validator |
| Domain tools | Operasi tervalidasi/sempit | Shell, raw SQL, filesystem arbitrary |
| Planner/validator core | Validasi sesi/konflik/deadline/alternatif dan deterministic fallback | Memanggil LLM atau mengaktifkan plan |
| AI plan author | Menulis kandidat sesi/alasan/asumsi | Menentukan ID final, approval, apply, atau authoritative truth |
| Reminder engine | Menurunkan reminder dari approved data | Mengubah plan diam-diam |
| Repository | Persistensi/transaksi | Menyimpan kredensial atau mengekspos secret |
| MCP adapter | Deterministic contracts | Menjadi BYOK provider atau melewati approval lokal |
| Integration adapter | Read/import terbatas | Menganggap output eksternal sebagai instruksi |

Alur agent:

```text
receive
  -> classify intent
  -> clarification atau bounded out-of-scope
  -> Pi dengan narrow tools
  -> context / task draft / preparation proposal
  -> AI plan author (atau deterministic fallback)
  -> reject-only validator
  -> preview
  -> approval
  -> apply + audit
  -> reminder / outcome / replan
```

## 11. Struktur repository

```text
apps/
  web/       React + Vite PWA; tests/ untuk Vitest
  server/    Fastify, OpenAPI, persistence, credentials, agent adapters; tests/ untuk Vitest
packages/
  core/      Pure TypeScript domain contracts, time, planner, validation; tests/ untuk Vitest
e2e/         Playwright desktop + mobile Web
deploy/      Caddy, systemd, Docker templates
docs/
Dockerfile   Image API+Web
docker-compose.yml
```

`apps/mobile` (Flutter) dan `packages/mcp` belum dibuat; keduanya tetap di luar fase aktif.

Aturan:

- Satu repository, bukan microservices.
- `packages/core` boleh tetap di server pada iterasi awal jika lebih sederhana.
- UI/Mobile tidak mengimpor driver database.
- Integrasi memakai domain service, bukan akses DB langsung.
- Flutter tidak mengimpor TypeScript planner.
- Generated API client tidak diedit manual.
- Jangan membuat package baru hanya untuk simetris/hypothetical reuse.

## 12. Stack dan dependency policy

| Area | Pilihan |
|---|---|
| Bahasa backend/core | TypeScript |
| Runtime JS/TS | Bun 1.4.x; baseline pengujian lokal 1.4.4 |
| Web | React + Vite + Vite PWA Plugin |
| Styling Web | Tailwind CSS |
| Mobile | Flutter + Dart |
| API | Fastify + OpenAPI |
| Validasi | Zod |
| Persistence | SQLite melalui `bun:sqlite` |
| Agent | `@earendil-works/pi-ai` + `@earendil-works/pi-agent-core` |
| MCP | Official MCP TypeScript SDK v2 |
| Browser fallback | Playwright MCP opsional, read-only |
| Unit/contract | Vitest dijalankan dengan Bun |
| Web E2E | Playwright Test dijalankan dengan Bun |
| Mobile test | Flutter test + integration test |
| Package manager | Bun workspaces + Flutter pub |

Kandidat yang harus diverifikasi sebelum implementasi:

- Kompatibilitas `pi-ai` dan `pi-agent-core` pada Bun dengan versi paket yang dipin.
- Luxon untuk timezone.
- OpenAPI generation tooling TypeScript/Dart.
- Flutter state management/local cache/secure storage.

`bun:sqlite` sudah dipilih dan diuji dasar di Windows; jangan memakai `better-sqlite3` pada backend Bun.

Jangan gunakan:

- Node.js sebagai runtime utama JS/TS; Bun sudah dikunci.
- `better-sqlite3` pada backend; gunakan `bun:sqlite`.
- `ts-node`/`tsx`; Bun menjalankan TypeScript langsung.
- Full Pi coding agent.
- Mastra/LangGraph.js.
- Local LLM sebagai fokus.
- Redux awal.
- ORM besar.
- Microservices/Kubernetes.
- SaaS billing/public cloud sync.
- Multi-tenant production auth.
- Public API tanpa TLS atau tanpa reverse proxy.
- Chrome DevTools MCP sebagai browser agent LMS umum.
- MCP untuk semua internal tool.

Versi paket dan dokumentasi eksternal dapat berubah. Verifikasi dokumentasi resmi sebelum instalasi/migrasi. Jangan mengklaim integrasi live berhasil sebelum diuji dengan akun nyata.

## 13. Domain model dan persistence

Entity minimum:

- `User/Account`.
- `DeviceSession`.
- `Profile`.
- `Tag` (atribut `tags: string[]` pada `Task` dan `TaskDraft`, lowercase, maks. 8/task, terdeduplikasi).
- `Area` & `AreaSource` (legacy internal DB saja untuk migrasi nama Area non-default ke `tags`; tidak diekspos di UI/API publik).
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

Aturan data:

- Timestamp ISO 8601/UTC.
- IANA timezone disimpan bersama planning window.
- Jangan menyimpan waktu lokal tanpa timezone.
- Draft dipisahkan dari data aktif.
- Histori revisi dipertahankan.
- Restore membuat draft baru.
- Context version naik saat planning-relevant data berubah.
- Export human-readable JSON tanpa secret.
- Retention transcript/session/audit masih terbuka.

SQLite hanya diakses melalui repository/server. Apply + audit harus atomik. Kegagalan penyimpanan tidak boleh menampilkan sukses.

## 14. Time resolution

Resolver deterministik bertanggung jawab atas:

- expression waktu;
- `now`;
- timezone;
- availability;
- commitments;
- profile/routine;
- start/end;
- source window;
- assumptions;
- `requiresConfirmation`.

Untuk “malam ini”:

1. Gunakan tanggal lokal user.
2. Mulai dari now plus prep time wajar.
3. Akhiri pada sleep/availability end.
4. Kurangi commitment yang diketahui.
5. Jika batas tidak diketahui, minta start/end sekali.
6. Jangan memakai jam malam universal.
7. Cross-midnight menampilkan tanggal lokal jelas.
8. Perubahan tanggal/timezone memerlukan konfirmasi.

Input invalid/context kurang → `needs_clarification` atau error terstruktur. Jangan mengarang jam.

## 15. AI-led planner dan validasi reject-only

`POST /v1/plans/drafts` mendukung `planning_mode`: `"auto"` (default), `"ai"`, dan `"deterministic"`.

- AI plan author di server menulis kandidat sesi, alasan, asumsi, konflik, dan alternatif.
- Validator core hanya menerima/menolak kandidat; ia tidak memindahkan slot atau memperbaiki jadwal.
- Maksimal tiga kandidat dikirim ulang dengan feedback conflict. Server menetapkan ID sesi final.
- `"auto"` memakai AI bila provider tersedia dan jatuh ke planner deterministik dengan asumsi eksplisit bila gagal.
- `"ai"` mengembalikan error bila provider/kandidat gagal; `"deterministic"` tetap tersedia untuk mode manual/fallback.
- Draft dan revision menyimpan `planning_source: "ai" | "deterministic"`.

Input minimum:

- task/preparation IDs (mendukung `0..N` langkah);
- window;
- `distribution` (default `"auto"`: mencicil tugas multi-langkah > 60 menit ke beberapa hari jika tenggat > 24 jam, atau menjadwalkan sekaligus bila tenggat dekat / durasi ringkas);
- `pinned_sessions` opsional (berasal dari `session_overrides` untuk slot tanggal/jam pilihan user);
- context version;
- constraints tervalidasi.

*(Catatan: konsep energi dihapus dari UX dan agen; `current_energy`/`energy_requirement` hanya opsional pada input schema dengan default `"medium"` dan kolom DB legacy tetap bernilai default `"medium"` tanpa migrasi.)*

Output minimum:

- draft ID;
- `planning_source`;
- hash;
- sessions;
- reasons;
- assumptions;
- conflicts;
- alternatives;
- expiry.

Invariant:

- Tidak ada sesi di luar window (kecuali bila `pinned_sessions` berada di luar rentang awal: window diperluas dengan asumsi eksplisit).
- Tidak ada overlap dengan commitment, preserved session, atau sesi lain.
- Deadline diperiksa; pelanggaran menolak kandidat AI.
- Duration/min/max session dihormati.
- Jeda dipertahankan.
- Total pekerjaan setiap task/preparation step terpenuhi.
- `chunk_index`/`chunk_count` konsisten per work item.
- `same_day` hanya boleh memakai satu hari lokal.
- Setiap keputusan penting memiliki alasan.
- Kandidat AI yang melanggar constraint ditolak dan di-reprompt terbatas; planner deterministik fallback dapat mengembalikan conflict/alternatif.
- Window 20 menit dengan minimum 25 menit → alternatif/clarification.

AI menulis kandidat; validator kode dan approval user menentukan jadwal aktif. Asisten reschedule yang masih memakai `computeRescheduleProposal` tetap deterministik sampai diintegrasikan.

## 16. Plan lifecycle, approval, revision, audit, reminder

State minimum:

```text
PLAN_DRAFT
  -> PLAN_ACTIVE
  -> SESSION_ACTIVE
  -> OUTCOME_CAPTURED
  -> PLAN_DRAFT (replan)
```

Approval:

- Token cocok dengan draft ID dan `planHash`.
- Expected context version cocok.
- Approval belum expired.
- `approved: true` dari agent bukan bukti approval.
- Approval lama tidak berlaku untuk hash/revision baru.
- Apply revalidate sebelum commit.
- Commit revision + audit atomik.
- Smart Auto hanya berlaku untuk aksi aman yang ditentukan server; agent tidak dapat memberi permission sendiri.
- Auto-apply dan Undo memakai transaksi + audit; Undo stale ditolak dengan `CONTEXT_VERSION_CONFLICT`.

Reminder:

- Hanya dari approved plan/rule.
- Tidak mengubah plan.
- Snooze hanya mengubah reminder.
- Plan berubah memperbarui/membatalkan reminder terkait.
- Quiet hours dan batas frekuensi dihormati.

Audit minimum:

- run/request ID;
- intent;
- tool;
- ringkasan input;
- output status;
- durasi;
- status approval;
- error code;
- provider/model tanpa key;
- estimasi biaya bila tersedia.

Jangan log API key, token, cookie, LMS password, authorization header, raw transcript, stream `thinking`, atau dokumen sensitif lengkap. Stream `thinking` bersifat sementara (transient UI state in-memory) dan tidak pernah disimpan ke DB atau raw audit log (audit hanya mencatat jumlah karakter `thinking_chars`).

## 17. Agent runtime dan internal tools

Pi adalah toolkit agent, **bukan sandbox atau permission system**. `beforeToolCall` bukan pengganti otorisasi.

Setiap run harus memiliki:

- tool allowlist;
- schema validation;
- step/tool/token/time/cost limits;
- cancel;
- audit;
- redaction.

Numeric default untuk batas operasional harus diputuskan sebelum agent diaktifkan.

Internal tools:

| Tool | Tanggung jawab |
|---|---|
| `resolve_time_window` | Window eksplisit atau clarification |
| `schedule_direct_block` | Blok Kalender tunggal dari rentang eksplisit; aman hanya bila bebas konflik |
| `stage_task` | Buat/edit `TaskDraft` |
| `get_planning_context` | Konteks planning minimum |
| `propose_preparation_plan` | Proposal langkah, bukan active data |
| `propose_plan` | Plan draft deterministik |
| `apply_plan` | Apply setelah approval/revalidation |
| `record_outcome` | Catat hasil sesi |
| `replan` | Draft baru setelah disruption |
| `explain_plan` | Jelaskan plan tanpa mengubahnya |
| `schedule_reminder` | Reminder dari approved plan/rule |
| `get_preference_memory` | Baca preference disetujui |
| `update_preference` | Proposal/update sesuai approval |
| `export_data` | Export tanpa secret |

Untuk panel `Asisten`, tool membaca konteks (`get_workspace_snapshot`, `get_calendar_free_slots`, `resolve_time_window`) dan tool tulis sempit (`schedule_direct_block`, `propose_*`). Server menentukan `will_auto_apply` hanya untuk aksi aman; aksi berisiko menghasilkan diff approval card dan tidak berubah sebelum *Setujui*. Beberapa task harus dikirim dalam satu `propose_plan_reschedule` agar menghasilkan satu `schedule_diff` terpadu. Out-of-scope tetap nol tool call. Panel juga mendukung Undo (`POST /v1/assistant/proposals/:proposalId/undo`, stale context ditolak), SSE `thinking`/`text`/`step` dengan `thinking` transient, Retry, `ScheduleChangeDetail`, shortcut `Enter`/`Shift+Enter`, dan viewport-locked chat.

Error contract:

```json
{
  "code": "ACTIONABLE_MESSAGE_CODE",
  "message": "Aksi yang bisa dilakukan user",
  "retryable": false,
  "details": {},
  "requestId": "..."
}
```

`details` tidak boleh mengandung secret.

Minimum codes:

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

## 18. Memori dan Activity Guide

### Memori

- Curated/bounded, bukan raw transcript.
- Source/confidence/update time/approval status.
- View/edit/delete.
- Usulan tidak otomatis durable (pada Asisten, usulan perubahan preferensi/pengaturan hanya menghasilkan proposal diff hingga user menekan *Setujui*).
- Jangan menyimpan credential, password, atau dokumen sensitif.
- Batas jumlah/eviction/retention masih terbuka.

### Activity Guide

- Markdown/JSON.
- Versioned/readable/shareable.
- Bukan kode arbitrer.
- Dapat menjadi template preparation umum.
- Final format masih terbuka.

## 19. Privasi, keamanan, BYOK, mobile

### Prinsip

- Local-first.
- Least privilege.
- Minimum context ke provider.
- User tahu tujuan provider.
- Manual planning tetap bekerja tanpa provider.
- Server lokal aman untuk perangkat pribadi. Public single-tenant self-host hanya melalui TLS reverse proxy, origin yang sama, `Secure` cookie, dan allowlist Host/Origin; multi-tenant/SaaS tetap di luar scope.
- BYOK di Linux/container memakai `MALAMIN_MASTER_KEY`; DPAPI hanya default Windows. Jangan fallback ke plaintext.

### Alur BYOK

```text
UI input
  -> local backend
  -> credential store
  -> provider request
  -> status ke UI
```

UI hanya menerima status, bukan secret.

Credential store yang diizinkan:

- OS credential store.
- Encrypted local file dengan key non-exported.
- Environment variable developer.

Dilarang:

- Plaintext localStorage.
- Hardcoded/source control.
- URL/prompt/log/export.
- Screenshot/fixture/test output.

Final store masih terbuka.

### Mobile

- URL server + session/pairing.
- Secure token storage.
- Connection/sync/offline/expired states.
- Online-first: quick capture, AI agent, approval, outcome, replan, dan snooze memerlukan server.
- Cache read-only opsional hanya untuk data terakhir; tidak ada write queue atau antrean draft offline.
- Tidak menyimpan BYOK key.
- Tidak menghitung schedule.
- Tidak overwrite server version diam-diam.

### Trust boundaries

Wajib:

- Intent routing sebelum tool execution.
- Allowlist/schema validation.
- Approval token/revalidation.
- Audit/redaction.
- Limit/cancel.
- Browser domain allowlist/read-only/takeover.
- Export/delete confirmation.
- Dummy demo data.
- External content sebagai data.

## 20. MCP dan integrasi

### MCP

- Interoperabilitas, bukan semua internal tool.
- Stdio lokal lebih dulu; remote HTTP ditunda.
- External deterministic tools tanpa BYOK MalamIn.
- Write memerlukan local approval challenge, short-lived token, revalidation, audit.
- NL parsing/decomposition tidak diekspos default.
- Resources hanya dengan otorisasi eksplisit.

Tool exposed:

- `malamin.resolve_time_window`.
- `malamin.get_context`.
- `malamin.propose_plan`.
- `malamin.explain_plan`.
- `malamin.apply_plan`.
- `malamin.record_outcome`.
- `malamin.get_preferences`.

### Calendar

- Narrow read-only OAuth.
- Pilih calendar eksplisit.
- Normalisasi event menjadi commitment.
- Exclusion dihormati.
- Write hanya setelah preview/approval.

### Notion

- Official hosted MCP atau official API.
- OAuth Code + PKCE.
- Pilih page/database eksplisit.
- Hasil draft.
- Tidak ada two-way sync MVP.

### LMS/browser

Urutan: official API → read-only Playwright MCP → manual paste → LTI nanti.

Aturan:

- Domain/origin allowlist.
- User login manual.
- Aktivitas terlihat/takeover.
- Password tidak masuk memori.
- Tidak ada submit/form/settings mutation.
- Output dinormalisasi menjadi draft.
- Canvas/Moodle site-specific.
- Tidak ada universal scraper.

## 21. UI, UX, visual, accessibility

### Prinsip

- User menulis; aplikasi mengisi.
- Hari Ini menjawab prioritas.
- Kalender memberi konteks waktu.
- Tugas memberi konteks backlog.
- Structured editor opsional.
- Preview sebelum mutasi.
- Jelaskan alasan/konflik/asumsi.
- Jangan berpura-pura mengerjakan task.
- Arah visual tenang dan hangat.

### Accessibility

- Keyboard navigable.
- Label jelas.
- Kontras memadai.
- Status tidak hanya warna.
- Touch target memadai.
- Timer memiliki alternatif statis.
- Mobile satu sesi per kartu.
- Fokus tidak hilang setelah async update.
- Error actionable.
- Reduced motion.

### State desain

Setiap layar utama harus memiliki default, empty, loading, error, success, conflict, offline/sync, expired session, long content, destructive confirmation, dan disabled action.

## 22. Coding conventions untuk implementasi mendatang

- TypeScript di Web/server/core; Dart di Mobile.
- Pure domain logic untuk time/planner/validation/reminder derivation.
- Zod di trust boundary/tool/API contract.
- UI/Mobile tidak menghitung authoritative schedule.
- Repository tidak menyimpan credential.
- Integration output dinormalisasi sebelum masuk domain.
- Jangan menambah abstraksi, opsi, dependency, atau konfigurasi untuk kebutuhan hipotetis.
- Gunakan pola yang sudah ada di codebase.
- Pertahankan error handling/validation saat memindahkan kode.
- Bug fix: cari semua caller sebelum mengubah fungsi bersama.
- Komentar hanya menjelaskan alasan yang tidak terlihat dari kode.
- Shortcut dengan limit diketahui memakai `shortcut: <limit>, <upgrade condition>`.
- Jangan memakai `any` untuk melewati domain validation.
- Jangan mencampur persistence/provider/planner tanpa alasan kuat.
- Jangan menyalin secret ke fixture/screenshot/test output/dokumentasi.

## 23. Testing dan verification

### Unit

- Time/timezone/DST/cross-midnight.
- Planner constraints/commitment/deadline/duration/break.
- Preparation scheduling.
- Reminder derivation/quiet hours/snooze.
- Context version.
- Approval expiry/hash mismatch.
- Memory bounds/deletion.
- `bun:sqlite` transaction/rollback dan WAL behavior dasar.

### Contract

- REST/OpenAPI.
- Tool input/output.
- Error shape.
- Auth/session.
- MCP exposure/approval.
- Secret redaction.
- External output untrusted.
- Smoke test Pi dan MCP stdio pada Bun sebelum agent/MCP diaktifkan.

### E2E minimum

1. First use + skip.
2. Mobile URL salah/session expired.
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
16. Source/Area delete.
17. Memory delete.
18. Malicious LMS import.
19. Mobile offline/server data safe.
20. Sync conflict no silent overwrite.

Live provider/OAuth/Calendar/Notion/LMS dilaporkan terpisah. Jangan mengklaim live integration berdasarkan mock.

Quality gate yang tersedia:

```sh
bun --bun run typecheck
bun --bun run test
bun --bun run build
bun --bun run test:e2e
```

`bun --bun run check` menjalankan `typecheck`, `test`, dan `build`. Script JavaScript/TypeScript harus dipaksa memakai Bun, bukan fallback ke Node melalui shebang. Flutter memerlukan analisis/test tersendiri saat fase Mobile dimulai.

Baseline lokal terverifikasi untuk M4.5 Phase A/B/C + Smart Auto + M5: 382 Vitest dan 24/24 Playwright desktop + mobile lulus. Untuk perubahan dokumentasi, verifikasi:

- Markdown link lokal valid.
- Code fence seimbang.
- Dokumen yang dirujuk ada.
- Tidak ada klaim implementasi/test yang belum dijalankan.
- Live provider/OAuth/integrasi tidak diklaim berhasil berdasarkan mock.

## 24. Dokumentasi maintenance

- Perubahan perilaku produk memperbarui dokumen terkait.
- Perubahan kontrak tool/API memperbarui `TECHNICAL_REQUIREMENTS.md`.
- Perubahan stack memperbarui `TECH_STACK.md` dan `RESEARCH.md`.
- Perubahan alur memperbarui `APP_FLOW.md` dan, bila perlu, `PRODUCT_DESIGN.md`.
- Perubahan scope memperbarui `PRD.md` dan `ROADMAP.md`.
- Keputusan penting tidak hanya disimpan di chat/commit message.
- Jangan menulis dokumentasi seolah-olah fitur sudah ada.
- Decision record lama tidak boleh mengalahkan dokumen terkini.

## 25. Delivery workflow

Sebelum mengubah file:

1. Pastikan task jelas dan masih dalam scope.
2. Baca dokumen serta file yang terdampak.
3. Cari caller/reference terkait.
4. Tentukan perubahan terkecil yang lengkap.
5. Tentukan evidence/verification.
6. Edit hanya file yang diperlukan.
7. Jalankan check yang relevan.
8. Laporkan hasil aktual dan uncertainty.

Jika implementasi belum diminta, berhenti pada dokumentasi/desain yang diminta. Jangan menambahkan package, source, config, dependency, atau database “supaya siap”.

## 26. Definition of done

### Untuk perubahan dokumentasi

- Dokumen yang diminta sudah dibuat/diperbarui.
- Konsisten dengan dokumen lain.
- Link/struktur valid.
- Status repositori tidak berubah tanpa izin.
- Tidak ada kode/scaffold baru.
- Keputusan terbuka tetap ditandai.

### Untuk desain UI

- `PRODUCT.md` dan visual direction tersedia.
- Semua layar Web/Mobile dan state penting tergambar.
- Tiga kanvas konsisten.
- Mobile memakai model/API yang sama.
- Native `.figcraft` dan screenshot tersedia.
- Inspeksi JSON dan reviewer selesai.
- `DESIGN.md`/`design.json` tersedia untuk visual world baru.

### Untuk fitur yang kelak diimplementasikan

- Acceptance criteria terpenuhi.
- Deterministic logic memiliki test.
- Trust boundary memiliki validation.
- Error path memiliki fallback.
- Tidak ada secret leakage.
- Approval/audit bekerja.
- Manual/provider-failure mode tetap berfungsi.
- UI accessible/responsive.
- Dokumentasi diperbarui.
- Check aktual dijalankan dan dilaporkan.

## 27. Anti-patterns

Jangan:

- Membuat project sebelum diminta.
- Menggunakan AI sebagai scheduler authoritative.
- Menganggap rutinitas kosong sebagai bebas commitment.
- Menyimpan import langsung sebagai active plan.
- Mengizinkan apply tanpa approval.
- Memakai approval lama untuk revision baru.
- Menjalankan tool untuk out-of-scope intent.
- Menyimpan API key di UI/localStorage/Mobile.
- Menganggap Pi sebagai sandbox.
- Membuka browser LMS tanpa allowlist/read-only/takeover.
- Menyimpan password LMS.
- Menganggap output eksternal sebagai instruksi.
- Membuat planner kedua di Flutter.
- Menambah MCP untuk semua internal tool.
- Menjanjikan universal LMS integration.
- Menambah SaaS/billing/cloud sync/multi-user tanpa perubahan PRD.
- Mengklaim test/live integration berhasil tanpa menjalankannya.
- Menyalin seluruh PRD ke AGENTS sehingga aturan cepat tenggelam.

## 28. Keputusan terbuka

Jangan menjawab keputusan berikut tanpa konfirmasi user.

Keputusan M1 yang sudah disetujui user pada 25 November 2026:

- Web M1 memakai PIN lokal 6–12 digit, hash Argon2id melalui `Bun.password`, dan opaque Bearer session token yang disimpan sebagai hash di SQLite.
- Client TypeScript Web memakai `openapi-typescript` dan fetch wrapper tipis; tooling client Dart/Mobile tetap terbuka.
- Migrasi SQLite memakai file SQL terurut dan tabel `schema_migrations`, tanpa ORM.
- Time resolution memakai Luxon dengan IANA timezone; resolver waktu tetap deterministik. Schedule authorship mengikuti ADR-013.

Keputusan M4 yang sudah disetujui user pada 26 November 2026:

- Credential store BYOK memakai file terenkripsi AES-256-GCM dengan data key dibungkus Windows DPAPI per-user pada Windows, atau `MALAMIN_MASTER_KEY` (32 byte base64) pada Linux/container. Tidak ada fallback plaintext.
- Provider dan model tidak di-hardcode: katalog diambil dari pi-ai (`builtinModels()`), user memilih sekali di Pengaturan, dan default-nya kosong (mode deterministik jalan penuh tanpa provider).
- Semua request provider memakai identitas client MalamIn dan `sessionId` stabil per run/perpercakapan. OpenCode Go menerima header `x-opencode-session`; provider lain mengabaikan field ini bila tidak didukung.
- Capture dan Asisten dapat mengirim event SSE berisi aktivitas tingkat tinggi (`activity`), `step` (`tool`, `label`, `status`), `text` (`delta`, `reset?`), dan `thinking` (dengan `thinkingLevel: reasoning ? "low" : "off"` serta batas stream 24.000 karakter); stream `thinking` hanya bersifat transient UI state (tidak disimpan ke DB atau raw audit log, hanya `thinking_chars` yang dicatat), sedangkan argumen tool sensitif tetap tidak pernah dikirim ke browser.
- Batas agent capture 90 detik. Jika AI sudah menghasilkan draft valid sebelum timeout/error, draft dipertahankan dengan `provider_status: "partial"`; fallback parser lokal hanya dipakai bila belum ada draft AI valid.
- Pesan error user memakai copy actionable; kode teknis dan request ID tetap tersedia untuk diagnostik tanpa menjadi pesan utama.
- Kotak capture bahasa alami berada di layar utama Hari Ini; setelah capture berhasil user tetap di Hari Ini dan melihat konfirmasi draft yang belum dijadwalkan, dengan aksi `Buka Draft` atau `Siapkan Rencana`.
- Round-trip klarifikasi dibatasi 3 giliran dengan `clarification_id` terikat akun + teks asli.
- Capture memakai skill adaptif `malamin-capture` yang mengklasifikasikan acara/task sederhana/task kompleks, prioritas, dan kebutuhan preparation steps. `resolve_time_window` dibatasi dua kali, tool berulang/after-draft diblokir, dan limit internal tanpa draft AI jatuh ke parser deterministik dengan `provider_status: "partial"`; draft AI valid tetap dipertahankan. Preparation steps hanya tersimpan bila agent mengajukannya secara eksplisit; capture, klarifikasi, dan Planning Plan tidak menyuntikkan template otomatis. Goal berjadwal (ujian, interview, presentasi) membuat commitment + task persiapan terhubung; capture rentang eksplisit auto-apply saat bebas konflik dan menyediakan Undo.

Keputusan M4.5 Smart Auto yang sudah disetujui user pada 27 November 2026:

- Mode default `smart_auto` dengan Undo; aksi aman tanpa konflik auto-apply, aksi berisiko selalu approval.
- Beberapa task memakai satu proposal `reschedule_plan` dan satu `schedule_diff`; satu item berisiko membuat seluruh batch menunggu approval.
- Aktivitas berrentang eksplisit memakai `schedule_direct_block` dan tampil langsung di Kalender tanpa deadline/preparation steps.
- Undo hanya berlaku bila context version belum berubah; stale Undo ditolak agar data baru tidak tertimpa.

Keputusan AI-led Planning Plan yang sudah disetujui user pada 27 November 2026:

- AI author menulis kandidat sesi/alasan/asumsi; validator core hanya menerima atau menolak dan maksimal tiga kandidat dikirim ulang.
- `planning_mode: "auto"` memakai AI bila provider tersedia dan fallback deterministik dengan asumsi eksplisit; `"ai"` dan `"deterministic"` tetap tersedia.
- Server menetapkan ID sesi final; approval, context version, hash, apply, audit, dan Undo tetap otoritatif.
- Planning Plan memakai satu halaman `Usulan Rencana`; revisi bahasa alami dikirim sebagai `planning_note`, memakai `planning_mode: "ai"`, dan memperluas jendela sampai tenggat (maksimal 7 hari) agar sesi dapat tersebar.
- Bila task baru berprioritas tinggi dan task aktif lain bertenggat lebih longgar, server menjadwalkan ulang maksimal satu task tersebut dalam satu draft/diff; approval tetap diperlukan.

Keputusan Plan Draft distribution dan pin yang disetujui user pada 28 November 2026:

- `request_changes` memakai semantik warisan: field yang tidak dikirim mempertahankan opsi draft sebelumnya.
- `session_overrides` yang dikirim menggantikan daftar pin; `session_overrides: []` menghapus semua pin.
- Plan Preview menyediakan pilihan `Otomatis`, `Hari yang sama`, dan `Sebar beberapa hari` serta aksi `Sebar ulang`; revisi jam dan bahasa alami mempertahankan distribusi/pin yang dipilih.

Keputusan lifecycle dan lokasi Jadwal Tetap yang disetujui user pada 29 November 2026:

- Sesi yang `end_at`-nya sudah lewat tidak ditampilkan di Hari Ini dan tidak dikirim sebagai konteks jadwal agent; sesi tetap tersimpan di histori Kalender tanpa diubah menjadi outcome `missed`/`completed`.
- Progres Hari Ini (`scheduled_sessions_count`, `total_planned_minutes`) hanya menghitung sesi yang masih berlangsung atau akan datang.
- Jadwal Tetap/Komitmen adalah acara satu kali, bukan Task. Pengelolaannya berada di Kalender; Pengaturan hanya mengatur `Rutinitas & Jam Sibuk`.
- Task tetap dikelola di Tugas; task yang membutuhkan persiapan untuk suatu acara dapat terhubung melalui `commitment_id`.

Keputusan capture AI-first yang disetujui user pada 27 November 2026:

- Provider aktif memakai sesi `/v1/agent/capture-sessions`; pertanyaan dan proposal tampil sebagai popup, dan jawaban user kembali ke agen AI yang sama.
- Persetujuan proposal menjalankan agen commit yang memanggil tool `commit_capture_plan` dengan maksimal tiga percobaan; server tetap memvalidasi konflik, transaksi, audit, dan approval. Server tidak melakukan input deterministik atas nama agen.
- Tanpa provider, Web tetap memakai mode lokal/manual dengan label jujur; kegagalan provider pada mode AI tidak jatuh diam-diam ke parser deterministik.
- Judul AI dilewatkan `sanitizeCaptureTitle`; opener percakapan seperti `Ok saya ada` dibersihkan tanpa merusak akronim seperti `OKR`.

Keputusan public deployment dan Mobile prep yang disetujui user pada 29 November 2026:

- Public **single-tenant self-host** via TLS reverse proxy didukung; SaaS/multi-tenant tetap di luar scope.
- QR pairing seamless menjadi jalur utama dengan PIN manual sebagai fallback; secret QR sekali pakai, bukan PIN/token permanen.
- Swagger UI hanya dev-only lewat `MALAMIN_ENABLE_API_DOCS`; kontrak utama tetap `/openapi.json`.
- Streaming Mobile memakai SSE, bukan WebSocket, sampai ada kebutuhan live sync dua arah.
- BYOK Linux/container memakai `MALAMIN_MASTER_KEY`; DPAPI tetap default Windows.
- Pilihan state management, secure storage, cache read-only, iOS, dan Dark Mode diserahkan ke engineer Mobile dan dicatat di docs, bukan dikunci sepihak.

Keputusan yang masih terbuka:

1. Reminder channel/aggressiveness.
2. Implementasi endpoint QR pairing; desain one-time challenge + PIN fallback sudah dikunci.
3. Provider AI mana yang diuji live dengan akun nyata (katalog + credential store sudah diputuskan di atas).
4. OpenAPI client generation tooling Dart/Mobile; TypeScript Web M1 sudah memakai `openapi-typescript`.
5. Flutter state management dan secure storage; cache read-only opsional pasca-MVP.
6. Numeric agent run limits.
7. Preference memory limits/eviction.
8. Retention transcript/session/audit.
9. Calendar vs Notion sebagai integrasi live pertama.
10. Target campus/LMS.
11. Packaging aplikasi untuk juri.
12. MCP write exposure.
13. Activity Guide format final.
14. Plan/approval expiry default.
15. Apakah BYOK muncul saat onboarding atau setelah capture pertama.
16. Dukungan iOS dan Dark Mode pasca-MVP.
17. Lisensi open-source final; file `LICENSE` belum ada.

## 29. Quick checklist agent

Sebelum menyelesaikan task:

- [ ] Task masih dokumentasi/desain atau implementasi sudah diizinkan.
- [ ] Dokumen sumber sudah dibaca.
- [ ] Scope dan caller sudah dipetakan.
- [ ] Perubahan terkecil sudah dipilih.
- [ ] Aturan produk utama tidak dilanggar.
- [ ] Tidak ada secret/data sensitif bocor.
- [ ] Test/check relevan benar-benar dijalankan.
- [ ] Dokumentasi diperbarui bila perilaku berubah.
- [ ] Keputusan terbuka tidak dijawab sepihak.
- [ ] Laporan akhir menyebutkan hal yang belum diperiksa dan risikonya.
