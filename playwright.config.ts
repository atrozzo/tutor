import { defineConfig, devices } from "@playwright/test";

const PORT = 3100;
const MOCK_AI_PORT = 3199;

/**
 * End-to-end tests against the production build, using a fresh data folder
 * (.e2e-data) so first-run setup is exercised every time.
 * Run: npm run build && npm run test:e2e
 */
export default defineConfig({
  testDir: "e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      // Stand-in for the Anthropic API, so AI features run without network or cost.
      command: `PORT=${MOCK_AI_PORT} node e2e/mock-anthropic.mjs`,
      url: `http://127.0.0.1:${MOCK_AI_PORT}/health`,
      reuseExistingServer: false,
      timeout: 10_000,
    },
    {
      // Same standalone server.js the Docker image runs (see Dockerfile).
      command:
        "rm -rf .e2e-data && " +
        "cp -r .next/static .next/standalone/.next/ && cp -r public drizzle .next/standalone/ && " +
        `DATA_DIR="$PWD/.e2e-data" BACKUP_ENABLED=false PORT=${PORT} HOSTNAME=127.0.0.1 ` +
        `ANTHROPIC_API_KEY=test-key ANTHROPIC_BASE_URL=http://127.0.0.1:${MOCK_AI_PORT} ` +
        `OPENAI_API_KEY=test-key OPENAI_BASE_URL=http://127.0.0.1:${MOCK_AI_PORT}/v1 ` +
        "node .next/standalone/server.js",
      url: `http://127.0.0.1:${PORT}/api/health`,
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
