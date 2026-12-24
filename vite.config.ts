
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  // Select repository Pages hosting explicitly; ordinary CI/root hosting stays at '/'.
  const base = mode === 'production' && process.env.VITE_GITHUB_PAGES === 'true'
    ? '/alprax-flow/' : '/';

  return {
    base,
    server: {
      host: "::",
      port: 8080,
    },
    plugins: [
      react(),
    ],
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "./src"),
      },
    },
  };
});
