import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  build: {
    target: "es2022",
    outDir: "dist/client",
    emptyOutDir: true,
    minify: "esbuild",
    sourcemap: false,
    lib: {
      entry: resolve(__dirname, "src/client/main.tsx"),
      formats: ["iife"],
      name: "__heckle",
      fileName: () => "bundle.js",
    },
    rollupOptions: {
      output: {
        inlineDynamicImports: true,
      },
    },
  },
  esbuild: {
    jsx: "automatic",
    jsxImportSource: "preact",
  },
  define: {
    "process.env.NODE_ENV": JSON.stringify("production"),
  },
});
