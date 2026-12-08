# whiteboard

Video gaya papan tulis dari file scene (JSON): satu kanvas tanpa cut, marker menulis
goresan per goresan, pointer menunjuk, kamera bergerak sendiri seperti dipegang operator,
dan narasi bisa tampil sebagai subtitle. Satu binary, dibuat untuk dipakai AI agent:
scene yang hasilnya bakal jelek ditolak dulu oleh gate, lengkap dengan cara memperbaikinya.

```sh
whiteboard example narrated > scene.json
whiteboard check scene.json        # gate: exit 0 lolos, 1 ditolak
whiteboard sheet scene.json        # contact sheet untuk dicek
whiteboard render scene.json       # scene.mp4
```

Jalan di macOS Apple silicon. Render pertama mengekstrak renderer ke `~/.cache/whiteboard`
dan mengunduh Chrome headless shell 149 (sekali, sekitar 90 MB). `check`, `plan`,
`narration` dan `spec` jalan di mana saja dan tidak butuh Chrome.

## Instal

Repo ini private, jadi butuh `gh auth login` (atau `GH_TOKEN` dengan scope `repo`):

```sh
gh api -H "Accept: application/vnd.github.raw" repos/utsmannn/whiteboard-video-maker/contents/install.sh | sh
```

Script itu mengunduh release terbaru (download 37 MB), mencocokkan checksum, memasang binary
ke `~/.local/bin`, lalu menjalankan `whiteboard setup` (ekstrak renderer + unduh Chrome).
Jalankan lagi untuk update. Opsi: `| sh -s -- --version v0.1.0`, `--bin-dir DIR`, `--no-setup`.

Rilis baru: naikkan `version` di `package.json`, commit, lalu `scripts/release.sh`
(build, kemas, upload ke GitHub Release beserta `.sha256` dan `install.sh`).

## Perintah

| perintah | gunanya |
|---|---|
| `check <scene>` | validasi. Setiap masalah keluar dengan kode, lokasi (`actions[5].y`), dan saran perbaikan dengan angka. |
| `plan <scene>` | kapan tiap action mulai dan selesai, cue narasi, gerakan kamera |
| `narration <scene> --format txt\|srt\|vtt\|json` | naskah voice-over dari baris `say`, dengan waktu |
| `still <scene> --at end\|12.5\|cue:3\|action:7` | render satu frame |
| `sheet <scene> [--count 9 \| --every 5s \| --times ...]` | grid beberapa momen, berlabel waktu dan action |
| `render <scene> [-o out.mp4] [--no-sound] [--captions\|--no-captions] [--from t --to t]` | gate lalu render MP4 H.264 |
| `spec [action]` | format scene lengkap, dari tabel yang sama yang dipakai gate |
| `fonts`, `example`, `setup`, `version` | |

Semua perintah menerima `--json` (output mesin di stdout, progress di stderr) dan `-q`.
Exit code: 0 ok, 1 ditolak gate, 2 salah pemakaian, 3 error runtime. Scene bisa dibaca dari stdin dengan `-`.

## Scene

```json
{
  "narration": { "captions": true },
  "actions": [
    { "type": "write", "id": "title", "text": "Cache", "x": 0, "y": -430, "size": 130, "color": "blue",
      "say": "Kenapa aplikasi bisa terasa cepat?" },
    { "type": "underline", "target": "title", "color": "red" },
    { "type": "rect", "id": "db", "x": 620, "y": 40, "w": 450, "h": 190, "color": "green" },
    { "type": "annotate", "target": "db", "text": "lambat", "side": "bottom" },
    { "type": "stop", "dur": "1m30s", "freeze": true }
  ]
}
```

Koordinat adalah piksel papan (y ke bawah, batas ±8000). Kamera tidak diatur per langkah:
ia menyorot gambar pertama, lalu bergeser sendiri saat gambar baru keluar frame.

| action | field utama | keterangan |
|---|---|---|
| `write` | `text, x, y, size, align?, font?` | `size` = tinggi huruf kapital |
| `rect`, `ellipse`, `line` | posisi dan ukuran | |
| `path` | `d` / `file` / `shape`, `x, y`, `w?, h?` | bentuk bebas: ikon, peta, coretan (lihat "Bentuk bebas dan peta") |
| `arrow` | `from, to, curve?` | ujung berupa id menempel ke tepi gambarnya |
| `underline`, `circle`, `check` | `target` | |
| `annotate` | `target, text, side?, size?` | label + panah lengkung ke target; sisi dipilih otomatis yang kosong |
| `pen` | `color?, width?` | ganti marker untuk action berikutnya; tangan keluar frame untuk menukar |
| `point` | `target, dur?` | pointer teleskopik masuk, mengetuk dua kali, keluar |
| `camera` | `focus, zoom?, dur?` | hanya untuk shot tertentu, misalnya wide shot penutup |
| `stop` | `dur, freeze?` | diam selama detik atau menit (`"2m"`, `"1:30"`), maksimal 30 menit; `freeze` menahan kamera mati |

Field umum: `id`, `color`, `width`, `gap`, `speed`, `at` (jangan mulai sebelum waktu ini;
bisa `"cue:3"`), `say` (baris narasi). Detailnya: `whiteboard spec`.

## Bentuk bebas dan peta

`path` menggambar bentuk apa saja. Tiap potongan (subpath, pulau, ring) jadi satu goresan; isian warna diabaikan.

- Sumbernya salah satu dari: `d` (SVG path data langsung di JSON), `file` (file `.svg` atau `.geojson`
  di sebelah scene), atau `shape` (nama di daftar `shapes` di level atas scene, untuk dipakai berulang).
