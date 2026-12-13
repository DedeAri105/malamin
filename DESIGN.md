---
name: MalamIn
description: Adaptive activity planner lokal dan tenang dengan ritme meja sore, draft transparan, dan persetujuan manusia.
colors:
  paper-warm: "#FAF8F3"
  sand-tray: "#F3EEE5"
  surface-white: "#FFFFFF"
  ink-charcoal: "#1F2933"
  slate-muted: "#525C66"
  deep-teal: "#244B5A"
  teal-mist: "#E6EEF1"
  warm-coral: "#E07A5F"
  coral-blush: "#FBEAE5"
  sage-lime: "#A3B18A"
  sage-mist: "#ECF1E6"
  amber-ochre: "#C58B2A"
  amber-wash: "#FDF4E3"
  terracotta-danger: "#B84A39"
  terracotta-wash: "#FBE9E7"
  stone-hairline: "#E7E1D8"
  ink-amber: "#6E4A10"
  ink-coral: "#7A3524"
  ink-sage: "#36492B"
  ink-teal: "#1C3A46"
typography:
  display:
    fontFamily: "Open Sans, Roboto, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 700
    lineHeight: 1.33
    letterSpacing: "0em"
  headline:
    fontFamily: "Open Sans, Roboto, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: "0em"
  title:
    fontFamily: "Open Sans, Roboto, sans-serif"
    fontSize: "1rem"
    fontWeight: 600
    lineHeight: 1.375
    letterSpacing: "0em"
  body:
    fontFamily: "Open Sans, Roboto, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.43
    letterSpacing: "0em"
    fontFeature: "'tnum' 1"
  label:
    fontFamily: "Open Sans, Roboto, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 600
    lineHeight: 1.33
    letterSpacing: "0em"
    fontFeature: "'tnum' 1"
  mono:
    fontFamily: "Cascadia Mono, ui-monospace, monospace"
    fontSize: "0.75rem"
    fontWeight: 400
    lineHeight: 1.33
    letterSpacing: "0em"
rounded:
  sm: "8px"
  md: "12px"
  lg: "16px"
  sheet: "24px"
  pill: "999px"
spacing:
  xs: "4px"
  base: "8px"
  md: "12px"
  card: "16px"
  section: "24px"
  page: "28px"
components:
  button-primary:
    backgroundColor: "{colors.deep-teal}"
    textColor: "{colors.surface-white}"
    typography: "{typography.body}"
    rounded: "{rounded.sm}"
    padding: "10px 18px"
    height: "40px"
  button-primary-hover:
    backgroundColor: "{colors.ink-teal}"
    textColor: "{colors.surface-white}"
  button-secondary:
    backgroundColor: "{colors.surface-white}"
    textColor: "{colors.ink-charcoal}"
    typography: "{typography.body}"
    rounded: "{rounded.sm}"
    padding: "10px 18px"
    height: "40px"
  button-danger:
    backgroundColor: "{colors.terracotta-danger}"
    textColor: "{colors.surface-white}"
    typography: "{typography.body}"
    rounded: "{rounded.sm}"
    padding: "10px 18px"
    height: "40px"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.deep-teal}"
    typography: "{typography.body}"
    rounded: "{rounded.sm}"
    padding: "8px 14px"
    height: "38px"
  chip-tag-active:
    backgroundColor: "{colors.teal-mist}"
    textColor: "{colors.deep-teal}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    padding: "6px 12px"
    height: "30px"
  chip-deadline:
    backgroundColor: "{colors.coral-blush}"
    textColor: "{colors.ink-coral}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    padding: "6px 12px"
    height: "30px"
  card-surface:
    backgroundColor: "{colors.surface-white}"
    textColor: "{colors.ink-charcoal}"
    rounded: "{rounded.md}"
    padding: "16px"
  input-composer:
    backgroundColor: "{colors.surface-white}"
    textColor: "{colors.ink-charcoal}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "16px"
    width: "680px"
  web-sidebar-nav:
    backgroundColor: "{colors.sand-tray}"
    textColor: "{colors.ink-charcoal}"
    typography: "{typography.body}"
    padding: "20px 16px"
    width: "232px"
  mobile-nav-bar:
    backgroundColor: "{colors.sand-tray}"
    textColor: "{colors.ink-charcoal}"
    typography: "{typography.label}"
    padding: "8px 8px 12px"
    height: "80px"
  mobile-fab:
    backgroundColor: "{colors.deep-teal}"
    textColor: "{colors.surface-white}"
    rounded: "{rounded.lg}"
    height: "56px"
    width: "56px"
  calendar-event-active:
    backgroundColor: "{colors.teal-mist}"
    textColor: "{colors.ink-teal}"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
    padding: "12px"
    height: "88px"
  calendar-event-draft-ghost:
    backgroundColor: "{colors.surface-white}"
    textColor: "{colors.ink-charcoal}"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
    padding: "12px"
    height: "88px"
  plan-preview-panel:
    backgroundColor: "{colors.surface-white}"
    textColor: "{colors.ink-charcoal}"
    rounded: "{rounded.lg}"
    padding: "20px"
    width: "420px"
  quiet-hours-horizon:
    backgroundColor: "{colors.sand-tray}"
    textColor: "{colors.slate-muted}"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
    padding: "8px 12px"
    height: "32px"
  focus-timer:
    backgroundColor: "{colors.surface-white}"
    textColor: "{colors.deep-teal}"
    rounded: "{rounded.md}"
    padding: "20px"
    width: "440px"
