# TESTING_GUIDELINES

Aturan test dan verifikasi MalamIn. Dokumen ini adalah **satu-satunya sumber baseline angka test**; dokumen lain merujuk ke sini alih-alih menyalin angka. Aturan kerja umum tetap di [AGENTS.md](AGENTS.md); peta arsitektur di [SYSTEM_MAP.md](SYSTEM_MAP.md).

## 1. Checkpoint baseline

Diukur pada 15 Desember 2026, Bun 1.4.4, branch `feat/jellyfin-onboarding-live-byok`:

| Pemeriksaan | Hasil |
|---|---|
| File test Vitest | **79 file** |
| Test Vitest | **535 lulus** |
| Typecheck + build | lulus |
| E2E Playwright | **9 test**, dijalankan **19 kali** (9 × 2 project desktop/mobile + 1 setup auth) — terakhir sebelum checkpoint ini, belum dijalankan ulang |
| `bun run check:fast` (warm) | **±8 detik** (typecheck incremental + 108 test core; diukur 7,82 dtk pada 2026-12-15) |

Angka di atas adalah checkpoint, bukan jaminan abadi. Bila suite berubah, perbarui tabel ini dan jangan menyebar angka baru ke dokumen lain. Jangan mengklaim angka yang belum benar-benar dijalankan.

## 2. Perintah lokal

Semua script JavaScript/TypeScript dijalankan dengan Bun (bukan Node melalui shebang).

```sh
bun install                 # sekali per perubahan lockfile
bun run check:fast          # typecheck + test core (loop cepat)
bun run check               # typecheck + seluruh Vitest + build (gerbang utama)
bun run test:e2e            # Playwright Web desktop + mobile
```

Perintah satuan:

```sh
bun run typecheck
bun run test                # seluruh Vitest
bun run test:fast           # hanya packages/core/tests
bun run build               # core -> server -> web
bun run generate:api        # regenerate openapi.json + tipe client Web
```

`check:fast` = `typecheck` + `test:fast`. `check` = `typecheck` + `test` + `build`. `test:e2e` memerlukan browser Playwright terpasang dan menjalankan server API/Web sendiri dengan database sementara (lihat `playwright.config.ts`).

## 3. CI

`.github/workflows/ci.yml` berjalan pada push ke `main` dan setiap pull request:

1. checkout,
2. Bun 1.4.4,
3. cache install Bun,
4. `bun install --frozen-lockfile`,
5. `bun run check` (gerbang yang sama dengan lokal: typecheck + seluruh Vitest + build, dengan test di runtime Bun).

E2E tidak dijalankan di CI karena membutuhkan browser dan dua server; jalankan lokal sebelum mengubah alur Web. `docker.yml` hanya untuk rilis tag/manual.

## 4. Lapisan test

| Lapisan | Tool | Fokus |
|---|---|---|
| Unit domain | Vitest (`packages/core/tests/`) | Waktu/DST/cross-midnight, planner (konflik, commitment, deadline, durasi, jeda), distribusi sesi, reminder, parameter model. |
| Contract server | Vitest (`apps/server/tests/`) | REST/OpenAPI, auth/session/pairing, tool input/output, error shape, approval/hash/context version, SSE, redaksi secret, idempotency, transaksi SQLite. |
| Web component | Vitest (`apps/web/tests/`) | Render komponen via Testing Library + happy-dom, state, aksesibilitas, interaksi, tiga kartu hybrid. |
| E2E Web | Playwright (`e2e/*.spec.ts`) | First-run, tiga kanvas konsisten, plan preview → approval, focus/outcome/replan, capture tanpa provider, Asisten, BYOK settings roundtrip, session reload. Desktop + mobile. |

## 5. Larangan

Jangan commit:

- **`.skip` / `.only` / `test.todo`** yang menggantikan test. Test yang belum siap diperbaiki atau dihapus, bukan dibisukan.
- **Agent-trap test**: test yang hanya memeriksa apa yang disuruh ke test double atau memastikan agent "memanggil tool yang tadi kita script", tanpa memeriksa hasil yang terlihat konsumen. Test harus gagal bila perilaku nyata rusak.
- **Assertion CSS literal**: jangan mengunci nama class Tailwind, warna hex, atau style inline. Periksa role ARIA, accessible name, teks, state, dan perilaku.
- **Mock-echo test**: jangan menguji bahwa mock mengembalikan yang tadi dikonfigurasi. Uji output domain/HTTP yang dihasilkan dari respons itu.
- **Panggilan provider nyata** di suite default; BYOK selalu memakai faux provider.
- **`sleep` / timing assertion rapuh**: pakai clock yang diinjeksi atau fake timer.
- **Secret nyata** di fixture, snapshot, screenshot, atau output test.
- Test yang bergantung urutan, meninggalkan file/temp dir, atau hanya lulus saat dijalankan sendirian.

Test baru hanya dibuat saat diminta atau untuk edge case yang relevan, dan harus menangkap bug yang plausibel terlihat oleh konsumen, deterministik, terisolasi, serta aman dijalankan bersama seluruh suite.

## 6. Pola faux model Unified Harness

Gunakan `apps/server/tests/helpers/faux.ts` → `createFauxRuntime(credentialsDir, options)`:

