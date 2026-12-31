import { defineConfig } from "vite";
import preact from "@preact/preset-vite";

export default defineConfig({
  base: "/wow-forever-armory/",
  plugins: [preact()],
  build: {
    outDir: "dist",
    sourcemap: false,
    assetsInlineLimit: 0,
  },
});
