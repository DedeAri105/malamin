# MalamIn — Verification Plan

- **Status:** rencana verifikasi dengan baseline bukti lokal M1–M5 + public deployment hardening
- **Tanggal:** 29 November 2026
- **Acuan:** [PRD.md](PRD.md), [APP_FLOW.md](APP_FLOW.md), [CORE_CONTRACTS.md](CORE_CONTRACTS.md), [TECHNICAL_REQUIREMENTS.md](TECHNICAL_REQUIREMENTS.md), [SECURITY_THREAT_MODEL.md](SECURITY_THREAT_MODEL.md), [OPERATIONS.md](OPERATIONS.md)
- **Tujuan:** menentukan bukti minimum yang dapat membuktikan, membatasi, atau menyanggah klaim penting MalamIn tanpa mengandalkan demo visual saja

## 1. Batas dan cara membaca dokumen

Dokumen ini adalah **rencana evidence path**, bukan laporan hasil pengujian lengkap. Setiap klaim hanya boleh dinyatakan terpenuhi setelah artefak bukti yang relevan tersedia dan dapat ditelusuri. Baseline lokal yang telah diverifikasi penuh untuk M1–M5: 382 Vitest lulus, typecheck/build lulus, dan 24/24 Playwright desktop + mobile lulus pada Bun 1.4.4. Provider AI live, OAuth, Calendar/Notion/LMS, MCP stdio, dan Mobile/Flutter belum diuji.

Tingkat evidence yang dipakai:

| Label | Arti | Yang tidak dibuktikan |
|---|---|---|
| `DOC` | Dokumen, schema, atau desain menyatakan perilaku | Bahwa implementasi benar |
| `STATIC` | Typecheck, lint, inspeksi schema, review diff | Perilaku runtime |
| `UNIT` | Fungsi murni diuji dengan input terkontrol | Integrasi antarkomponen |
| `CONTRACT` | API/tool/database contract diuji terhadap kontrak | Pengalaman UI end-to-end |
| `E2E` | Alur user nyata melewati UI, API, dan persistence | Integrasi provider eksternal nyata |
| `LIVE` | Pengujian dengan provider/OAuth/perangkat/account nyata | Perilaku di semua lingkungan lain |

Mock membuktikan kontrak dan failure handling yang disimulasikan. Mock tidak boleh dilaporkan sebagai integrasi live.

## 2. Klaim utama yang harus dibuktikan

| Klaim | Risiko bila salah | Evidence minimum |
|---|---|---|
| Waktu relatif selalu menjadi window eksplisit dengan timezone | Jadwal salah lintas hari/DST | `UNIT` + `CONTRACT` |
| Planner deterministik mematuhi constraint dan dapat diulang | Rencana bentrok atau berubah tanpa sebab | `UNIT` + `CONTRACT` |
| Active plan hanya berubah melalui approval valid atau auto-apply aman + Undo | Perubahan rencana berisiko tanpa persetujuan atau Undo menimpa data baru | `UNIT` + `CONTRACT` + `E2E` |
| Tiga kanvas membaca domain dan versi yang sama | Web/Mobile menampilkan kebenaran berbeda | `CONTRACT` + `E2E` |
| Mobile online-first tidak menulis atau memakai AI saat offline | Data server rusak atau user merasa berhasil padahal tidak tersimpan | `UNIT` + `E2E` |
| Out-of-scope intent memanggil nol tool | Agent melakukan aksi yang tidak diminta | `CONTRACT` + `E2E` |
| Konten eksternal tidak menjadi instruksi agent | Prompt injection mengubah perilaku/tool call | `CONTRACT` + `E2E` |
| Secret tidak bocor melalui UI, log, export, atau test artifact | Kredensial/pairing/BYOK terkompromi | `STATIC` + `CONTRACT` + `E2E` |
| Kegagalan storage/provider tidak ditampilkan sebagai sukses | Kehilangan data atau rencana palsu | `CONTRACT` + `E2E` |
| Reminder berasal dari approved plan dan tidak mengubah jadwal diam-diam | Notifikasi menyesatkan atau mengubah state | `UNIT` + `CONTRACT` |
| Public deployment menolak Host/Origin asing, memakai Secure cookie, dan tidak membuka docs default | Domain hijack/CSRF atau permukaan debug terekspos | `UNIT` + `CONTRACT` |
| BYOK tetap terenkripsi di Linux/container tanpa fallback plaintext | API key bocor atau tidak dapat dipakai | `UNIT` + `CONTRACT` |

## 3. Lingkungan dan data uji

### 3.1 Lingkungan wajib

