# MalamIn — Operations, Deployment & Demo Runbook

- **Status:** M1–M5 backend + Web implemented and locally verified; Mobile/Flutter M6 next; public single-tenant self-host documented
- **Tanggal:** 29 November 2026
- **Acuan:** [TECH_STACK.md](TECH_STACK.md), [TECHNICAL_REQUIREMENTS.md](TECHNICAL_REQUIREMENTS.md), [ROADMAP.md](ROADMAP.md), [SELF_HOSTING.md](SELF_HOSTING.md), [DOCKER.md](DOCKER.md), [SECURITY_REVIEW.md](SECURITY_REVIEW.md)
- **Audience:** operator lokal, developer, dan penyelenggara demo

Dokumen ini terpisah dari first-run user. First-run menjelaskan penggunaan aplikasi; dokumen ini menjelaskan cara menjalankan, memelihara, memulihkan, dan menyiapkan demo. Implementasi M1–M4 sudah tersedia untuk Fastify, `bun:sqlite`, domain core, Pi/BYOK, dan React/Vite PWA; itu bukan bukti bahwa operasi produksi, integrasi live, atau seluruh fase berikutnya sudah siap. Bagian perintah di bawah hanya mencantumkan entry point yang benar-benar tersedia; path database dan perilaku runtime yang belum dikunci tidak dikarang.

## 1. Target operasional MVP

- Satu akun lokal dan satu server lokal untuk Web + Mobile Android.
- Backend Bun 1.4.x + Fastify + `bun:sqlite`; client tidak mengakses database langsung.
- Windows/Linux lokal atau LAN pribadi. Public **single-tenant self-host** didukung melalui TLS reverse proxy; SaaS multi-tenant tetap di luar scope. Ikuti [SELF_HOSTING.md](SELF_HOSTING.md).
- Provider AI bersifat opt-in BYOK; manual planning dan deterministic planner tetap bekerja tanpa provider.
- Operasi normal tidak memerlukan cloud login.
- Data demo harus terpisah dari data user dan dapat direset tanpa menyentuh akun lokal.

## 2. Komponen runtime

| Komponen | Tanggung jawab | State/data |
|---|---|---|
| Web PWA | Setup, planning lengkap, preview/approval, admin | Session browser; tidak menyimpan BYOK key |
| Local API | Auth/session, validation, domain commands, OpenAPI | SQLite melalui repository |
| TypeScript core | Time resolver, validator jadwal, deterministic fallback, approval, reminder derivation | Pure logic; tidak memanggil LLM |
| SQLite | Persistence dan transaksi | File data lokal + WAL |
| Agent adapter | Ekstraksi/proposal/explanation dengan narrow tools | Opt-in; bukan sandbox |
| Mobile Android | Capture online, agenda, focus, outcome, reminder | Secure session; tanpa BYOK key atau scheduler kedua |

## 3. Install, start, stop

Scaffold memakai Bun **1.4.4** sesuai `packageManager` di root. Jalankan script berikut dari root workspace; jangan menganggap script lama atau contoh CLI di dokumen lain sebagai perintah yang tersedia.

| Perintah root | Fungsi | Status/default |
|---|---|---|
| `bun run typecheck` | Pemeriksaan TypeScript tanpa emit | Tersedia pada scaffold |
| `bun run test` | Menjalankan test suite | Tersedia; baseline angka di [`TESTING_GUIDELINES.md`](../TESTING_GUIDELINES.md) |
| `bun run build` | Build `packages/core`, `apps/server`, dan `apps/web` | Tersedia pada scaffold |
| `bun run check` | Menjalankan `typecheck`, lalu `test`, lalu `build` | Tersedia pada scaffold |
| `bun run dev:server` | Menjalankan API Fastify | Bind `0.0.0.0:3040`; akses lewat IP LAN host |
| `bun run dev:web` | Menjalankan Web React/Vite | Bind `0.0.0.0:5173`; akses lewat IP LAN host |

