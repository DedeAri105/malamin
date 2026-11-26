import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: "autoUpdate",
      manifest: {
        name: "MalamIn",
        short_name: "MalamIn",
        description: "Adaptive activity planner lokal yang tenang.",
        lang: "id",
        theme_color: "#FAF8F3",
        background_color: "#FAF8F3",
        icons: [
          {
            src: "/icon.svg",
            sizes: "any",
            type: "image/svg+xml",
            purpose: "any maskable"
          }
        ]
      }
    })
  ],
  server: {
    host: "127.0.0.1",
    port: Number(process.env.VITE_PORT ?? 5173),
    proxy: {
      "/v1": process.env.VITE_API_TARGET ?? "http://127.0.0.1:3040",
      "/openapi.json": process.env.VITE_API_TARGET ?? "http://127.0.0.1:3040"
    }
  },
  build: {
    outDir: "dist",
    emptyOutDir: true
  }
});
