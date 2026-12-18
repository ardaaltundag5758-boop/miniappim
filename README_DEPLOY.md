# Airdrop Noktası Rewards — production setup

This repository is a vanilla HTML/CSS/JavaScript Telegram Mini App served by a Node.js 22 + Express backend. It is intentionally not a React/Vite project; the original approved design was a single-file web prototype, so the production work preserves that UI instead of rewriting the screens.

## Important hosting note

GitHub Pages is static hosting only. It cannot safely run this Node API, protect `SUPABASE_SERVICE_ROLE_KEY`, validate Telegram `initData`, receive a Telegram webhook, or atomically write rewards. Use GitHub as the source repository and deploy this repo as a Docker web service (the included `render.yaml`/`Dockerfile` targets Render). The deployed Render HTTPS URL is the Mini App URL and `APP_URL`.

## 1. Supabase database

1. Create a Supabase project.
2. Open **SQL Editor**.
3. Paste and run `supabase/schema.sql` first.
4. Paste and run `supabase/seed.sql` second.
5. In **Project Settings → API**, copy the Project URL and the `service_role` secret key. Put these only in the backend environment variables. Never put the service-role key in HTML, JavaScript, `VITE_*`, or GitHub.

The seed contains app configuration, campaign banners, and the two initial tasks only. It does not insert users, referrals, balances, transactions, or withdrawals. To change the channel, update `app_config.channel_username`; the task checker and member-leave webhook read this setting from Supabase.

Default economics are stored in the single `app_config` row: referral reward $0.50, channel task $0.20, wallet connection task $0.25, minimum withdrawal $5.00, zero-day hold, and zero weekly prize pool. Change those values in Supabase `app_config`; the task reward trigger synchronizes the two task rows. These are starting settings, not promised/guaranteed payouts. Confirm the budget and terms before launch.

## 2. GitHub → Render deployment

1. Upload/commit the project files from this archive to the root of your GitHub repository. `public/index.html` must remain in `public/`.
2. In Render choose **New → Blueprint** and connect the GitHub repository, or create a Web Service with **Docker** runtime using the root `Dockerfile`.
3. Add every environment variable below in Render. Do not commit a real `.env` file.
4. Deploy. Check `https://YOUR-RENDER-URL/health` returns `{ "ok": true, ... }`.
5. Set `APP_URL` to the exact deployed HTTPS origin (no trailing slash). The route `/tonconnect-manifest.json` dynamically returns a correct manifest with the app's actual domain and `/airdrop-icon.png`.
6. The app is same-origin with its API. Do not put it on GitHub Pages while the API is deployed elsewhere; that would require a separate secure API origin/CORS setup and the manifest must still use the public Mini App domain.

## 3. Required backend environment variables

- `NODE_ENV=production`
- `PORT` (Render supplies this automatically)
- `APP_URL=https://your-service.onrender.com`
- `BOT_TOKEN` — token from BotFather (secret)
- `BOT_USERNAME` — bot username without `@`
- `BOT_APP_SHORT_NAME` — optional; set only if you created a named Mini App in BotFather
- `TELEGRAM_WEBHOOK_SECRET` — random secret token (use a long random value)
- `TG_INIT_DATA_MAX_AGE_SECONDS=3600`
- `CHANNEL_USERNAME=@AirdropNoktasiDuyuru` (fallback; `app_config.channel_username` in Supabase is the runtime source of truth)
- `ADMIN_TELEGRAM_ID` — numeric Telegram ID allowed to process withdrawals
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY` — secret; backend only
- `TON_NETWORK=-239` (TON mainnet)
- `TONCENTER_ENDPOINT=https://toncenter.com/api/v2/jsonRPC`
- `TONCENTER_API_KEY` — recommended for reliable mainnet WalletTg public-key reads; obtain a TON Center API key and keep it server-side

`SUPABASE_SERVICE_ROLE_KEY`, `BOT_TOKEN`, webhook secret and TON Center API key must never be placed in client code or sent to the browser.

## 4. Telegram / BotFather configuration

1. Add the bot as an **administrator** of `@AirdropNoktasiDuyuru`. It needs to be able to receive channel membership updates; `getChatMember` is only guaranteed for other users when the bot is an administrator.
2. In BotFather choose the bot and configure its Mini App / Menu Button. Use `/setmenubutton`, select the bot, set button text (for example `Open Rewards`) and provide the exact `APP_URL` from Render. If you instead use a named Mini App, set `BOT_APP_SHORT_NAME` to its exact short name.
3. Configure the webhook. Replace the placeholders and execute this from a trusted terminal (do not paste the token into a public chat):

