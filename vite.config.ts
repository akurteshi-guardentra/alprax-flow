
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
    // Phones that no longer get updates too, such as an iPhone 7 (iOS 15).
    build: { target: ['es2020', 'chrome87', 'edge88', 'firefox78', 'safari14'] },
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "./src"),
      },
    },
  };
});
