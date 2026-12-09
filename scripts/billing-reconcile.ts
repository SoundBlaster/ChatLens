import { createRepository } from "../src/storage/factory.js";
import { TelegramApi } from "../src/telegram/api.js";

const chargeId = process.argv[2];
const refundStars = process.argv.includes("--refund-stars");
if (!chargeId) {
  console.error(
    "Usage: npm run billing:reconcile -- <telegram_payment_charge_id> [--refund-stars]",
  );
  process.exit(1);
}

const databaseUrl = process.env.DATABASE_URL;
const sqlitePath = process.env.DATABASE_PATH ?? ".data/chatlens.db";
const repo = await createRepository({
  ...(databaseUrl ? { databaseUrl } : { sqlitePath }),
});

try {
  const payment = await repo.getPayment(chargeId);
  if (!payment) {
    console.error(`payment not found: ${chargeId}`);
    process.exit(1);
  }
  if (refundStars) {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    if (!token) {
      console.error("TELEGRAM_BOT_TOKEN is required for --refund-stars");
      process.exit(1);
    }
    const api = new TelegramApi({ token });
    await api.refundStarPayment(payment.telegramUserId, chargeId);
    console.log(`Telegram Stars refunded for user ${payment.telegramUserId}`);
  }
  const refunded = await repo.refundPayment(chargeId, new Date());
  if (!refunded) {
    console.error(`payment not found during local reconciliation: ${chargeId}`);
    process.exit(1);
  }
  console.log(
    `local entitlement reconciled: board=${refunded.boardId} charge=${chargeId} refunded_at=${refunded.refundedAt}`,
  );
} finally {
  await repo.close();
}