---

# Design System: MalamIn

## Overview

**Creative North Star: "Ritual Meja Sore & Jendela Tenang"**

MalamIn dirancang dengan kepadatan kerja **Operate** yang fokus pada kejelasan keputusan harian tanpa kebisingan visual. Seperti catatan meja sore yang tertata rapi di atas kertas hangat, antarmuka memisahkan waktu yang tersisa, komitmen tetap, dan usulan langkah persiapan secara tenang agar pengguna langsung tahu apa yang harus dikerjakan sekarang.

Seluruh sistem menggunakan material kertas hangat dan batu lembut yang datar, bersih, dan terukur tanpa gradasi dekoratif maupun bayangan berat. Struktur halaman menolak label *kicker/eyebrow* di atas judul serta menolak kartu bersarang (*nested cards*): pengelompokan isi di dalam kartu cukup menggunakan baki tonal pasir atau garis pemisah tipis agar hirarki tetap lapang pada layar Web `1440×900` maupun Android `412×915`.

**Key Characteristics:**
- Kepadatan kerja **Operate** yang mengutamakan aksi sesi berikutnya, kejelasan jendela waktu tersisa, dan persetujuan rencana satu pintu.
- Material kertas hangat dan batu tanpa gradasi, tanpa glow, dan tanpa bayangan berat pada elemen diam.
- Pembeda status berbasis geometri dan label: rencana aktif tampil solid, sedangkan draft atau usulan AI selalu tampil bergaris putus (*dashed*) sampai disetujui manusia.
- Nol *kicker/eyebrow* dan nol *nested cards* di seluruh kanvas Web dan Android Material 3.
- Angka waktu yang selalu sejajar (*tabular numerals*) dan metadata teknis jujur untuk `planHash`, `contextVersion`, dan alamat server lokal.

## Colors

Palet MalamIn menggunakan kanvas kertas hangat yang meredam silau, dipasangkan dengan Deep Teal yang tenang sebagai jangkar aksi serta aksen semantik yang dibedakan jelas oleh *hue-tinted ink* ber-kontras tinggi.

### Primary
- **Deep Teal** (`#244B5A`): Warna jangkar utama untuk tombol aksi primer, indikator fokus sesi berjalan, garis blok jadwal aktif, dan tautan navigasi terpilih.
- **Teal Mist** (`#E6EEF1`): Latar lembut untuk blok jadwal aktif pada kalender, chip Tag terpilih, badge `Rencana Aktif`, dan pil indikator aktif pada `NavigationBar` Android.
- **Ink Teal** (`#1C3A46`): Tinta bernada teal gelap untuk teks di atas `Teal Mist` serta status hover tombol primer.