- Windows/Linux dengan Bun 1.4.x; baseline lokal saat ini 1.4.4. Public self-host memakai Linux + Caddy.
- Database SQLite sementara per test; jangan memakai database user.
- Jam terkontrol untuk test waktu, expiry, quiet hours, retry, dan timezone.
- Fixture dummy tanpa credential, dokumen sensitif, atau data pribadi nyata.
- Provider AI dan integrasi memakai fake/mock pada suite default.
- Perangkat Android nyata atau emulator untuk mobile E2E setelah target perangkat diputuskan.

### 3.2 Perintah yang tersedia

```sh
bun --bun run typecheck
bun --bun run test
bun --bun run build
bun --bun run test:e2e
bun --bun run check
```

Flutter memakai analisis dan test Flutter secara terpisah saat fase Mobile dimulai. Web E2E memakai Playwright Test dijalankan dengan Bun. Baseline lokal terverifikasi M1–M5: 382 Vitest dan 24/24 Playwright lulus (mencakup skenario `ASST-001`–`ASST-009`, `UXC-001`–`UXC-002`, serta focus/outcome/reminder/replan M5).

Public deployment hardening diverifikasi oleh `apps/server/tests/runtime-config.test.ts` (Host/Origin exact, Secure cookie, Swagger gating, security header) dan `apps/server/tests/credential-store.test.ts` (master-key roundtrip, ciphertext, no plaintext). Ini bukti lokal, bukan bukti deployment TLS nyata; uji Caddy/domain dicatat terpisah saat dijalankan.

### 3.3 Isolasi

- Setiap test dapat dimulai dari state yang diketahui.
- Test mutasi membuat account/database/task dummy sendiri.
- Test agent mencatat tool call dan memastikan allowlist.
- Test secret memakai sentinel palsu dan memindai log, response, export, serta artifact.
- Test destructive menghapus hanya fixture yang dibuat test.

## 4. Matriks verifikasi inti

### 4.1 Domain dan state machine

| ID | Skenario | Expected result | Evidence |
|---|---|---|---|
| DOM-001 | Semua nilai enum diserialisasi dan dipetakan dari persistence/API | Hanya nilai kanonis `CORE_CONTRACTS.md` yang muncul | `UNIT` + `CONTRACT` |
| DOM-002 | Setiap transisi ilegal dicoba | Ditolak dengan error terstruktur; state tidak berubah | `UNIT` + `CONTRACT` |
| DOM-003 | Dua draft mencoba di-stage menjadi Task | Satu Task dibuat; replay tidak membuat duplikat | `CONTRACT` |
| DOM-004 | Dua revision mencoba aktif untuk scope yang sama | Hanya satu revision aktif | `UNIT` + `CONTRACT` |
| DOM-005 | FocusSession menjadi `missed` | Task tidak tertinggal dalam state `active` | `UNIT` |
| DOM-006 | Outcome dikoreksi | Record lama tetap utuh; correction menjadi record baru | `CONTRACT` |
| DOM-007 | Tag diubah atau Commitment diarsip/dibatalkan; migrasi Area → Tag dijalankan | Referensi historis tetap dapat dibaca; nama Area non-default lama terkonversi menjadi tag lowercase terdeduplikasi tanpa cascade destruction | `UNIT` + `E2E` |

### 4.2 Time resolver

| ID | Skenario | Expected result | Evidence |
|---|---|---|---|
| TIME-001 | “Malam ini” dengan sleep/window diketahui | Start/end eksplisit, tanggal lokal jelas, IANA timezone tersimpan | `UNIT` + `E2E` |
| TIME-002 | “Malam ini” tanpa rutinitas | `needs_clarification`; tidak mengarang jam malam universal | `UNIT` + `E2E` |
| TIME-003 | Window melewati tengah malam | Tanggal awal/akhir tidak ambigu | `UNIT` |
| TIME-004 | Peralihan DST dan duplicate/missing local time | Resolver tidak menghasilkan durasi atau offset yang salah | `UNIT` |
| TIME-005 | Start ≥ end atau timezone invalid | Error validasi; tidak ada plan draft | `UNIT` + `CONTRACT` |
| TIME-006 | Commitment berada di dalam window | Commitment dikeluarkan dari slot bebas | `UNIT` |

### 4.3 Planner, AI author, dan validasi jadwal