Untuk development lokal, jalankan `dev:server` dan `dev:web` di terminal terpisah. Keduanya bind ke `0.0.0.0` agar dapat diakses dari perangkat lain di LAN pribadi melalui IP interface host, misalnya `http://192.168.1.20:5173`. Server hanya menerima Host/Origin loopback atau IP interface host. Untuk public deployment, jangan ekspos port ini langsung; gunakan TLS reverse proxy dan [SELF_HOSTING.md](SELF_HOSTING.md).

Belum ada root script khusus start/stop production atau operasi Mobile. Hentikan proses development melalui terminal/prosesnya masing-masing; jangan mengarang perintah untuk operasi yang belum tersedia. `openDatabase()` menjalankan migration SQL terurut dan tabel `schema_migrations` secara otomatis saat database dibuka. Path data, backup, dan restore tetap mengikuti §4–§6.

Root script `bun run generate:api` sudah siap: script mengekspor OpenAPI 3.1 ke `apps/server/openapi.json` dan membangkitkan tipe client TypeScript Web. Generation Dart menunggu scope Mobile.

Startup dan migration diuji pada database sementara, termasuk transaksi dan rollback. Build server menyalin direktori migration SQL ke `dist/migrations`; kegagalan migration harus menghasilkan exit nonzero dan tidak boleh menerima traffic dengan schema parsial.

## 4. Konfigurasi dan data directory

Konfigurasi minimum yang harus dikunci saat implementasi:

| Kategori | Nilai yang harus diketahui operator |
|---|---|
| Bind | Development/LAN: `0.0.0.0`; public: API `127.0.0.1` di belakang Caddy/Nginx |
| Public URL | `MALAMIN_PUBLIC_ORIGIN`, mis. `https://malamin.example.com` |
| Host/Origin | `MALAMIN_ALLOWED_HOSTS`, `MALAMIN_ALLOWED_ORIGINS`; wildcard ditolak |
| Proxy | Default `MALAMIN_TRUST_PROXY=127.0.0.1,::1`; isi CIDR proxy untuk NPM/Docker; jangan `true` pada API yang langsung terekspos |
| Data | Path SQLite (`MALAMIN_DB_PATH`, default `malamin.sqlite`), WAL/SHM, backup, dan migration; permission `0600`/`0700`; container memakai `/data` |
| Docker | Image API+Web, Compose, port loopback `3040`, volume `/data`; lihat [DOCKER.md](DOCKER.md) |
| Logs | Path, level, rotasi, dan redaction |
| Timezone | Default profile dan IANA timezone |
| Security | Session expiry, pairing expiry, credential store, `MALAMIN_SECURE_COOKIES` |
| BYOK | `MALAMIN_MASTER_KEY` untuk Linux/container; DPAPI default Windows |
| API docs | `MALAMIN_ENABLE_API_DOCS=false` di production |
| Provider | Status BYOK tanpa pernah mencetak secret |

Aturan:

- Jangan menaruh database, kredensial, token, atau log sensitif di source control.
- Jangan mengekspos API langsung ke internet. Public deployment wajib lewat TLS reverse proxy; lihat [SELF_HOSTING.md](SELF_HOSTING.md).
- Binding LAN harus terlihat jelas bagi operator. Cookie Web HTTP-only; pada HTTPS public, aktifkan `MALAMIN_SECURE_COOKIES` agar atribut `Secure` ditambahkan. Jangan memakai LAN HTTP untuk data sensitif.
- UI hanya menerima status credential/provider, bukan secret.
- Public deployment wajib mengikuti checklist [SELF_HOSTING.md](SELF_HOSTING.md) dan temuan [SECURITY_REVIEW.md](SECURITY_REVIEW.md).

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

- minimal satu kegiatan akademik showcase dan satu kegiatan universal non-akademik;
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
- plan author/validator/approval/apply audit sesuai `TECHNICAL_REQUIREMENTS.md`;
- reminder delivery status;
- error code tanpa payload sensitif.