### Secondary
- **Warm Coral** (`#E07A5F`): Garis batas dan ikon bendera untuk penanda `Target / Deadline` agar batas waktu terlihat hangat namun tegas tanpa terasa seperti kesalahan sistem.
- **Coral Blush** (`#FBEAE5`): Latar lembut untuk chip deadline dan penanda batas waktu di kalender.
- **Ink Coral** (`#7A3524`): Tinta bernada coral gelap untuk label tanggal dan jam deadline di atas `Coral Blush`.

### Tertiary
- **Sage Lime** (`#A3B18A`): Garis batas dan aksen progres aman, status sinkronisasi berhasil, serta sesi fokus yang berjalan stabil.
- **Sage Mist** (`#ECF1E6`): Latar lembut untuk `SyncBanner` tersinkronisasi dan pil status `Berjalan` atau `Selesai`.
- **Ink Sage** (`#36492B`): Tinta bernada hijau gelap untuk label versi sinkronisasi dan status progres di atas `Sage Mist`.
- **Amber Ochre** (`#C58B2A`): Garis batas dan indikator untuk status menunggu persetujuan (`PlanPreviewPanel`), konflik jadwal, atau indikator offline/stale read-only.
- **Amber Wash** (`#FDF4E3`): Latar lembut untuk kartu konflik jadwal (`ConflictCard`) dan badge `Menunggu Persetujuan`.
- **Ink Amber** (`#6E4A10`): Tinta bernada amber gelap ber-kontras tinggi untuk teks peringatan dan status pending di atas `Amber Wash`.
- **Terracotta Danger** (`#B84A39`): Warna aksi destruktif (`Hapus Kegiatan`, `Tolak`), garis batas error, dan kode error teknis.
- **Terracotta Wash** (`#FBE9E7`): Latar lembut untuk `ErrorState` dan peringatan pemulihan koneksi/BYOK.

### Neutral
- **Warm Paper** (`#FAF8F3`): Kanvas utama aplikasi Web dan Android serta latar input di dalam composer.
- **Sand Tray** (`#F3EEE5`): Permukaan sekunder untuk Sidebar Web (`232px`), `NavigationBar` Android (`80dp`), blok `Komitmen Tetap`, baki alasan planner, dan batas `Quiet Hours Horizon`.
- **Surface White** (`#FFFFFF`): Permukaan kartu utama, item navigasi sidebar aktif, panel pratinjau modal, dan blok draft `DraftGhost`.
- **Ink Charcoal** (`#1F2933`): Tinta primer untuk seluruh judul, isi teks, dan kontrol utama.
- **Slate Muted** (`#525C66`): Tinta sekunder untuk keterangan waktu, metadata, subtitle, dan penjelasan planner dengan rasio kontras terjaga `>=4.5:1` di atas `#FAF8F3`, `#F3EEE5`, dan `#FFFFFF`.
- **Stone Hairline** (`#E7E1D8`): Garis pembatas `1px` untuk seluruh tepi kartu, pembagi timeline, batas sidebar, dan tombol sekunder.

### Named Rules
**The Quiet Paper Rule.** Kanvas `#FAF8F3` dan baki `#F3EEE5` memikul 80%+ area layar; warna jenuh (`#244B5A`, `#E07A5F`, `#C58B2A`, `#B84A39`) hanya dipakai pada kontrol aksi, status aktif, konflik, atau batas deadline.

**The Hue-Tinted Ink Rule.** Setiap permukaan soft-tint wajib memakai pasangan tinta bernada gelapnya sendiri (`#1C3A46` di `#E6EEF1`, `#7A3524` di `#FBEAE5`, `#36492B` di `#ECF1E6`, `#6E4A10` di `#FDF4E3`) agar kontras tetap tinggi dan bebas warna abu-abu kusam.

**The Non-Color Signal Rule.** Warna tidak pernah menjadi satu-satunya pembeda status; jadwal draft, aktif, komitmen tetap, konflik, dan deadline wajib dipasangkan dengan gaya garis (solid vs putus-putus), ikon vektor, dan label status eksplisit.

## Typography

