# MalamIn — Operations, Deployment & Demo Runbook

- **Status:** scaffold M1 tersedia; implementasi backend M1 masih berjalan dan verifikasi runtime penuh belum selesai
- **Tanggal:** 25 November 2026
- **Acuan:** [TECH_STACK.md](TECH_STACK.md), [TECHNICAL_REQUIREMENTS.md](TECHNICAL_REQUIREMENTS.md), [ROADMAP.md](ROADMAP.md)
- **Audience:** operator lokal, developer, dan penyelenggara demo

Dokumen ini terpisah dari first-run user. First-run menjelaskan penggunaan aplikasi; dokumen ini menjelaskan cara menjalankan, memelihara, memulihkan, dan menyiapkan demo. Saat ini sudah ada scaffold TypeScript dengan Fastify, `bun:sqlite`, serta React/Vite PWA, tetapi itu bukan bukti bahwa seluruh alur M1 atau operasi produksi sudah siap. Bagian perintah di bawah hanya mencantumkan entry point yang benar-benar tersedia; perintah, path database, dan perilaku runtime yang belum dikunci tidak dikarang.

## 1. Target operasional MVP

- Satu akun lokal dan satu server lokal untuk Web + Mobile Android.
- Backend Bun 1.4.x + Fastify + `bun:sqlite`; client tidak mengakses database langsung.
- Windows/Linux lokal atau LAN pribadi. Remote exposure dan SaaS multi-tenant bukan scope MVP.
- Provider AI bersifat opt-in BYOK; manual planning dan deterministic planner tetap bekerja tanpa provider.
- Operasi normal tidak memerlukan cloud login.
- Data demo harus terpisah dari data user dan dapat direset tanpa menyentuh akun lokal.

## 2. Komponen runtime

| Komponen | Tanggung jawab | State/data |
|---|---|---|
| Web PWA | Setup, planning lengkap, preview/approval, admin | Session browser; tidak menyimpan BYOK key |
| Local API | Auth/session, validation, domain commands, OpenAPI | SQLite melalui repository |
| TypeScript core | Time resolver, planner, approval, reminder derivation | Pure logic; tidak memanggil LLM |
| SQLite | Persistence dan transaksi | File data lokal + WAL |
| Agent adapter | Ekstraksi/proposal/explanation dengan narrow tools | Opt-in; bukan sandbox |
| Mobile Android | Capture online, agenda, focus, outcome, reminder | Secure session; tanpa BYOK key atau scheduler kedua |

## 3. Install, start, stop

Scaffold memakai Bun **1.4.4** sesuai `packageManager` di root. Jalankan script berikut dari root workspace; jangan menganggap script lama atau contoh CLI di dokumen lain sebagai perintah yang tersedia.

| Perintah root | Fungsi | Status/default |
|---|---|---|
| `bun run typecheck` | Pemeriksaan TypeScript tanpa emit | Tersedia pada scaffold |
| `bun run test` | Menjalankan test suite | Tersedia pada scaffold; baseline hanya 5 test |
| `bun run build` | Build `packages/core`, `apps/server`, dan `apps/web` | Tersedia pada scaffold |
| `bun run check` | Menjalankan `typecheck`, lalu `test`, lalu `build` | Tersedia pada scaffold |
| `bun run dev:server` | Menjalankan API Fastify | Default `http://127.0.0.1:3040` |
| `bun run dev:web` | Menjalankan Web React/Vite | Default `http://127.0.0.1:5173` |

Untuk development lokal, jalankan `dev:server` dan `dev:web` di terminal terpisah. Default bind API dan Web adalah `127.0.0.1` (loopback); jangan mengubahnya menjadi `0.0.0.0` atau mengekspos server ke internet tanpa keputusan operasional yang eksplisit. URL API yang dipakai client harus sesuai host/port server yang benar-benar dijalankan.

Belum ada root script untuk start production/local, stop, Mobile, atau inisialisasi/migration database. Hentikan proses development melalui terminal/prosesnya masing-masing; jangan mengarang perintah untuk operasi yang belum tersedia. Path data, migration, backup, dan restore tetap mengikuti keputusan pada §4–§6.

Root script `bun run generate:api` sudah terdaftar, tetapi **belum siap dijalankan**: export OpenAPI backend masih pending sampai `apps/server/src/export-openapi.ts` diimplementasikan. Setelah itu tersedia, script akan mengekspor OpenAPI dan menjalankan generator client Web; generation Dart menunggu scope Mobile.

Kontrak startup/migration harus tetap diverifikasi pada implementasi backend: kegagalan harus menghasilkan exit code nonzero dan tidak boleh menerima traffic dengan schema parsial.

