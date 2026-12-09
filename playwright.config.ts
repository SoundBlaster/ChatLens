import { defineConfig } from "@playwright/test";

const API_PORT = "3013";
const WEB_PORT = "5175";

export default defineConfig({
  testDir: "./e2e",
  testMatch: "**/*.e2e.ts",
  timeout: 30_000,
  expect: { timeout: 5_000 },
  fullyParallel: false,
  workers: 1,
  use: {
    baseURL: `http://127.0.0.1:${WEB_PORT}`,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: [
    {
      command:
        "rm -f /tmp/chatlens-e2e.db && PORT=3013 HOST=127.0.0.1 DATABASE_PATH=/tmp/chatlens-e2e.db TELEGRAM_FAKE_AUTH=1 TELEGRAM_MODE=off ENRICHMENT_WORKER=0 BILLING_ENABLED=1 BILLING_PRICE_STARS=100 BILLING_SECRET=e2e-billing-secret BILLING_ENFORCE=0 TELEGRAM_BOT_TOKEN=123:fake npx tsx src/server-entry.ts",
      url: `http://127.0.0.1:${API_PORT}/health/ready`,
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: `CHATLENS_API_PORT=${API_PORT} npm run dev --prefix web -- --port ${WEB_PORT} --strictPort`,
      url: `http://127.0.0.1:${WEB_PORT}`,
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