Dilarang dicatat:

- API key, password, PIN, token, cookie, authorization header;
- raw transcript atau dokumen sensitif lengkap;
- credential store content;
- payload LMS/browser yang belum diredaksi.

Health/readiness harus memeriksa proses dan database, bukan mengklaim provider AI sehat. Tanpa provider, Quick Prompt/Chat mengembalikan error terarah ke Pengaturan → AI; Planning Plan mode `auto` dapat memakai planner deterministik dengan asumsi eksplisit.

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
| `PROVIDER_UNAVAILABLE` | BYOK/key/network/provider | Gunakan mode deterministik/manual; mode `auto` menampilkan fallback + asumsi; jangan cetak secret |
| `STORAGE_FAILURE` | Disk, permission, lock, transaksi | Hentikan write; periksa log; rollback; jangan tampilkan sukses |
| Apply ditolak | Hash/context/expiry/constraint berubah | Muat ulang preview dan minta approval baru |
| Reminder tidak terkirim | Channel, quiet hours, retry exhausted | Periksa status reminder; kegagalan tidak menyelesaikan Task |
| MCP/Pi gagal pada Bun | Versi paket/stdio | Jalankan smoke test; tanpa provider tampilkan error terarah, jangan mengklaim sukses |

## 11. Status verifikasi M1–M5 + public hardening

Verifikasi lokal terakhir tercatat sebagai M1–M5 backend/Web delivered dan public deployment hardening tersedia. Baseline angka lengkap (73 file, 478 Vitest, 9 test E2E × 2 project + setup) ada di [`TESTING_GUIDELINES.md`](../TESTING_GUIDELINES.md); `typecheck`, `test`, `build`, dan `test:e2e` adalah gerbang yang harus dijalankan ulang sebelum mengklaim hasil baru.

Fastify, SQLite migration/WAL/foreign key/transaksi/rollback, OpenAPI 3.1, auth/session/pairing, Unified Agent Harness + validator, approval/reminder, tiga kanvas, BYOK DPAPI/master key, host/origin allowlist, Secure cookie, security header, dan Swagger dev-only diuji pada alur lokal. Pi terverifikasi pada Bun 1.4.4 dengan `pi-ai@1.6.1` + `pi-agent-core@1.6.1`.

Masih pending sebelum showcase final:

- Android/Flutter serta uji pairing QR end-to-end dari Mobile.
- Uji deployment public nyata (Caddy + TLS + domain) dan backup/restore pada server bersih.
- MCP, live Calendar/Notion, LMS/browser, serta provider AI dengan akun nyata.
- Lisensi open-source final.

Setiap hasil baru harus dicatat sebagai bukti lokal, mocked, atau live. Jangan mengklaim integrasi live, perilaku provider, atau full showcase verification sebelum diuji.

## 12. Keputusan operasional yang masih terbuka

- Android/Flutter: secure storage, state management, dan target perangkat/emulator; endpoint QR pairing server sudah ada.
- Provider AI yang akan diuji live dengan akun nyata; katalog model dinamis dan default kosong sudah diputuskan.
- Kompatibilitas MCP stdio Windows dan pemilihan paket/versi final.
- Target integrasi live pertama dan target LMS/browser.
- Reminder channel dan agresivitas.
- Packaging aplikasi untuk juri, platform Mobile, format artefak, dan uji mesin bersih.
- Retention transcript/session/audit.
- Jadwal backup/restore, rotasi log, dan redaksi; mekanisme migration otomatis sudah tersedia.
- Cache read-only mobile pasca-MVP dan dukungan iOS/Dark Mode.
- Lisensi open-source final.

Keputusan-keputusan tersebut tetap deferred sampai ada implementasi dan bukti yang relevan. Status ini mengikuti [AGENTS.md](../AGENTS.md) §28 dan tidak diputuskan oleh runbook ini.