## 4. Konfigurasi dan data directory

Konfigurasi minimum yang harus dikunci saat implementasi:

| Kategori | Nilai yang harus diketahui operator |
|---|---|
| Bind | Host dan port API; default aman hanya loopback/LAN pribadi |
| Public URL | URL yang dipakai Web/Mobile, termasuk skema dan port |
| Data | Path SQLite, WAL/SHM, backup, dan migration |
| Logs | Path, level, rotasi, dan redaction |
| Timezone | Default profile dan IANA timezone |
| Security | Session expiry, pairing expiry, credential store |
| Provider | Status BYOK tanpa pernah mencetak secret |

Aturan:

- Jangan menaruh database, kredensial, token, atau log sensitif di source control.
- Jangan mengekspos server ke internet sebagai bagian MVP.
- Binding host harus terlihat jelas bagi operator; jangan diam-diam mengubah loopback menjadi `0.0.0.0`.
- UI hanya menerima status credential/provider, bukan secret.

## 5. Backup dan restore

Backup minimum:

1. Hentikan write atau gunakan mekanisme SQLite backup yang konsisten; jangan menyalin file database aktif secara mentah saat ada transaksi.
2. Simpan database beserta versi schema/migration.
3. Sertakan manifest versi aplikasi, waktu backup, dan checksum.
4. Jangan menyertakan kredensial, token, cookie, provider key, atau transcript mentah.
5. Uji backup dengan restore ke data directory sementara.

Restore:

1. Hentikan server.
2. Cadangkan data saat ini sebelum menimpa.
3. Pulihkan database dan verifikasi schema/versi.
4. Jalankan migration hanya bila didukung dan tercatat.
5. Buka aplikasi, periksa account/areas/tasks/active revision, lalu aktifkan server.
6. Jika validasi gagal, kembalikan cadangan sebelumnya; jangan menampilkan sukses separuh.

Import/export data user mengikuti kontrak domain; backup operasional tidak otomatis mengembalikan secret.

## 6. Update, migration, dan rollback

- Pin versi Bun dan dependency saat scaffold.
- Setiap migration memiliki versi monotonik, dapat dijalankan ulang secara aman, dan diuji pada salinan data.
- Migration berjalan sebelum server menerima traffic.
- Kegagalan migration menghentikan startup; server tidak berjalan dengan schema parsial.
- Rollback aplikasi harus kompatibel dengan schema atau memiliki migration turun yang teruji.
- Jangan menghapus histori PlanRevision/audit hanya untuk menyederhanakan update.

## 7. Demo seed dan reset

Demo harus memakai dummy data:

- minimal satu Area akademik showcase dan satu Area universal non-akademik;
- task sederhana, task berdeadline, commitment tetap, availability, dan quiet hours;
- satu PlanDraft dengan konflik/alternatif;
- satu approved PlanRevision dengan sesi dan reminder;
- outcome parsial/stuck untuk menunjukkan replan;
- provider unavailable dan out-of-scope response;
- mobile state online, offline, session expired, dan sync failed.

Reset demo:

1. Minta konfirmasi eksplisit dan tampilkan cakupan data yang akan dihapus.
2. Hentikan proses demo atau masuki maintenance mode.
3. Hapus hanya namespace/database demo yang ditandai.
4. Jalankan seed yang idempotent.
5. Verifikasi jumlah data, active revision, dan tidak adanya secret.
6. Kembalikan server dan catat reset di audit operasional.

Jangan pernah mencampur dummy data dengan data user nyata atau memakai kredensial asli dalam screenshot/fixture.

## 8. Packaging untuk juri

Checklist packaging yang belum final:

- build Web dan APK Android dari commit/versi yang sama;
- sertakan README penggunaan singkat, kebutuhan runtime, dan cara start;
- sertakan demo seed/reset;
- pastikan tidak ada `.env`, database user, token, API key, password, atau log sensitif;
- uji pada mesin bersih dan perangkat Android target;
- siapkan fallback manual/deterministic bila provider mati;
- cantumkan versi aplikasi dan checksum artefak;
- dokumentasikan fitur yang mock dan fitur yang live secara terpisah.

Platform dan format packaging final untuk juri masih terbuka.

## 9. Monitoring dan log

Minimum log operasional:

- startup/shutdown, bind address, versi runtime/schema;
- request ID, route, status, durasi;
- migration/backup/restore;
- planner/approval/apply audit sesuai `TECHNICAL_REQUIREMENTS.md`;
- reminder delivery status;
- error code tanpa payload sensitif.

Dilarang dicatat:

- API key, password, PIN, token, cookie, authorization header;
- raw transcript atau dokumen sensitif lengkap;
- credential store content;
- payload LMS/browser yang belum diredaksi.