**Display Font:** `Open Sans` (Web), `Roboto` (Android Material 3)
**Body Font:** `Open Sans` (Web), `Roboto` (Android Material 3)
**Label/Mono Font:** `Cascadia Mono` (metadata teknis lintas platform)

**Character:** Keterbacaan humanis yang netral dan hangat untuk jadwal sore maupun daftar langkah kerja, dipadukan dengan `Cascadia Mono` untuk identitas teknis yang jujur saat verifikasi revisi dan jaringan lokal.

### Hierarchy
- **Display** (Web `Open Sans` Bold `24px` / `32px`; Android `Roboto` Regular `24sp` / `30sp`): Judul bagian utama (`Hari Ini`, `Kalender`, `Tugas`, `Asisten`, `Pengaturan`) dan angka timer statis sesi fokus (`48px` Bold `tnum`).
- **Headline** (Web `Open Sans` SemiBold `20px` / `26px`; Android `Roboto` Medium `18sp` / `24sp`): Nama kegiatan prioritas pada kartu hero `Sesi Berikutnya` dan judul panel `Pratinjau Rencana`.
- **Title** (Web `Open Sans` SemiBold `16px` / `22px`; Android `Roboto` Medium `16sp` / `22sp`): Judul kartu tugas, langkah persiapan aktif, dan dialog konfirmasi destruktif.
- **Body** (Web `Open Sans` Regular `14px` / `20px`; Android `Roboto` Regular `14sp` / `20sp`): Deskripsi langkah, input natural-language composer, alasan planner, dan teks instruksi pemulihan (`65–75ch` batas panjang baris maksimum).
- **Label** (Web `Open Sans` SemiBold `12px–13px` / `16px–18px`; Android `Roboto` Medium `12sp` / `16sp`, `NavigationBar` `11sp` / `14sp`): Chip Tag, penanda target deadline, jam timeline, serta label tombol aksi.
- **Mono** (`Cascadia Mono` Regular `11px–12px` / `15px–16px`): Metadata deterministik seperti `planHash`, `contextVersion`, `requestId`, kode error (`PROVIDER_UNAVAILABLE`), dan endpoint server lokal (`http://192.168.x.x:3040`).

### Named Rules
**The Tabular Time Rule.** Seluruh rentang jam (`19.00–21.45 WIB`), durasi (`45m`), dan hitung mundur timer (`38:15`) wajib mengaktifkan `tnum` (`font-variant-numeric: tabular-nums`) agar kolom waktu selalu lurus vertikal.

**The Honest Mono Metadata Rule.** `Cascadia Mono` hanya dipakai untuk jejak verifikasi teknis (`planHash`, `contextVersion`, kode error, endpoint lokal), tidak pernah dipakai untuk hiasan judul atau label marketing.

## Layout

Sistem tata letak dibangun di atas grid dasar `8px` (`8px` dasar, `16px` padding kartu, `24px` ritme antar-bagian) untuk menjaga kepadatan **Operate** tetap lega pada desktop dan nyaman satu tangan pada ponsel Android.

- **Web (`1440×900`):** Terbagi menjadi **Sidebar tetap `232px`** berlatar `#F3EEE5` (berborder kanan `1px #E7E1D8`, padding `20px 16px`, berisi logo, CTA `Tambah Kegiatan`, dan daftar 5 menu utama: `Hari Ini`, `Kalender`, `Tugas`, `Asisten`, `Pengaturan`) serta **Main Content** berlatar `#FAF8F3` dengan padding `24px 32px`. Di atas tersedia `Top Bar` (judul halaman + tanggal/timezone + status sinkronisasi), diikuti dua kolom (`Main Column` fleksibel untuk Hero Sesi Berikutnya, Timeline + Quiet Hours, dan NL Composer; serta `Right Rail` tetap `360px` dengan jarak `20px` untuk Perlu Perhatian & Komitmen Terdekat).
- **Android Material 3 (`412×915`):** Menggunakan struktur vertikal satu tangan: `Status Bar` (`32dp` `#FAF8F3`), `Top App Bar` (`56dp` `#FAF8F3` + divider `1px #E7E1D8`), area `Body` dengan margin horizontal `20dp` (`16dp` pada layar daftar padat) dan satu kartu per baris sesi, `NavigationBar` Material 3 (`80dp` `#F3EEE5`, hingga 5 tujuan navigasi: `Hari Ini`, `Kalender`, `Tugas`, `Asisten`, `Pengaturan`), `FAB` `56×56dp` (`16dp` radius) di pojok kanan bawah di atas bar navigasi, serta `Gesture Bar` inset `24dp` di dasar layar (atau pada layar modal/fokus tanpa `NavigationBar`).
- **Touch Targets & Aksesibilitas:** Seluruh tombol, tab, chip interaktif, dan item daftar di Android wajib memiliki target sentuh minimum `48×48dp` dengan jarak antar-target memadai; di Web seluruh aksi dapat dijangkau penuh melalui navigasi keyboard dengan ring fokus yang jelas.

