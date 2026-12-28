/** Builds the product page and the guides (PLAN.md section 15, "The product page") into plain files that run from any folder of any web server. */
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  plugins: [react(), tailwindcss()],
  build: { rolldownOptions: { input: ["index.html", "guides.html"] } },
  server: { port: 5174 },
});