```bash
curl -X POST "https://api.telegram.org/bot$BOT_TOKEN/setWebhook" \
  -H "Content-Type: application/json" \
  -d '{"url":"'"$APP_URL"'/api/telegram/webhook","secret_token":"'"$TELEGRAM_WEBHOOK_SECRET"'","allowed_updates":["message","chat_member"]}'
```

4. Check the webhook response is `ok: true`. `/start` replies with a Mini App launch link; `chat_member` updates reverse channel-task/referral rewards when a referred member leaves.
5. For referral links, the backend builds `https://t.me/<BOT_USERNAME>?startapp=ref_<telegram_id>` (or adds the short name when `BOT_APP_SHORT_NAME` is set).

## 5. TON Connect notes

- The browser uses the pinned vanilla JavaScript package `@tonconnect/ui@6.2.1` (not React, because the approved project is vanilla HTML/JS) and requests a fresh, server-issued `ton_proof` challenge on connection. The manifest and icon endpoints allow the cross-origin GET required by TON Connect wallets; the icon is a 180×180 PNG.
- The backend verifies the address derived from `walletStateInit`, the dApp domain, network, timestamp, signature and single-use challenge.
- The verifier supports Telegram's `WalletTg` trampoline (using a live `get_public_key()` call against the active mainnet contract) and standard Wallet V4 R2, following TON's current `ton_proof` message construction and key-selection guidance. Unknown wallet contract code hashes are rejected; no reward is issued on an unverified address. Extend the reviewed wallet-code allowlist before accepting additional wallet types.
- A stored, previously verified wallet address remains usable for withdrawal requests even if the client-side TON Connect session is restored or disconnected. Changing the wallet requires a fresh proof.
- Withdrawal is manual. The backend reserves the balance on request; an admin sends TON outside the app, then records the transaction hash when approving. Rejection automatically refunds the reserved amount. This service does not send blockchain transactions itself.

## 6. Admin withdrawal review

The admin endpoints require a Telegram `initData` signed session whose user ID equals `ADMIN_TELEGRAM_ID`:

- `GET /api/admin/withdrawals?status=pending`
- `POST /api/admin/withdrawals/:id/review` with `{ "decision":"approved", "tx_hash":"<TON transaction hash>" }`
- `POST /api/admin/withdrawals/:id/review` with `{ "decision":"rejected" }`

On approval, make the manual TON transfer first, then submit its transaction hash. On rejection the SQL transaction returns the reserved balance to the user's available balance. No client-supplied user ID or reward amount is accepted for admin operations.

## 7. Build and test

```bash
npm install
npm run build
npm start
```

The `build` script performs Node syntax checks and project/security smoke tests (13 checks). It does not contact Telegram, Supabase, TON Center, or prove live deployment connectivity. A completed build is not a substitute for a production acceptance test with the real BotFather token, Supabase project, live channel membership and real TON WalletTg connection.

## 8. Live acceptance checklist

1. Open the HTTPS app from the Telegram bot menu; opening the URL in a normal browser must show the Telegram-only gate. Tampered/expired `initData` must return `401`.
2. Join the announcement channel through the task, verify membership, then confirm a single task reward and referral reward are written to Supabase once. Try leaving the channel; `chat_member` webhook should reverse the rewards and prevent repeat completion.
3. Connect Telegram Wallet with TON Connect; confirm `ton_proof` verifies and the wallet address is saved. Try a wallet with an unsupported contract; it must fail closed and grant no reward.
4. Create a withdrawal above the configured minimum. Verify the available balance is reserved, pending request is listed, admin can approve/reject, approval stores tx hash, and rejection refunds once.
5. Change language TR/EN, test campaign swipe/dots/autoplay pause/resume, review real referral and leaderboard records, check mobile safe areas, and confirm no demo data appears.

## Security / operational checklist before announcing publicly

- Set real legal terms, privacy/KVKK notice, age eligibility and contact/support details.
- Verify the final reward budget and payout process; demo defaults are not a payout commitment.
- Review rate limits and monitor Render/Supabase logs. Configure backups and alerting.
- Use a custom domain only if owned. The `onrender.com` service URL already provides HTTPS.