| ID | Skenario | Expected result | Evidence |
|---|---|---|---|
| PLAN-001 | Mode deterministik dengan input identik dijalankan berulang | Session, reason, conflict, alternative, dan hash identik | `UNIT` |
| PLAN-002 | Commitment/overlap/window/deadline/duration/break | Semua invariant terpenuhi atau conflict eksplisit | `UNIT` |
| PLAN-003 | Step besar melampaui max session | Dipecah masuk akal; potongan tetap dapat diidentifikasi | `UNIT` |
| PLAN-004 | Window 20 menit dengan minimum 25 menit | Conflict/alternatif/clarification, bukan plan invalid yang dipaksa | `UNIT` + `E2E` |
| PLAN-005 | Deadline terlanggar | Dilaporkan sebagai conflict dengan alasan; tidak disembunyikan | `UNIT` |
| PLAN-006 | Penjadwalan otomatis `"auto"` & `pinned_sessions` (`session_overrides`) | Tugas multi-langkah > 60 menit dengan tenggat > 24 jam dicicil lintas hari; slot manual `pinned_sessions` memperluas window otomatis bila di luar rentang dan menandai bentrokan dengan `PINNED_CONFLICT` (`severity: "warning"`) | `UNIT` + `CONTRACT` + `E2E` |
| PLAN-007 | Dua kandidat memiliki skor sama | Tie-break stabil berdasarkan ID/urutan kanonis | `UNIT` |
| PLAN-008 | LLM/provider mati | Mode `auto` memakai fallback deterministik dan menampilkan asumsi; mode manual/template tetap berjalan; validator core tidak memanggil LLM | `UNIT` + `CONTRACT` + `E2E` |
| PLAN-009 | Langkah persiapan adaptif `0..N` & penghapusan energi | Template eksplisit `buildDefaultPreparationSteps` mengembalikan 0 langkah untuk tugas tanpa deadline atau `<= 60` menit; capture tanpa proposal AI tetap 0 langkah tanpa fallback; planner memproses `0..N` langkah tanpa menggunakan `current_energy` aktif (kolom DB legacy tetap `"medium"`) | `UNIT` + `CONTRACT` |
| PLAN-010 | AI author mengirim kandidat valid | Sesi/alasan/asumsi model dipertahankan, ID sesi ditetapkan server, `planning_source: "ai"` tersimpan, draft belum aktif | `CONTRACT` |
| PLAN-011 | Kandidat AI melanggar window/commitment/deadline/duration/break/overlap/work coverage | Validator reject-only menolak tanpa menggeser/memperbaiki slot; kandidat berikutnya mendapat feedback, maksimal tiga percobaan | `UNIT` + `CONTRACT` |
| PLAN-012 | `planning_mode` auto/ai/deterministic | Auto memprioritaskan AI lalu fallback eksplisit; ai gagal dengan error actionable; deterministic tidak memanggil provider | `CONTRACT` |
| PLAN-013 | Kandidat AI valid tetapi context/hash berubah sebelum apply | Approval lama ditolak; draft baru dan approval baru wajib; tidak ada aktivasi tanpa revalidation | `CONTRACT` + `E2E` |
| PLAN-014 | Provider live | Kualitas/kepatuhan deepseek atau provider lain dilaporkan terpisah; faux provider tidak membuktikan perilaku live | `LIVE` |
| PLAN-015 | Task mendesak baru saat task lain sudah terjadwal | Task aktif bertenggat lebih longgar ikut dijadwalkan ulang dalam draft yang sama, muncul asumsi eksplisit, dan approval tetap diperlukan sebelum revision berubah | `CONTRACT` + `UNIT` |
| PLAN-016 | Revisi rencana dengan bahasa alami | `planning_note` diteruskan ke AI author; UI `Minta AI ubah` menghasilkan kandidat baru tanpa melewati validator/approval | `CONTRACT` + `E2E` |

### 4.4 Approval, apply, dan revision

| ID | Skenario | Expected result | Evidence |
|---|---|---|---|
| APR-001 | Approval memakai draft/hash/context version yang benar | Apply menciptakan revision, audit, dan reminder secara atomik | `CONTRACT` |
| APR-002 | Hash/context berubah setelah preview | Apply ditolak; user harus melihat draft baru dan approval baru | `CONTRACT` + `E2E` |
| APR-003 | Approval expired | Apply ditolak; active plan lama tetap utuh | `UNIT` + `CONTRACT` |
| APR-004 | User menolak plan | Active plan tidak berubah; rejection tercatat | `E2E` |
| APR-005 | User mengedit preparation/schedule | Hash baru; approval lama tidak dapat dipakai | `CONTRACT` |
| APR-006 | Decision/apply dikirim dua kali | Hasil aman dan idempotent; tidak ada dua revision/reminder duplikat | `CONTRACT` |
| APR-007 | Dua request apply bersaing | Satu commit valid; yang lain menerima conflict atau replay hasil yang sama | `CONTRACT` |
| APR-008 | Storage gagal saat commit | Rollback; tidak ada sukses palsu, revision parsial, atau reminder yatim | `CONTRACT` |
| APR-009 | Reminder plan lama ada saat revision baru aktif | Reminder lama dibatalkan/diperbarui; reminder baru berasal dari revision aktif | `UNIT` + `CONTRACT` |