## Elevation & Depth

MalamIn menggunakan pendekatan **flat-by-default** dengan pemisahan bidang melalui tonal kertas (`#FAF8F3` vs `#F3EEE5` vs `#FFFFFF`) dan garis tepi `1px solid #E7E1D8`. Kartu diam, timeline, sidebar, dan form tidak memiliki drop shadow agar layar tetap tenang saat dibaca lama.

### Shadow Vocabulary
- **Flat Surface** (`box-shadow: none`, `border: 1px solid #E7E1D8`): Seluruh kartu tugas, timeline, blok komitmen, input, dan sidebar pada kondisi diam.
- **Overlay Lift** (`box-shadow: 0 8px 24px rgba(31, 41, 51, 0.08)`): Hanya digunakan pada lapisan mengambang di atas kanvas utama — yaitu `PlanPreviewPanel`, `ModalConfirm`, drawer pratinjau, dan `FAB 56×56` Android.

### Named Rules
**The Flat-By-Default Rule.** Permukaan diam tidak memakai bayangan; kedalaman hanya muncul saat sebuah elemen benar-benar melayang di atas konteks utama (modal pratinjau approval, dialog konfirmasi destruktif, drawer, atau FAB).

## Shapes

Bahasa bentuk MalamIn memadukan sudut ramah yang konsisten dengan aturan garis tegas untuk membedakan status resmi dan usulan:

- **Radius `8px` (`rounded.sm`):** Tombol aksi, kotak input teks, baris `Quiet Hours Horizon`, pil durasi, dan blok event kalender ringkas.
- **Radius `12px` (`rounded.md`):** Kartu konten utama (`TaskCard`, `Hero Sesi Berikutnya`, kartu `FocusTimer`, kartu `ConflictCard`, kartu `EmptyState` & `ErrorState`).
- **Radius `16px` (`rounded.lg`):** Panel overlay, drawer, modal konfirmasi (`PlanPreviewPanel`, `ModalConfirm`), serta `FAB 56×56` Android.
- **Radius `24px` (`rounded.sheet`):** Bingkai perangkat/viewport Android (`412×915`) dan `BottomSheet` Material 3.
- **Radius `999px` (`rounded.pill`):** Seluruh chip Tag, `DeadlineMarker`, badge status (`Menunggu Persetujuan`, `Rencana Aktif`, `Berjalan`), pill indikator aktif `NavigationBar`, dan track progres.

### Named Rules
**The Solid-vs-Dashed Authority Rule.** Garis solid `1px` menandakan data resmi atau jadwal yang sudah disetujui manusia (`#244B5A` untuk sesi aktif, `#E7E1D8` untuk komitmen/kartu diam). Garis putus-putus `1.5px dashed` dengan pola `[6, 4]` menandakan **Draft** atau **Usulan AI** yang belum disetujui (`DraftGhost`, item diff pratinjau).

## Components

Komponen dibangun ringkas dengan padding terprediksi dan status interaktif yang jelas di Web maupun Android.

