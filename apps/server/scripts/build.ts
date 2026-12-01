import { cpSync, rmSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const outdir = join(root, "dist");
rmSync(outdir, { recursive: true, force: true });

const result = await Bun.build({
  entrypoints: [join(root, "src/main.ts")],
  target: "bun",
  outdir,
  // Jangan inline swagger-ui-dist: modul ini menghitung path asetnya dari lokasi
  // paket di disk. Kalau di-bundle, path build stage ikut ter-hardcode dan /docs/*
  // jadi 404 di image. External membuatnya di-resolve saat runtime dari node_modules.
  external: ["swagger-ui-dist"]
});

if (!result.success) {
  for (const log of result.logs) console.error(log);
  process.exit(1);
}

cpSync(join(root, "src/db/migrations"), join(outdir, "migrations"), { recursive: true });