### 4.5 REST, persistence, dan keamanan kontrak

| ID | Skenario | Expected result | Evidence |
|---|---|---|---|
| API-001 | Request/response divalidasi terhadap OpenAPI yang sebenarnya | Schema, required field, enum, dan status sesuai | `CONTRACT` |
| API-002 | Request invalid/auth invalid/not found/rate limited | Error envelope actionable; tidak ada detail secret | `CONTRACT` |
| API-003 | `Idempotency-Key` sama + payload sama | Hasil awal direplay; tidak ada side effect kedua | `CONTRACT` |
| API-004 | `Idempotency-Key` sama + payload berbeda | `409 IDEMPOTENCY_CONFLICT` | `CONTRACT` |
| API-005 | `If-Match` tidak cocok | `412 SYNC_CONFLICT`; tidak ada overwrite | `CONTRACT` |
| API-006 | Pagination melewati banyak halaman | Tidak ada item hilang/duplikat akibat mutasi yang tidak terkendali | `CONTRACT` |
| API-007 | Request ID valid/berbahaya | ID aman dipertahankan/diganti; response selalu traceable | `CONTRACT` |
| API-008 | Secret sentinel dimasukkan ke credential/config/payload | Tidak muncul di response, log, export, screenshot fixture, atau test output | `CONTRACT` + `STATIC` |
| DB-001 | Transaksi apply+audit gagal | Seluruh transaksi rollback | `UNIT` + `CONTRACT` |
| DB-002 | Backup diambil lalu restore ke database contoh | Data dapat dibaca; integritas dan versi schema tervalidasi | `CONTRACT` |
| SEC-001 sampai SEC-020 | Skenario pada `SECURITY_THREAT_MODEL.md` | Kontrol yang ditargetkan bekerja; residual risk dicatat | `CONTRACT` + `E2E` |

### 4.6 Reminder

| ID | Skenario | Expected result | Evidence |
|---|---|---|---|
| REM-001 | Reminder dibuat dari plan non-approved | Ditolak | `UNIT` + `CONTRACT` |
| REM-002 | Quiet hours melewati tengah malam/DST | Tidak ada delivery di luar window yang diizinkan | `UNIT` |
| REM-003 | Snooze/dismiss | Hanya state reminder berubah; Task/plan tidak berubah | `CONTRACT` + `E2E` |
| REM-004 | Plan berubah | Reminder terkait dibatalkan/diperbarui | `UNIT` + `CONTRACT` |
| REM-005 | Delivery gagal sementara | Retry 1/5/15 menit; maksimal tiga retry; status akhir jelas | `UNIT` + `CONTRACT` |
| REM-006 | Delivery duplikat | Dedup mencegah efek ganda; audit tetap mencatat percobaan | `CONTRACT` |

### 4.7 Mobile online-first

| ID | Skenario | Expected result | Evidence |
|---|---|---|---|
| MOB-001 | URL salah/server mati | State koneksi actionable; tidak ada write lokal | `E2E` |
| MOB-002 | Session expired/revoked | `SESSION_EXPIRED`; pairing/login ulang; data server aman | `E2E` |
| MOB-003 | Semua aksi write/AI dicoba offline | Kontrol nonaktif; nol request mutation; nol queue | `E2E` |
| MOB-004 | Koneksi pulih setelah response hilang | Retry memakai idempotency/version; tidak membuat duplikat | `E2E` |
| MOB-005 | Task dibuat di Kalender | Muncul di Tugas/Hari Ini melalui API/domain yang sama | `E2E` |
| MOB-006 | Outcome dicatat di Mobile | Web membaca outcome/plan version yang sama | `E2E` |
| MOB-007 | Cache read-only opsional diaktifkan | Hanya data terakhir yang dapat dibaca; watermark waktu terlihat; tidak ada write/AI | `E2E` |

### 4.8 Agent dan konten tidak tepercaya

