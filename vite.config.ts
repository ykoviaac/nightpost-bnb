import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 25000,
    rollupOptions: {
      output: {
        manualChunks: {
          viem: ["viem"],
          react: ["react", "react-dom"],
        },
      },
    },
  },
  optimizeDeps: {
    exclude: ["@nymproject/mix-fetch"],
  },
});