- Dengan `w` dan/atau `h`, bentuk dipaskan ke kotak itu dengan titik tengah `(x, y)`. Tanpa itu, `(x, y)`
  adalah posisi titik (0, 0) sumbernya dan `scale` mengalikannya. Bentuk dari file wajib pakai `w` atau `h`.
- Mengurangi detail: `largest` (ambil N potongan terbesar), `minSize` (buang potongan lebih kecil dari
  sekian px), `simplify` (haluskan liukan lebih kecil dari sekian px, 3-6 terlihat seperti digambar tangan).
- `order`: urutan menggambar potongan (`source`, `size`, `x` kiri ke kanan, `y` atas ke bawah).
- `backdrop: true` menjadikannya alas, seperti peta: pin di garis pantai dan panah rute yang menyeberang
  boleh menempel tanpa ditolak gate.
- SVG: path, polygon, polyline, line, rect, circle, ellipse, transform ikut dihitung. Teks, gambar
  dan `<use>` dilewati (gate memberi warning). GeoJSON: Polygon, MultiPolygon, LineString,
  MultiLineString, diproyeksikan datar (cocok untuk satu negara atau wilayah).

```json
{ "type": "path", "file": "peta/indonesia.geojson", "x": 0, "y": 40, "w": 1500,
  "largest": 14, "simplify": 4, "order": "x", "color": "green", "backdrop": true }
```

Untuk peta Indonesia, data Natural Earth 1:50m (public domain) dengan `largest: 14, simplify: 4`
hasilnya pas: pulau besar terbaca, pulau kecil hilang. Tanpa pengurangan (133 pulau) gambarnya
penuh titik-titik dan butuh 48 detik; gate memberi warning `path.slow`. Contoh siap pakai:
`whiteboard example peta` (peta disimpan sebagai `shape`, plus pin, label dan rute).

## Narasi dan subtitle

1. Taruh `say` di action yang dibicarakan. Action itu mulai bersamaan dengan barisnya,
   dan baris berikutnya menunggu baris ini selesai. Sebelum ada suara, durasi tiap baris
   ditaksir dari jumlah kata (`narration.wpm`, default 150).
2. `whiteboard narration scene.json --format json` mengeluarkan daftar baris untuk TTS.
3. Voice-over, cara termudah: satu klip audio per baris (`voice/1.wav`, `voice/2.wav`, ...)
   lalu set `"narration": { "clips": "voice" }`. Durasi tiap baris jadi persis panjang klipnya,
   gambar menunggu suaranya, dan klip di-mix saat render. Tidak bisa melenceng.
   Alternatif untuk satu file voice-over utuh: `narration.audio` + `narration.subtitles` (SRT/VTT).
   Baris `say` dicocokkan ke cue secara berurutan; gate menolak kalau suara mendahului gambar lebih dari 2 detik.
4. `narration.captions: true` menampilkan narasi sebagai subtitle (paling banyak dua baris,
   cue panjang dipecah). Kamera otomatis menyisakan ruang di bawah untuk subtitle.
   `--captions` / `--no-captions` menimpa setelan scene untuk satu perintah.

## Gate

Yang ditolak (contoh): field atau action yang salah ketik (dengan "did you mean"), id yang
dirujuk sebelum digambar, karakter yang tidak ada di font, goresan dua gambar yang bersentuhan,
teks yang mepet ke kotaknya (dengan ukuran kotak yang cukup), teks yang terlalu kecil di layar,
`video.end` yang memotong gambar atau narasi, klip suara yang kurang, suara yang mendahului gambar.
Daftar kode lengkap ada di akhir `whiteboard spec`.

## Develop

```sh
npm install
npm run studio          # preview Remotion di browser
npm run check -- examples/narrated.json
npm run build:bin       # dist/whiteboard
```

`scripts/build-bin.sh` mem-bundle situs Remotion (tanpa source map), menambahkan compositor
(remotion, ffmpeg, ffprobe), mengemas keduanya ke `build/runtime.tar.gz`, lalu meng-compile
`src/cli/main.ts` dengan `bun build --compile` dan menandatanganinya ulang (`codesign`, kalau
tidak macOS mematikan binary-nya). Remotion dikunci di 4.0.519: 4.0.549 dengan Chrome 158 gagal render.

Variabel lingkungan: `WHITEBOARD_HOME` (cache, default `~/.cache/whiteboard`),
`WHITEBOARD_CHROME` (pakai Chrome headless shell yang sudah ada), `WHITEBOARD_RUNTIME`
(runtime yang sudah diekstrak, untuk develop).

### Font

Marker hanya bisa menelusuri font single-stroke (garis tengah). Ada 18 font dari paket
`hersheytext` (EMS = SIL OFL, Hershey = public domain); default `EMSTech`.
`npm run fonts:preview` merender semuanya ke `out/fonts.png`. Font sendiri: taruh SVG font
single-line di `fonts/` lalu `npm run fonts`.

### Isi folder

```
src/cli/            binary: perintah, runtime (ekstrak + Chrome), render + mix suara
src/engine/spec.ts  format scene sebagai data (dipakai gate dan `whiteboard spec`)
src/engine/gate.ts  validasi dan pemeriksaan layout, narasi, waktu
src/engine/timeline.ts  scene -> timeline: goresan, jalur marker, kamera, pointer, suara, cue
src/engine/runtime.ts   evaluasi per frame: kamera, marker
src/engine/narration.ts mencocokkan baris say ke cue, memecah subtitle
src/remotion/       papan, tinta, alat, subtitle, contact sheet
src/engine/vector.ts    SVG/GeoJSON -> goresan, transform, penyederhanaan, penempatan
examples/           ai-agent.json, narrated.json, peta.json
scripts/            build-bin.sh (binary), release.sh (GitHub Release), font tools
install.sh          pemasang dari GitHub Release
```
