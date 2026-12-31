
import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { signInDirections } from "./supabase/functions/_shared/assistants";

/** Tells AI assistants where people approve them. Only in builds that allow assistants. */
function assistantDirections(env: Record<string, string>): Plugin {
  return {
    name: "assistant-directions",
    apply: "build",
    generateBundle() {
      const site = env.VITE_ASSISTANTS_SITE?.trim();
      if (!site) return;
      this.emitFile({ type: "asset", fileName: ".well-known/oauth-authorization-server", source: JSON.stringify(signInDirections(site, env.VITE_SUPABASE_URL)) });
    },
  };
}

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
      assistantDirections(loadEnv(mode, __dirname, 'VITE_')),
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
