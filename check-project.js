import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HttpError, validateTelegramInitData } from '../server/telegram-auth.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = relative => readFile(path.join(root, relative), 'utf8');
const checks = [];
function check(name, fn) {
  fn();
  checks.push(name);
}
function signInitData(fields, botToken) {
  const entries = Object.entries(fields).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  const dataCheckString = entries.map(([key, value]) => `${key}=${value}`).join('\n');
  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const hash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');
  const params = new URLSearchParams(entries);
  params.set('hash', hash);
  return params.toString();
}

const botToken = '123456:TEST_TOKEN_NOT_FOR_PRODUCTION';
const now = Math.floor(Date.now() / 1000);
const validFields = {
  auth_date: String(now),
  query_id: 'AAE-test-query',
  start_param: 'ref_123456789',
  user: JSON.stringify({ id: 987654321, first_name: 'Test User', username: 'test_user', language_code: 'tr' })
};
const validInitData = signInitData(validFields, botToken);

check('Telegram initData HMAC accepts valid signed payload', () => {
  const parsed = validateTelegramInitData(validInitData, botToken, 3600);
  assert.equal(parsed.user.id, '987654321');
  assert.equal(parsed.user.username, 'test_user');
  assert.equal(parsed.startParam, 'ref_123456789');
});

check('Telegram initData HMAC rejects a modified user field', () => {
  const tampered = validInitData.replace('Test+User', 'Other+User');
  assert.throws(() => validateTelegramInitData(tampered, botToken, 3600), error => error instanceof HttpError && error.status === 401);
});

check('Telegram initData rejects expired auth_date', () => {
  const expired = signInitData({ ...validFields, auth_date: String(now - 3601) }, botToken);
  assert.throws(() => validateTelegramInitData(expired, botToken, 3600), error => error instanceof HttpError && error.code === 'INIT_DATA_EXPIRED');
});

check('Telegram initData rejects duplicate fields', () => {
  assert.throws(() => validateTelegramInitData(`${validInitData}&auth_date=${now}`, botToken, 3600), error => error instanceof HttpError && error.code === 'INIT_DATA_DUPLICATE_FIELD');
});

const html = await read('public/index.html');
const client = await read('public/app.js');
const server = await read('server/app.js');
const auth = await read('server/telegram-auth.js');
const schema = await read('supabase/schema.sql');
const seed = await read('supabase/seed.sql');
const deploy = await read('README_DEPLOY.md');
const tonProof = await read('server/ton-proof.js');
const gitignore = await read('.gitignore');
const envExample = await read('.env.example');
const dockerfile = await read('Dockerfile');
const render = await read('render.yaml');
const manifest = JSON.parse(await read('public/tonconnect-manifest.json'));

check('No mock/demo balances, users, tasks, storage or preview bypass in client bundle', () => {
  const forbidden = [/mockUsers/i, /mockTasks/i, /mockTransactions/i, /DEMO_MODE/i, /localStorage/i, /12\.80/, /87\.20/, /PREVIEW MODE/i, /ÖNİZLEME MODU/i];
  for (const pattern of forbidden) {
    assert.equal(pattern.test(client + '\n' + html), false, `Found forbidden client token: ${pattern}`);
  }
  assert.match(html, /id="launchGate"/);
  assert.match(html, /id="appShell" hidden/);
});