Health/readiness harus memeriksa proses dan database, bukan mengklaim provider AI sehat. Provider unavailable tidak boleh membuat manual planner gagal.

## 10. Troubleshooting

| Gejala | Pemeriksaan | Aksi |
|---|---|---|
| Web tidak bisa membuka API | Host/port, proses, firewall, URL yang disimpan Mobile | Perbaiki bind/URL; jangan mematikan firewall secara membabi buta |
| Port conflict | Proses lain memakai port | Pilih port yang dikonfigurasi dan update URL client |
| Mobile `NEEDS_SERVER_URL` | URL kosong/tidak valid | Pair ulang via QR atau URL + PIN |
| Mobile `CHECKING_CONNECTION` terus | Server mati/LAN berbeda/firewall | Periksa server dan jaringan lokal |
| `AUTHORIZATION_REQUIRED` / `PAIRING_PENDING` | Session/pairing belum selesai | Selesaikan pairing dari Web atau minta session baru |
| `SESSION_EXPIRED` | Token kedaluwarsa/revoked | Login/pair ulang; jangan mengaktifkan write offline |
| `SYNC_FAILED` / `SYNC_CONFLICT` | Versi server berubah atau response hilang | Refresh; retry dengan idempotency/version yang sama |
| `OFFLINE` | Tidak ada koneksi server | AI dan semua write nonaktif; cache read-only hanya bila fitur opsional aktif |
| `PROVIDER_UNAVAILABLE` | BYOK/key/network/provider | Gunakan manual/template; jangan cetak secret |
| `STORAGE_FAILURE` | Disk, permission, lock, transaksi | Hentikan write; periksa log; rollback; jangan tampilkan sukses |
| Apply ditolak | Hash/context/expiry/constraint berubah | Muat ulang preview dan minta approval baru |
| Reminder tidak terkirim | Channel, quiet hours, retry exhausted | Periksa status reminder; kegagalan tidak menyelesaikan Task |
| MCP/Pi gagal pada Bun | Versi paket/stdio | Jalankan smoke test; manual/deterministic mode tetap berjalan |

## 11. Status smoke test M1

Baseline Git dan smoke scaffold lulus sebelum implementasi worker M1. Ini adalah bukti scaffold, bukan verifikasi seluruh fitur M1:

- Fastify `inject()` lulus pada Bun 1.4.4;
- `typecheck` lulus;
- test suite lulus dengan 5 test scaffold;
- build core, server, dan Web lulus.

Masih pending dan wajib diuji sebelum M1 dinyatakan selesai:

- transaksi/rollback/WAL `bun:sqlite` pada alur repository nyata;
- server nyata pada Bun 1.4.4, termasuk startup, bind, shutdown, dan kegagalan startup/migration;
- OpenAPI generation setelah `apps/server/src/export-openapi.ts` tersedia, termasuk konsumsi client Web;
- migration dan backup/restore pada database contoh;
- full M1 gates dan alur domain end-to-end sesuai requirement, bukan hanya test scaffold.

Smoke test yang keputusan implementasinya ditunda:

- MCP stdio Windows melalui `child_process`;
- `pi-ai` dan `pi-agent-core`, termasuk pengujian provider live;
- Android secure storage dan session expiry;
- integrasi LMS/browser live;
- packaging pada mesin bersih dan perangkat Android target.

Setiap hasil baru harus dicatat sebagai bukti lokal, mocked, atau live. Jangan mengklaim integrasi live, perilaku database, atau full M1 verification sebelum diuji; hasil baseline di atas tidak menggantikan verifikasi implementasi worker.

## 12. Keputusan operasional yang masih terbuka

- Mekanisme auth/session/pairing final dan credential store.
- Implementasi Mobile Android, perintah operasionalnya, secure storage, serta target perangkat/emulator.
- Provider/model BYOK default, waktu onboarding BYOK, dan hasil smoke `pi-ai`/`pi-agent-core`.
- Kompatibilitas MCP stdio Windows dan pemilihan paket/versi final.
- Target integrasi live pertama dan target LMS/browser.
- Reminder channel dan agresivitas.
- Packaging aplikasi untuk juri, platform Mobile, format artefak, dan uji mesin bersih.
- Retention transcript/session/audit.
- Path database, mekanisme migration/backup/restore final, rotasi log, dan redaksi.
- Cache read-only mobile pasca-MVP dan dukungan iOS/Dark Mode.

Keputusan-keputusan tersebut tetap deferred sampai ada implementasi dan bukti yang relevan. Status ini mengikuti [AGENTS.md](../AGENTS.md) §28 dan tidak diputuskan oleh runbook ini.
