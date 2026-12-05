import path from "node:path";
import { defineConfig } from "vitest/config";

// The template is a Next.js app with no dependencies installed here, so the few modules it imports from outside itself are replaced by
// small stand-ins (test/stubs); everything else, the route, the form and lib/, runs as shipped.
const template = path.join(import.meta.dirname, "template");
const stub = (name: string) => path.join(import.meta.dirname, "test", "stubs", name);

export default defineConfig({
  esbuild: { jsx: "automatic" },
  resolve: {
    alias: [
      { find: "next/server", replacement: stub("next-server.ts") },
      { find: "@unitfield/sdk", replacement: stub("unitfield-sdk.ts") },
      { find: "@unitfield/react", replacement: stub("unitfield-react.ts") },
      { find: /^@\/lib\/storefront$/, replacement: stub("storefront.ts") },
      { find: /^@\//, replacement: `${template}/` },
    ],
  },
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
    restoreMocks: true,
  },
});
