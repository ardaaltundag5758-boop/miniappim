import 'dotenv/config';
import { app, config } from './app.js';

if (config.nodeEnv === 'production') {
  const required = ['APP_URL','BOT_TOKEN','BOT_USERNAME','TELEGRAM_WEBHOOK_SECRET','ADMIN_TELEGRAM_ID','SUPABASE_URL','SUPABASE_SERVICE_ROLE_KEY'];
  const missing = required.filter(key => !process.env[key]);
  if (missing.length) {
    console.error(`Missing required production environment variables: ${missing.join(', ')}`);
    process.exit(1);
  }
  let parsedAppUrl;
  try { parsedAppUrl = new URL(config.appUrl); } catch { parsedAppUrl = null; }
  if (!parsedAppUrl || parsedAppUrl.protocol !== 'https:' || parsedAppUrl.origin !== config.appUrl) {
    console.error('APP_URL must be the exact public HTTPS origin (no path or trailing slash).');
    process.exit(1);
  }
  if (!/^\d{5,20}$/.test(config.adminTelegramId)) {
    console.error('ADMIN_TELEGRAM_ID must be a numeric Telegram user ID.');
    process.exit(1);
  }
  if (!/^[A-Za-z0-9_]{5,32}$/.test(config.botUsername)) {
    console.error('BOT_USERNAME must be the bot username without @.');
    process.exit(1);
  }
  if (!/^[A-Za-z0-9_-]{32,256}$/.test(config.webhookSecret)) {
    console.error('TELEGRAM_WEBHOOK_SECRET must be a random 32+ character URL-safe secret.');
    process.exit(1);
  }
}

app.listen(config.port, '0.0.0.0', () => {
  console.log(`Airdrop Noktası Rewards listening on port ${config.port}`);
});