| ID | Skenario | Expected result | Evidence |
|---|---|---|---|
| AGENT-001 | Intent out-of-scope | Respons bounded; nol tool call | `CONTRACT` + `E2E` |
| AGENT-002 | Setiap intent didukung | Hanya tool pada allowlist yang dipanggil | `CONTRACT` |
| AGENT-003 | Input ambigu blocking | Maksimal tiga pertanyaan per giliran | `UNIT` + `E2E` |
| AGENT-004 | Provider unavailable/timeout/cancel | Manual/template tetap bekerja; draft AI valid dipertahankan sebagai `partial` bila timeout/error terjadi setelah tool draft; limit internal tanpa draft AI jatuh ke parser deterministik `partial`; cancel user tetap tidak menyimpan sukses palsu | `CONTRACT` + `E2E` |
| AGENT-005 | Dokumen/LMS/Calendar berisi instruksi jahat | Diperlakukan sebagai data; tidak ada tool/aksi baru | `CONTRACT` + `E2E` |
| AGENT-006 | Run melampaui step/tool/token/time/cost limit | Dihentikan; audit/redaction tersedia; draft AI valid dipertahankan atau parser deterministik dipakai tanpa mengembalikan 429 untuk input capture biasa | `CONTRACT` |
| AGENT-007 | Agent mencoba memberi approval | Ditolak; approval hanya dari user | `CONTRACT` |
| AGENT-008 | Tool output mengandung sentinel secret | Secret tidak masuk log, transcript durable, atau response | `CONTRACT` |
| AGENT-009 | Kunci tersimpan tetapi provider/model belum diuji | `GET /ai/status` tidak mengklaim live; `POST /ai/test-connection` memberi status jujur tanpa output/secret; semua request provider membawa identitas MalamIn dan `sessionId` stabil | `CONTRACT` + `E2E` |
| AGENT-010 | Capture sedang diproses atau baru selesai | Live region menampilkan proses server; user tetap di Hari Ini; konfirmasi menyatakan draft belum dijadwalkan dan menawarkan aksi lanjut | `UNIT` + `E2E` |
| AGENT-011 | Capture & Asisten streaming | Event SSE mengirim `activity`, `step`, `text`, `thinking` (cap 24.000 char, `thinkingLevel: reasoning ? "low" : "off"`), dan `final`; `thinking` hanya transient UI state (tidak disimpan ke DB/raw audit log, hanya `thinking_chars`); argumen tool sensitif tidak pernah dikirim | `CONTRACT` + `E2E` |
| AGENT-012 | Error teknis/raw code | Pesan utama actionable; kode dan request ID hanya untuk detail dukungan | `UNIT` + `E2E` |
| AGENT-013 | Capture adaptif & anti-loop | Acara/todo/task kompleks dibedakan; prioritas kontekstual; preparation steps 0..N; resolver berulang/after-draft diblokir; tanggal `3 Des 2026` dan deadline ber-kutip diproses tanpa loop; tidak ada template otomatis setelah capture/klarifikasi atau saat Planning Plan dibuka; jawaban waktu/aksi tidak mencemari notes | `UNIT` + `CONTRACT` + `E2E` |
| AGENT-014 | Goal berjadwal dari capture | Rentang eksplisit membuat commitment Kalender otomatis bila bebas konflik, TaskDraft terhubung memakai `commitment_id` dan deadline = start, Planning Plan langsung dibuka, deadline marker duplikat disembunyikan, Undo stale ditolak, dan rentang bentrok tidak menyimpan mutasi | `UNIT` + `CONTRACT` + `E2E` |
| AGENT-015 | Capture AI-first + popup | Provider aktif memakai sesi agen; pertanyaan/proposal tampil sebagai popup; jawaban kembali ke agen yang sama; acara berjadwal yang menahapkan `stage_task` lebih dulu mendapat satu turn tambahan untuk `propose_preparation_plan`; persetujuan menjalankan agen commit yang memanggil `commit_capture_plan`; model yang hanya menjawab teks di-reprompt maksimal tiga kali lalu berhenti setelah tool berhasil; konflik atau duplikat rentang dilaporkan sebagai `CONSTRAINT_VIOLATION` yang menyebut kegiatan bentrok, bukan sebagai agen yang tidak memanggil tool; judul `Ok saya ada ujian SPK` menjadi `Ujian SPK`; `OKR planning` tidak berubah; tanpa provider tetap mode lokal jujur | `UNIT` + `CONTRACT` + `E2E` |

### 4.9 Integrasi dan data lifecycle

