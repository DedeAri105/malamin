# MalamIn Mobile — Handoff M6

- **Status:** perencanaan; `apps/mobile` belum dibuat.
- **Target:** Android-first Flutter client, daily-use.
- **Kontrak:** REST/OpenAPI + SSE yang sama dengan Web.
- **Bukan:** scheduler kedua, penyimpan BYOK, atau client offline-first.

Dokumen ini adalah pintu masuk untuk engineer Mobile. Jangan menyalin PRD/APP_FLOW ke sini; baca dokumen sumber dan gunakan dokumen ini untuk keputusan teknis Mobile.

## 1. Urutan baca

1. [`docs/PRD.md`](../PRD.md) — positioning dan scope.
2. [`docs/APP_FLOW.md`](../APP_FLOW.md) — alur Web/Mobile, state, dan error.
3. [`docs/PRODUCT_DESIGN.md`](../PRODUCT_DESIGN.md) + [`DESIGN.md`](../../DESIGN.md) — visual dan komponen.
4. [`docs/TECHNICAL_REQUIREMENTS.md`](../TECHNICAL_REQUIREMENTS.md) — arsitektur dan batas tanggung jawab.
5. [`docs/CORE_CONTRACTS.md`](../CORE_CONTRACTS.md) — state/API/planner/approval/reminder.
6. Dokumen ini, lalu [`API_CONTRACT.md`](API_CONTRACT.md), [`PAIRING_AND_SESSION.md`](PAIRING_AND_SESSION.md), [`STREAMING.md`](STREAMING.md), dan [`SYNC_OFFLINE_AND_TESTS.md`](SYNC_OFFLINE_AND_TESTS.md).

## 2. Keputusan yang sudah dikunci untuk Mobile

- Mobile membaca dan menulis ke server yang sama dengan Web. Server tetap otoritatif untuk jadwal, approval, reminder, dan version.
- Mobile **online-first**: quick capture, AI, approval, outcome, replan, focus write, dan snooze memerlukan koneksi.
- Tidak ada write queue, draft queue, AI offline, atau scheduler lokal.
- Cache read-only untuk data terakhir bersifat opsional pasca-MVP; jika diaktifkan, tampilkan stempel sync dan jangan tawarkan replay.
- QR pairing seamless adalah jalur utama; PIN manual tetap tersedia.
- Streaming memakai SSE yang sudah ada, bukan WebSocket.
- Mobile tidak menyimpan BYOK key dan tidak menghitung jadwal.
- OpenAPI adalah sumber kontrak REST; Swagger UI hanya alat debug dev-only.

Keputusan yang **belum** dikunci dan harus dipilih oleh engineer Mobile:

- state management (Riverpod, Bloc, atau lain);
- secure storage implementation;
- cache read-only pasca-MVP;
- iOS dan Dark Mode.

Jangan mengunci pilihan tersebut di kode sebelum disepakati.

## 3. Scope M6 minimum

- Pairing QR + fallback PIN.
- Connection states: `NEEDS_SERVER_URL`, `CHECKING_CONNECTION`, `AUTHORIZATION_REQUIRED`, `PAIRING_PENDING`, `CONNECTED`, `SYNCING`, `OFFLINE`, `SYNC_FAILED`, `SESSION_EXPIRED`, `SIGNED_OUT`.
- Hari Ini: prioritas, sesi berikutnya, progres, commitment terdekat.
- Kalender: agenda harian + strip 7 hari sebagai default.
- Tugas: list/filter, detail, draft, edit, selesai, arsipkan.
- Quick capture dan klarifikasi.
- Asisten: thread, kirim pesan, streaming, approval diff, Undo.
- Focus session, outcome, replan, reminder snooze/dismiss.
- Device/session revoke dari Web; mobile menangani `401 SESSION_EXPIRED`.

## 4. Struktur package yang disarankan

```text
apps/mobile/
  lib/
    app/                 # bootstrap, router, theme
    core/                # config, error mapping, result types
    data/
      api/               # generated client + wrapper
      auth/              # token store, pairing
      cache/             # read-only cache (opsional)
    features/
      today/
      calendar/
      tasks/
      capture/
      assistant/
      focus/
      reminders/
      settings/
```

Aturan:

- UI tidak memanggil HTTP mentah di widget.
- Semua request melewati satu wrapper yang menangani base URL, Bearer, timeout, idempotency, error envelope, dan `401`.
- Tidak ada model domain duplikat yang menghitung ulang jadwal.
- Generated client tidak diedit manual.

## 5. Definition of done M6

- Pairing QR berhasil di Android fisik dan emulator; PIN fallback berhasil.
- Semua state koneksi punya tampilan dan aksi yang jelas.
- Quick capture, approval, focus, outcome, dan reminder bekerja terhadap server nyata.
- Streaming Asisten tampil bertahap, bisa dibatalkan, dan gagal dengan pesan actionable.
- `401`/expired session tidak menghapus data server dan mengarah ke pairing/login ulang.
- Tidak ada token, PIN, API key, atau transcript sensitif di log/screenshot.
- `flutter analyze` dan `flutter test` lulus; integration test pairing/capture/approval lulus.
- Dokumen ini dan kontrak API diperbarui bila perilaku berubah.
