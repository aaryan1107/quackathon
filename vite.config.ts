import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    fs: { deny: [".env", ".env.*", "*.{crt,pem}", "**/.git/**", "**/.cache/**", "**/.venv/**"] },
    proxy: {
      "/api": {
        target: process.env.QUACK_API_ORIGIN || "http://127.0.0.1:3001",
        changeOrigin: true,
      },
    },
  },
});