### Buttons
- **Shape:** Sudut lembut (`8px` radius, tinggi `40px` di Web / minimal `48dp` target sentuh di Android).
- **Primary:** Latar Deep Teal (`#244B5A`), teks `#FFFFFF` SemiBold, padding `10px 18px`.
- **Hover / Focus:** Latar bergeser ke Ink Teal (`#1C3A46`) saat hover; fokus keyboard memakai `2px solid #244B5A` dengan `outline-offset: 2px`.
- **Secondary / Danger / Ghost:** Secondary berlatar `#FFFFFF` dengan border `1px solid #E7E1D8` dan teks `#1F2933`; Danger berlatar `#B84A39` teks `#FFFFFF` untuk konfirmasi hapus permanen (atau outline `#B84A39` untuk aksi `Tolak`); Ghost transparan dengan teks `#244B5A`.

### Chips
- **Style:** Pil penuh (`999px` radius), tinggi `30px`, padding `6px 12px`, border `1px`.
- **Variants:** `TagChip` aktif memakai latar `#E6EEF1`, border `#244B5A`, dot indikator `8px`, dan teks `#244B5A` (non-aktif memakai `#F3EEE5` dan border `#E7E1D8`); `DeadlineMarker` memakai `#FBEAE5`, border `#E07A5F`, ikon bendera `14px`, dan teks `#7A3524`; `ApprovalBadge` memakai `#FDF4E3`, border `#C58B2A`, dan teks `#6E4A10`; `SyncBanner` memakai `#ECF1E6`, border `#A3B18A`, dan teks `#36492B`.

### Cards / Containers
- **Corner Style:** `12px` radius untuk kartu standar; `16px` untuk panel modal/overlay.
- **Background:** `#FFFFFF` pada kanvas `#FAF8F3`; baki catatan/alasan di dalam kartu memakai `#F3EEE5` (bukan kartu putih bersarang).
- **Shadow Strategy:** Datar (`1px solid #E7E1D8`) pada kondisi diam; `0 8px 24px rgba(31, 41, 51, 0.08)` hanya pada modal/drawer overlay.
- **Internal Padding:** `16px` pada kartu tugas/konflik standar, `20px` pada hero dan `PlanPreviewPanel`.

### Inputs / Fields & NL Composer
- **Style:** Field input berlatar `#FAF8F3` atau `#FFFFFF` dengan stroke `1px solid #E7E1D8` dan radius `8px` (`12px` untuk kontainer `NL Composer` `680px`).
- **Behavior:** `NL Composer` memisahkan area teks bebas berbahasa alami di bagian atas (`66px` tinggi minimum) dengan bar konteks di bagian bawah (kiri: chip Tag + chip Target deadline hasil ekstraksi editable; kanan: tombol primer `Buat Draft & Langkah`).
- **Focus / Error:** Fokus mempertegas border ke `#244B5A` (`2px` ring); error memakai border `#B84A39` disertai kode error `Cascadia Mono` dan langkah pemulihan nyata.

### Navigation
- **Web Sidebar (`232px`):** Latar `#F3EEE5`, border kanan `1px #E7E1D8`, tombol CTA primer penuh di puncak, dan 5 tautan utama (`Hari Ini`, `Kalender`, `Tugas`, `Asisten`, `Pengaturan`) dengan item aktif berlatar `#FFFFFF` + border `1px #E7E1D8` (`Rutinitas & Jam Sibuk` serta `AI` berada sebagai tab di dalam `Pengaturan`).
- **Android M3 Navigation:** `Top App Bar` (`56dp`, `#FAF8F3`), `NavigationBar` (`80dp`, `#F3EEE5`, tujuan: `Hari Ini`, `Kalender`, `Tugas`, `Asisten`, `Pengaturan`, ikon `16–20dp` + label Roboto `11sp` Medium, tab aktif memakai pil indikator `#E6EEF1` `54×28dp`), dan `FAB` `56×56dp` (`#244B5A`, radius `16dp`) untuk quick capture satu tangan. Note: Kalender pada viewport mobile (`< 1024px`) default ke tampilan agenda harian + strip 7-hari.