- Membuat `EncryptedCredentialStore` dengan `TEST_MASTER_KEY` (dari `apps/server/tests/support`), `fauxProvider` dari `@earendil-works/pi-ai`, dan katalog `builtinModels()` yang ditambah provider faux.
- Model default: `faux-chat-1` (non-reasoning, context window 32.000) dan `faux-reason-1` (reasoning, 32.000). `tokensPerSecond` default 100.000 agar stream cepat dan deterministik.
- Script respons faux per giliran (teks, tool call `ask_user`, `proposal_strategy_plan`, `upsert_event`, dan seterusnya) lalu periksa efek yang tersimpan: status session, proposal, receipt, jadwal, SSE yang terkirim.
- Untuk route test, buka app dengan `useTestApp()` dari `apps/server/tests/helpers/app.ts` (membuka `createTestApp` disposable dan menutupnya otomatis di `afterEach`).

Jangan menguji strict BYOK dengan provider sungguhan: kasus `PROVIDER_NOT_CONFIGURED` cukup dibuat dengan runtime tanpa kredensial/model.

## 7. Helper bersama

| Path | Isi |
|---|---|
| `apps/server/tests/helpers/app.ts` | `useTestApp()`: buka/tutup app test per spec. |
| `apps/server/tests/helpers/faux.ts` | `createFauxRuntime()`: kredensial + katalog + faux provider. |
| `apps/server/tests/support.ts` | `TEST_MASTER_KEY`, builder app/DB sementara. |
| `apps/web/tests/helpers/hooks.ts` | `createHookHarness()` / `resetHookHarness()` untuk memanggil komponen React sebagai fungsi tanpa DOM. |
| `e2e/helpers.ts` | `signInOrRegister`, `openApp`, `navigateTo`, label navigasi, path auth state. |
| `e2e/auth.setup.ts` | Setup project Playwright: daftar/login sekali, simpan `storageState`. |

Jangan menduplikasi helper ini di spec; perluas helper bersama bila pola baru dibutuhkan.

## 8. Pola E2E

- Satu akun lokal per run; isolasi dari data unik per test dan database sementara per run (`playwright.config.ts` tidak mewarisi `MALAMIN_DB_PATH` developer).
- Project `setup` menyimpan session, lalu `desktop` (1440×900) dan `mobile` (390×844) memakai `storageState` yang sama.
- `fullyParallel: false`, `workers: 1`, retries 0. Screenshot disimpan hanya lewat helper yang sudah ada.
- Gunakan locator semantik (`getByRole`, `getByLabel`, `getByText`) dan tunggu state sinkron; jangan menambah `waitForTimeout`.

## 9. Mengukur durasi

- Ukur hanya pada run **warm** untuk `check:fast`; run cold lebih lama karena typecheck penuh. Sebutkan command, environment, dan tanggal saat melaporkan angka.
- Gunakan `time` (bash) atau `Measure-Command` (PowerShell); jangan menebak atau membulatkan diam-diam.
- Jangan menaruh batas waktu/angka durasi ke assertion test atau dokumentasi sebagai janji; performance test bukan bagian suite default.
- Angka checkpoint hanya diperbarui di §1.

## 10. Definition of done

### Perubahan dokumentasi

- Dokumen dibuat/diperbarui dan konsisten dengan dokumen lain.
- Setiap link markdown relatif menunjuk file yang ada.
- Code fence seimbang, heading dan struktur valid.
- Angka test cocok dengan §1 atau cukup merujuk ke dokumen ini.
- Tidak ada klaim implementasi/test yang belum dijalankan; integrasi live tidak diklaim dari mock.
- Tidak ada file non-dokumentasi berubah tanpa izin.

### Perubahan kode/fitur

- Acceptance criteria terpenuhi dan deterministic logic punya test.
- Trust boundary tervalidasi; error path punya perilaku jelas.
- Tidak ada secret leakage; approval/audit bekerja.
- UI accessible dan responsif terhadap state (default, empty, loading, error, success, conflict, offline, expired, long content, destructive, disabled).
- `bun run check` (dan `bun run test:e2e` bila alur Web berubah) benar-benar dijalankan dan hasilnya dilaporkan.

## 11. Verifikasi cepat dokumen

```sh
# link markdown lokal yang rusak
rg -o '\]\(([^)#]+\.md)' -r '$1' docs README.md AGENTS.md PRODUCT.md DESIGN.md MalamIn.md SYSTEM_MAP.md TESTING_GUIDELINES.md

# ghost reference / angka basi
rg -n 'capture-agent|assistant-agent|/v1/captures|\b318\b|\b380\b|\b382\b' \
  AGENTS.md README.md PRODUCT.md DESIGN.md MalamIn.md docs
```

Temuan yang memang konteks historis (mis. migration alias `Area`) harus diberi alasan yang jelas; selain itu perbaiki.

## 12. Skenario E2E minimum (produk)

Daftar cakupan produk yang harus dimiliki suite E2E saat fiturnya tersedia. Item Mobile ditandai M6 dan belum dijalankan hari ini.

1. First use + skip onboarding.
2. Mobile URL salah / session expired (M6).
3. Input ambigu + clarification.
4. “Malam ini” tanpa rutinitas.
5. Deadline → preparation steps.
6. Edit/reject preparation.
7. Window pendek.
8. Task dibuat di Kalender muncul di Tugas/Hari Ini.
9. Task selesai di Mobile muncul di Web (M6).
10. Approval expired / context conflict.
11. Outcome parsial + replan.
12. Commitment baru.
13. Reminder snooze / quiet hours.
14. Out-of-scope zero tools.
15. Provider mati / belum dikonfigurasi.
16. Tag atau source delete.
17. Memory delete.
18. Malicious LMS import.
19. Mobile offline / server data aman (M6).
20. Sync conflict tanpa overwrite diam-diam (M6).