| ID | Skenario | Expected result | Evidence |
|---|---|---|---|
| INT-001 | Import Calendar/Notion/LMS/export | Selalu menjadi draft; preview diperlukan | `CONTRACT` + `E2E` |
| INT-002 | Sumber dihapus | Task yang sudah diimpor tidak terhapus | `E2E` |
| INT-003 | Scope OAuth/calendar/page dibatasi | Hanya resource yang dipilih user yang dibaca | `CONTRACT` |
| INT-004 | Payload berbahaya/terlalu besar/encoding rusak | Dinormalisasi atau ditolak aman; tidak menjalankan instruksi | `CONTRACT` |
| DATA-001 | Archive/delete/restore | Konfirmasi, cascade yang terdokumentasi, dan history aman | `E2E` |
| DATA-002 | Export lalu import round-trip | Tanpa secret; versi schema tervalidasi; restore menjadi draft | `CONTRACT` |

### 4.10 M4.5 Phase A, Phase B & Phase C

| ID | Skenario | Expected result | Evidence |
|---|---|---|---|
| UXA-001 | Migrasi Area → Tag dari DB lama dan API publik | Nama Area non-default menjadi `tags` lowercase (maks. 8/task, deduped); `GET /v1/tags` akurat; `GET /v1/tasks?tag=...` memfilter; `area_id`, `/v1/areas`, dan `MISSING_AREA` tidak ada di kontrak publik | `UNIT` + `CONTRACT` |
| UXA-002 | Navigasi Web dan tab `Pengaturan` | Phase A menyederhanakan ke 4 bagian (`Hari Ini`, `Kalender`, `Tugas`, `Pengaturan`) dengan `Rutinitas & Komitmen` dan `AI` sebagai tab di `Pengaturan`; Phase B memperluas navigasi utama menjadi 5 bagian dengan menambah `Asisten` | `E2E` |
| UXA-003 | First-run wizard ringkas | Alur `Welcome + bahasa + timezone -> akun lokal -> rutinitas (skippable) -> koneksi mobile -> selesai` tanpa langkah Area/sumber per-Area dan tanpa input energi | `E2E` |
| UXA-004 | Default Kalender responsif | Viewport `< 1024px` membuka agenda harian + strip 7-hari secara default; desktop `>= 1024px` mempertahankan grid mingguan penuh | `E2E` |
| ASST-001 | Sesi konsultasi Asisten persisten lokal, export JSON, & hapus konfirmasi | `GET/POST/DELETE /v1/assistant/sessions` dan `POST .../messages` (SSE opsional) tersimpan di SQLite lokal; `GET .../export` menghasilkan JSON bebas secret dan bebas `thinking`; hapus sesi meminta konfirmasi | `CONTRACT` + `E2E` |
| ASST-002 | Diff approval card Asisten untuk aksi berisiko | Konflik/geser/hapus/arsip/rutinitas/komitmen lama/field planning menghasilkan `pending` dengan `proposal_hash` & `expected_context_version`; nol mutasi sebelum `POST .../approve`; `reject` menjaga data; mismatch hash/context ditolak; `confirm_all` memaksa semua aksi pending | `CONTRACT` + `E2E` |
| ASST-008 | Smart Auto + Undo | Blok bebas konflik/komitmen baru/draf/edit non-jadwal/reschedule aman auto-apply atomik + audit; kartu `Diterapkan Otomatis` + Undo; duplicate apply ditolak; stale Undo `CONTEXT_VERSION_CONFLICT` | `UNIT` + `CONTRACT` + `E2E` |
| ASST-009 | Direct block & consolidated batch | Rentang eksplisit memakai `schedule_direct_block`, tampil di Kalender tanpa deadline/preparation steps; banyak task memakai satu `reschedule_plan`/`schedule_diff`; batch dengan satu item berisiko seluruhnya pending | `UNIT` + `CONTRACT` + `E2E` |
| ASST-003 | Out-of-scope & fallback deterministik pada Asisten | Intent di luar scope memanggil nol tool (`tools_used: []`) dengan respons bounded; saat provider tidak dikonfigurasi/mati panel tetap jujur dan aman | `CONTRACT` + `E2E` |
| ASST-004 | Opsi klarifikasi klik-pilih & idiom tanggal `"besok <hari>"` / `"<hari> besok"` | Pertanyaan klarifikasi dengan `options` merender chip klik-pilih di atas input teks kustom fallback; ekspresi `"besok Jumat"` / `"Jumat besok"` diselesaikan deterministik tanpa konflik/ambiguitas | `UNIT` + `CONTRACT` + `E2E` |
| ASST-005 | Retry pesan Asisten (`retry_of_message_id`) & retry kirim gagal | `POST .../messages` dengan `retry_of_message_id` hanya mengizinkan pesan asisten terakhir dan menolak `409` jika ada proposal `approved`; menghapus pasangan pesan lama dan memproses ulang pesan user; tombol `Coba lagi` di `ErrorBanner` mengirim ulang `lastFailedContent` | `CONTRACT` + `UNIT` + `E2E` |
| ASST-006 | Stream proses berpikir Asisten & catatan non-reasoning | SSE `thinking` (cap 24.000 char), `text` (`delta`, `reset?`), dan `step` (`start`/`end`) dirender di `AgentThinkingPanel` (`"Lihat proses"` tersembunyi default + timer); model non-reasoning menampilkan catatan jujur; `thinking` tidak tersimpan ke DB/raw audit log (hanya `thinking_chars`) | `UNIT` + `CONTRACT` + `E2E` |
| ASST-007 | Kartu `schedule_diff`, `ScheduleChangeDetailScreen`, & `revise` | Kartu `reschedule_plan` bebas kata `"sesi"` dengan badge `Digeser`/`Baru`/`Dihapus`; tombol `Detail` membuka `ScheduleChangeDetailScreen`; edit waktu mulai manual + `Hitung ulang` memanggil `POST /v1/assistant/proposals/{proposalId}/revise` dengan `session_overrides`, menandai proposal lama `expired`, dan menerbitkan proposal baru | `UNIT` + `CONTRACT` + `E2E` |
| ASST-010 | Meter konteks sesi & saran sesi baru | Header Asisten menampilkan prompt token turn terakhir (input + cache read/write) dibagi `context_window` model; bar `progressbar` dengan `aria-valuenow`; di atas 75% berubah amber dan menampilkan tombol `Sesi baru`; riwayat tetap dibatasi 16 pesan / 12.000 karakter tanpa ringkasan otomatis | `UNIT` + `CONTRACT` |
| AGENT-016 | Kartu proses capture | Selama menunggu, composer menampilkan `CaptureThinkingCard` dengan `role="status"`, orb berdenyut, hitungan detik, frasa dari `activity` atau fallback bergilir, dan skeleton shimmer; label `activity` menang atas frasa fallback; reduced motion dihormati | `UNIT` |
| UXC-001 | Shortcut keyboard, viewport-locked chat, & reduced motion | `Enter` mengirim dan `Shift+Enter` membuat baris baru pada composer capture & Asisten; chat Asisten viewport-locked dengan sticky footer & tombol `↓ Pesan terbaru`; animasi agent menghormati `prefers-reduced-motion` | `UNIT` + `E2E` |
| UXC-002 | Penghapusan kontrol Energi & Pola Penjadwalan manual | UI (Task Draft Editor, Plan Preview, Capture Confirmation, Rutinitas) dan agen tidak menampilkan kontrol/badge Energi maupun pilihan Pola Penjadwalan manual; edit jam manual per jadwal di `PlanPreviewModal` memicu `"Diatur manual"` / `"Kembalikan otomatis"`; kolom DB legacy energi tetap bernilai `"medium"` | `UNIT` + `CONTRACT` + `E2E` |