check('Every API request authenticates with raw Telegram initData header', () => {
  assert.match(client, /headers\.set\('X-Telegram-Init-Data',\s*rawInitData\)/);
  assert.match(auth, /x-telegram-init-data/i);
  assert.match(server, /telegramAuth\(/);
});

check('Production UI only boots with Telegram WebApp initData', () => {
  assert.match(client, /if\s*\(!telegram\s*\|\|\s*!rawInitData\)\s*\{\s*gate\(\)/);
  assert.doesNotMatch(client, /Guest|fake|mock/i);
});

check('Carousel has one full-width clipped track and pointer/swipe lifecycle', () => {
  assert.match(html, /\.campaign-viewport\{width:100%;overflow:hidden[^}]*touch-action:pan-y/);
  assert.match(html, /\.campaign-track\{display:flex;width:100%/);
  assert.match(html, /\.campaign\{flex:0 0 100%;width:100%;min-width:100%/);
  for (const eventName of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) assert.ok(client.includes(`'${eventName}'`));
  assert.match(client, /Math\.max\(40,\s*viewport\.clientWidth\s*\*\s*0\.18\)/);
  assert.match(client, /setTimeout\(\(\)\s*=>/);
  assert.match(client, /document\.hidden/);
  assert.match(client, /suppressCampaignClickUntil/);
  assert.match(client, /viewport\.addEventListener\('click'/);
});

check('Economic state is created and modified only by SQL server RPCs', () => {
  for (const table of ['users', 'referrals', 'tasks', 'user_tasks', 'transactions', 'withdrawals', 'banners', 'app_config']) {
    assert.match(schema, new RegExp(`create table if not exists public\\.${table}\\b`, 'i'));
  }
  assert.match(schema, /enable row level security/i);
  assert.match(schema, /revoke all on table public\.%I from public, anon, authenticated/i);
  assert.match(schema, /grant all on table public\.%I to service_role/i);
  assert.match(server, /SUPABASE_SERVICE_ROLE_KEY/);
  assert.doesNotMatch(client, /SUPABASE_SERVICE_ROLE_KEY|BOT_TOKEN/);
  assert.doesNotMatch(seed, /insert into public\.(users|referrals|transactions|withdrawals)/i);
});

check('Seed contains only configurable economics, banners and tasks without account seed data', () => {
  assert.match(seed, /referral_reward_usd/);
  assert.match(seed, /@AirdropNoktasiDuyuru/);
  assert.match(seed, /join_channel/);
  assert.match(seed, /connect_wallet/);
  assert.match(seed, /insert into public\.banners/i);
});

check('Channel membership and leave checks use the Supabase-configured channel', () => {
  assert.match(server, /getConfiguredChannelUsername/);
  assert.match(server, /channelUsername = await getConfiguredChannelUsername\(\)/);
  assert.match(server, /getConfiguredChannelUsername\(\)\)\.toLowerCase\(\)/);
  assert.match(server, /const isMember = await verifyChannelMember\(u\.id\)/);
  assert.match(schema, /fraud_debt_usd=fraud_debt_usd\+greatest\(0,v_task_reward-v_task_deduct\)/i);
  assert.match(schema, /reward_gross_usd numeric\(14,2\)/i);
  assert.match(schema, /select ut\.id as user_task_id, ut\.reward_gross_usd/i);
  assert.match(schema, /fraud_debt_usd=fraud_debt_usd\+greatest\(0,v_ref\.reward_amount-v_ref_deduct\)/i);
});

check('Server validates TON proof and consumes one-time challenge via SQL', () => {
  assert.match(tonProof, /TON_PROOF_PREFIX/);
  assert.match(tonProof, /domainSignVerify/);
  assert.match(tonProof, /WALLET_TG_TRAMPOLINE_HASH/);
  assert.match(schema, /delete from public\.ton_proof_challenges[\s\S]*?returning payload into v_challenge/i);
  assert.match(client, /\/api\/ton-proof\/verify/);
  assert.match(client, /function canonicalTonAddress/);
});

check('Deployment secrets are excluded and required deployment files exist', () => {
  assert.match(gitignore, /^\.env$/m);
  assert.match(gitignore, /^\.env\.\*$/m);
  assert.match(envExample, /SUPABASE_SERVICE_ROLE_KEY=/);
  assert.match(dockerfile, /NODE_ENV=production/);
  assert.match(render, /runtime: docker/);
  assert.match(deploy, /Supabase/);
  assert.match(deploy, /BotFather/);
  assert.match(deploy, /live acceptance checklist/i);
  assert.equal(typeof manifest.url, 'string');
  assert.equal(typeof manifest.iconUrl, 'string');
  assert.match(html, /@tonconnect\/ui@6\.2\.1/);
  assert.match(server, /Access-Control-Allow-Origin/);
  assert.match(server, /Cross-Origin-Resource-Policy/);
  assert.match(server, /Cache-Control', 'no-store'/);
  assert.match(client, /appData\.stats\.total_referrals/);
  assert.match(client, /ref\.referred\?\.photo_url/);
});

console.log(`Project checks passed: ${checks.length}`);
for (const name of checks) console.log(`✓ ${name}`);
