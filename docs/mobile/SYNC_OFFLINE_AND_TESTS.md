# Mobile Sync, Offline, dan Test Plan

## 1. Aturan online-first

Mobile bukan offline-first.

| Aksi | Offline |
|---|---|
| Quick capture | nonaktif |
| AI/capture agent | nonaktif |
| Approve/reject/revise/undo | nonaktif |
| Edit task, focus, outcome, replan | nonaktif |
| Snooze/dismiss reminder | nonaktif |
| Baca cache terakhir | opsional, read-only |

Tidak ada:

- write queue;
- draft queue;
- scheduler lokal;
- AI offline;
- overwrite version server diam-diam.

Jika cache read-only diaktifkan pasca-MVP:

- tampilkan “Terakhir disinkronkan …”;
- tandai data sebagai read-only;
- jangan tampilkan tombol tulis yang terlihat aktif;
- jangan menyimpan token di cache;
- hapus cache saat logout/session expired.

## 2. State machine

```text
NEEDS_SERVER_URL
  -> CHECKING_CONNECTION
  -> (account belum ada) SETUP_REQUIRED
  -> AUTHORIZATION_REQUIRED
  -> PAIRING_PENDING
  -> CONNECTED
  -> SYNCING
  -> OFFLINE | SYNC_FAILED | SESSION_EXPIRED
```

Aturan:

- `CHECKING_CONNECTION`: panggil `/healthz` dan `/auth/status`; timeout pendek, satu retry manual.
- `AUTHORIZATION_REQUIRED`: tampilkan QR + PIN fallback.
- `SYNCING`: boleh menampilkan data lama; jangan blokir navigasi.
- `OFFLINE`: jangan menampilkan sukses palsu.
- `SYNC_FAILED`: bedakan jaringan vs `4xx/5xx`.
- `SESSION_EXPIRED`: hapus token, kembali ke pairing/login.
- `SIGNED_OUT`: bersihkan token dan cache.

## 3. Conflict dan retry

- Semua mutasi memakai `Idempotency-Key` per aksi.
- Resource berversion memakai `If-Match: "<version>"`.
- `412 SYNC_CONFLICT`: muat ulang detail, tampilkan perubahan server, minta user memilih; jangan overwrite.
- `409 CONSTRAINT_VIOLATION`: tampilkan konflik jadwal/approval; jangan retry otomatis.
- `429`: hormati `Retry-After`.
- `5xx`: tampilkan retry manual; jangan mengulang POST tanpa key yang sama.
- Jangan menyimpan antrean aksi saat offline.

## 4. Setup jaringan development

### Android emulator

- API host: `http://10.0.2.2:3040` (bukan `localhost`).
- Web/HP fisik: gunakan IP LAN host, mis. `http://192.168.1.20:3040`.

### Android fisik via USB

```sh
adb reverse tcp:3040 tcp:3040
```

Lalu gunakan `http://127.0.0.1:3040` dari perangkat.

### Android cleartext

Android modern memblokir HTTP cleartext secara default. Untuk debug LAN:

- aktifkan cleartext hanya di debug build;
- batasi network security config ke IP/host development;
- jangan aktifkan cleartext untuk production.

### iOS

- HTTP lokal memerlukan pengecualian ATS/local networking untuk debug.
- Production wajib HTTPS.
- Jangan menambahkan pengecualian ATS global.

### Public self-host

- Gunakan `https://malamin.example.com`.
- Server API di belakang reverse proxy TLS.
- QR pairing memakai origin HTTPS.
- Jangan mengarahkan HP ke IP publik tanpa TLS.

## 5. Test matrix minimum

| ID | Skenario | Hasil yang diharapkan |
|---|---|---|
| MOB-001 | Scan QR valid | server dan akun tampil, claim berhasil |
| MOB-002 | QR kedaluwarsa/terpakai | pesan actionable, tidak crash |
| MOB-003 | QR origin mencurigakan | user harus konfirmasi; bisa batal |
| MOB-004 | PIN fallback | session dibuat, token disimpan aman |
| MOB-005 | Token expired | `SESSION_EXPIRED`, token dihapus, pairing/login ulang |
| MOB-006 | Server mati | `OFFLINE`, aksi tulis/AI nonaktif |
| MOB-007 | Server kembali | sync berhasil, data konsisten |
| MOB-008 | `412` saat edit | konflik ditampilkan, tidak overwrite |
| MOB-009 | Quick capture stream | draft tampil, final benar |
| MOB-010 | Capture disconnect | tidak dianggap sukses; retry aman |
| MOB-011 | Asisten stream | teks bertahap, cancel bekerja |
| MOB-012 | `thinking` | tidak tersimpan di log/cache |
| MOB-013 | Approval | hanya setelah user menekan setujui |
| MOB-014 | Focus/outcome | tersimpan server, terlihat di Web |
| MOB-015 | Reminder snooze | jadwal tidak berubah |
| MOB-016 | Revoke device di Web | request Mobile berikutnya `401` |
| MOB-017 | Logout | token dan cache dibersihkan |
| MOB-018 | Rotasi screen/background saat stream | tidak crash; state dipulihkan dengan fetch |
| MOB-019 | Cleartext diblokir di release | build release hanya HTTPS |
| MOB-020 | Tidak ada secret di log | PIN/token/API key tidak muncul |

## 6. Regression Web/server yang harus tetap lulus

Mobile tidak boleh mengubah perilaku Web:

- approval/hash/context version tetap otoritatif;
- SSE `thinking` tetap transient;
- idempotency dan ETag tetap berlaku;
- pairing tidak boleh membuat akun kedua;
- session revoke dari Web tetap bekerja.

## 7. Test tooling

- `flutter analyze`
- `flutter test`
- integration test terhadap server Bun nyata
- satu test dengan server dimatikan
- satu test dengan proxy TLS (Caddy) untuk memastikan SSE tidak dibuffer

Jangan mengklaim integrasi live berhasil hanya dari mock.