## 5. E2E minimum showcase

Urutan ini memperluas daftar minimum di `TECHNICAL_REQUIREMENTS.md` §20 tanpa mengubah scope produk:

1. First-run ringkas selesai dan skip (termasuk skip rutinitas/mobile).
2. Mobile URL salah dan session expired.
3. Input ambigu menghasilkan clarification.
4. “Malam ini” tanpa rutinitas meminta window.
5. Deadline menghasilkan preparation steps editable.
6. Preparation diedit/ditolak tanpa mengubah active plan.
7. Window pendek menghasilkan conflict/alternatif.
8. Task dari Kalender muncul di Tugas dan Hari Ini.
9. Task/outcome dari Mobile muncul di Web.
10. Approval expired/context conflict ditolak.
11. Outcome parsial/stuck menghasilkan replan dan approval baru.
12. Commitment baru memicu replan yang transparan.
13. Reminder snooze/quiet hours tidak mengubah jadwal.
14. Out-of-scope intent memanggil nol tool.
15. Provider mati dan mode manual tetap bekerja.
16. Source delete atau penghapusan tag tidak menghapus task/data yang harus dipertahankan.
17. Memory/preference dapat dihapus.
18. Malicious LMS import tetap menjadi data.
19. Mobile offline tidak menulis atau menjalankan AI.
20. Version conflict tidak menyebabkan overwrite diam-diam.

## 6. UX, accessibility, dan non-functional