### Signature Components
- **`CalendarEvent DraftGhost vs Active`:** `Active` berlatar `#E6EEF1` dengan border solid `1px #244B5A` dan teks `#1C3A46` untuk sesi yang sudah disetujui; `DraftGhost` berlatar `#FFFFFF` dengan border putus-putus `1.5px dashed #244B5A` (`[6, 4]`) dan label eksplisit `Pratinjau Draft` / `Menunggu persetujuan`.
- **`PlanPreviewPanel` & `DiffApprovalCard`:** Panel persetujuan terpadu (`420px` lebar Web / diff ringkas di Android) menampilkan judul `Pratinjau Rencana`, badge `Menunggu Persetujuan`, pil jendela waktu, daftar diff sesi bergaris putus, baki `Alasan & Asumsi Planner` (`#F3EEE5`), metadata `Cascadia Mono` (`planHash`, `contextVersion`), dan 3 aksi sejajar: `Ubah`, `Tolak`, dan `Setujui Rencana`. Pada halaman `Asisten`, kartu proposal pengaturan (`DiffApprovalCard`) mengikuti aturan yang sama: badge `Menunggu Persetujuan` (`#FDF4E3`), ringkasan diff sebelum/sesudah bergaris putus `1.5px dashed`, serta aksi `Setujui Perubahan` dan `Tolak`, disertai chip opsi klarifikasi klik-pilih di atas input teks kustom pada `NL Composer`.
- **`Quiet Hours Horizon`:** Bar pembatas horisontal penuh (`32px` tinggi, latar `#F3EEE5`, radius `8px`, teks `#525C66` `tnum`) di penutup timeline harian (`22.00 WIB · Jam Tenang dimulai — pengingat dijeda hingga 06.00 WIB`) sebagai jangkar batas malam yang aman.
- **`FocusTimer Statis`:** Kartu sesi fokus tunggal menampilkan judul satu kegiatan & satu langkah kecil, status pil `Berjalan` (`#ECF1E6` / `#36492B`), angka hitung mundur statis `48px` Bold `tnum` (`#244B5A`) tanpa animasi berdenyut, track progres `8px` pill, serta kontrol `Jeda` dan `Selesai`.

## Do's and Don'ts

### Do:
- **Do** bedakan secara visual antara usulan/draft (`1.5px dashed` `[6, 4]` + label `Pratinjau Draft` / `Menunggu Persetujuan`) dan rencana resmi (`1px solid` + `#E6EEF1`).
- **Do** gunakan *hue-tinted ink* (`#1C3A46`, `#7A3524`, `#36492B`, `#6E4A10`) di atas permukaan tint lembut serta pertahankan `#525C66` (`>=4.5:1`) untuk teks sekunder.
- **Do** aktifkan `tnum` pada seluruh jam, rentang waktu, dan timer sesi fokus, serta tampilkan `planHash` dan `contextVersion` dalam `Cascadia Mono` pada panel pratinjau dan error.
- **Do** sediakan target sentuh minimal `48×48dp` pada seluruh kontrol Android Mobile dan satu kartu per sesi agar nyaman dipakai satu tangan.
- **Do** tampilkan status koneksi/BYOK tanpa pernah membocorkan isi secret, API key, atau password ke DOM, input, log, maupun ekspor data.

### Don't:
- **Don't** tambahkan teks *kicker* atau *eyebrow* (label huruf kecil/kapital tipis) di atas judul halaman atau judul kartu.
- **Don't** gunakan aksen `border-left` tebal (`>1px`) sebagai dekorasi kartu; gunakan pembeda solid/putus seluruh sisi atau baki tonal `#F3EEE5`.
- **Don't** pakai emoji sebagai ikon antarmuka; seluruh ikon wajib berupa SVG vektor seragam dengan ketebalan stroke konsisten (`1.6px–2px`).
- **Don't** letakkan kartu putih berborder di dalam kartu putih lainnya (*nested cards*); pakai latar `#F3EEE5` atau garis pemisah `1px #E7E1D8`.
- **Don't** menampilkan nilai API key BYOK, token sesi, atau password LMS secara plaintext di layar mana pun, maupun menggeser jadwal secara diam-diam tanpa `PlanPreviewPanel`.