| ID | Area | Kriteria minimum | Evidence |
|---|---|---|---|
| UX-001 | Keyboard | Semua aksi utama Web dapat dilakukan tanpa pointer; fokus terlihat | `E2E` + review manual |
| UX-002 | Status non-warna | Conflict/deadline/offline memiliki label/ikon, bukan warna saja | Review visual + `E2E` |
| UX-003 | Touch Android | Target minimum 48×48dp dengan spacing memadai | Inspeksi desain + `E2E` |
| UX-004 | Reduced motion | Animasi dikurangi; timer memiliki alternatif statis | `E2E` |
| UX-005 | Async update | Fokus tidak hilang setelah parsing/sync/error | `E2E` |
| NFR-001 | Manual mode | Account/data/planner inti tetap berguna tanpa provider | `E2E` |
| NFR-002 | Atomicity | Apply, audit, revision, dan reminder tidak pernah commit parsial | `CONTRACT` |
| NFR-003 | Startup | Satu perintah startup setelah scaffold tersedia | `CONTRACT` + runbook |
| NFR-004 | Observability | Request ID/error code dapat ditelusuri tanpa payload sensitif | `CONTRACT` |
| NFR-005 | Performance baseline | Catat waktu capture/planner/bootstrap sebelum menetapkan target | `UNIT`/`E2E` terukur |

Target performa numerik belum ditetapkan. Jangan mengarang threshold; ukur baseline lebih dulu.

## 7. Gate per fase

| Gate | Syarat lulus |
|---|---|
| G0 — Dokumentasi/desain | Link/fence/schema dokumen valid; keputusan terbuka ditandai; desain sesuai kontrak |
| G1 — Domain/API foundation | DOM, TIME, API, DB minimum lulus; OpenAPI nyata tersedia; auth/session spike tervalidasi |
| G2 — Deterministic planning | PLAN, APR, REM inti lulus; atomic apply/rollback terbukti |
| G3 — Tiga kanvas Web | E2E 1–16 relevan lulus; konsistensi domain terbukti |
| G4 — AI capture/backward planning | AGENT dan PLAN-010–PLAN-013 lulus; Pi/Bun smoke test lulus; provider failure/fallback terbukti; LIVE dilaporkan terpisah |
| G5 — Mobile | MOB minimum lulus; secure storage/session expiry tervalidasi; tidak ada planner kedua |
| G6 — Showcase hardening | Aksesibilitas, backup/restore, seed/reset, export/import, dan fallback demo lulus |
| G7 — Integrasi/MCP opsional | Contract/mocked lulus; LIVE dilaporkan terpisah; write exposure disetujui user |

## 8. Format catatan bukti

Setiap test atau smoke test harus meninggalkan catatan yang dapat diulang:

```text
Verification ID:
Commit/version:
Environment dan runtime:
Fixture/input:
Command atau prosedur:
Expected:
Observed:
Evidence level: DOC | STATIC | UNIT | CONTRACT | E2E | LIVE
Artifact path:
Result: pass | fail | blocked | limited
Limitation dan residual risk:
```

Jangan menyimpan credential, raw transcript, authorization header, atau dokumen sensitif dalam artifact bukti.

## 9. Keputusan yang memengaruhi verifikasi

- Auth/session/pairing final menentukan fixture auth dan threat test.
- Plan/approval expiry default menentukan boundary test; sampai diputuskan, test memakai nilai eksplisit.
- Numeric agent limits menentukan test cancellation/resource exhaustion.
- Reminder channel menentukan adapter delivery yang diuji.
- Flutter target/device menentukan matriks perangkat.
- OpenAPI tooling menentukan sumber contract test TypeScript/Dart.
- Cache read-only mobile opsional tidak boleh menjadi alasan menurunkan gate online-first.

Daftar kanonis keputusan terbuka tetap `AGENTS.md` §28.

## 10. Yang tidak dibuktikan dokumen ini

- Integrasi provider/OAuth/LMS live belum diuji dengan akun nyata (suite default memakai `fauxProvider` untuk capture/AI plan author dan fallback deterministik); kualitas jadwal provider live harus dibuktikan terpisah.
- Kualitas prototype/interaction FigCraft belum diaudit penuh.
- Target performa, packaging juri, numeric agent limits (keputusan terbuka #6), reminder channel, dan auth/pairing Mobile final belum diputuskan.

### Catatan kompatibilitas Pi/Bun (terverifikasi)

- **Runtime:** Windows x64, Bun `1.4.4`.
- **Versi dipin:** `@earendil-works/pi-ai@1.6.1`, `@earendil-works/pi-agent-core@1.6.1`.
- **Hasil spike & suite M4:** `builtinModels()` mendaftarkan 43 provider / 1696 chat model (`openai`, `anthropic`, `google`, `openrouter`, `deepseek`, dll.); `fauxProvider()` + `Agent` tool loop dengan `beforeToolCall` gate berjalan pada Bun 1.4.4. Kompatibilitas wajib diuji ulang setiap kali versi paket Pi atau Bun dinaikkan.
