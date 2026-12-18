import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { telegramAuth, HttpError } from './telegram-auth.js';
import { newTonProofPayload, validateTonProofBody, verifyTonProof } from './ton-proof.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const publicDir = path.join(projectRoot, 'public');

const config = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT || 3000),
  appUrl: (process.env.APP_URL || '').replace(/\/$/, ''),
  botToken: process.env.BOT_TOKEN || '',
  botUsername: (process.env.BOT_USERNAME || '').replace(/^@/, ''),
  botAppShortName: process.env.BOT_APP_SHORT_NAME || '',
  webhookSecret: process.env.TELEGRAM_WEBHOOK_SECRET || '',
  adminTelegramId: process.env.ADMIN_TELEGRAM_ID || '',
  supabaseUrl: process.env.SUPABASE_URL || '',
  supabaseServiceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY || '',
  channelUsername: process.env.CHANNEL_USERNAME || '@AirdropNoktasiDuyuru',
  maxInitAge: Number(process.env.TG_INIT_DATA_MAX_AGE_SECONDS || 3600),
  tonNetwork: process.env.TON_NETWORK || '-239'
};

let supabase;
function db() {
  if (!config.supabaseUrl || !config.supabaseServiceRoleKey) {
    throw new HttpError(503, 'Veritabanı henüz yapılandırılmadı. Yönetici Supabase ortam değişkenlerini tamamlamalı.', 'DATABASE_NOT_CONFIGURED');
  }
  if (!supabase) {
    supabase = createClient(config.supabaseUrl, config.supabaseServiceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
    });
  }
  return supabase;
}

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", 'https://telegram.org', 'https://unpkg.com'],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'data:', 'https:', 'blob:'],
      connectSrc: ["'self'", 'https:', 'wss:', 'https://raw.githubusercontent.com'],
      frameSrc: ['https://*.ton.org', 'https://*.tonkeeper.com', 'https://wallet.ton.org'],
      fontSrc: ["'self'", 'data:'],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      frameAncestors: ["'self'", 'https://web.telegram.org', 'https://*.telegram.org']
    }
  },
  crossOriginEmbedderPolicy: false,
  crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' }
}));
app.use(express.json({ limit: '96kb' }));
app.use(express.urlencoded({ extended: false, limit: '16kb' }));
app.use('/api', (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
app.use('/api', rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: 'draft-8', legacyHeaders: false }));

const auth = telegramAuth({ botToken: config.botToken, maxAgeSeconds: config.maxInitAge });
const tonProofLimiter = rateLimit({ windowMs: 60_000, limit: 8, standardHeaders: 'draft-8', legacyHeaders: false });

function throwDb(error, fallback = 'Veritabanı işlemi başarısız oldu.') {
  if (!error) return;
  const msg = String(error.message || fallback);
  const mapping = {
    TASK_NOT_FOUND: [404, 'Görev bulunamadı veya artık aktif değil.'],
    TASK_ALREADY_COMPLETED: [409, 'Bu görev daha önce tamamlanmış.'],
    USER_NOT_FOUND: [404, 'Kullanıcı kaydı bulunamadı.'],
    TON_PROOF_CHALLENGE_INVALID: [409, 'Cüzdan doğrulama kodunun süresi doldu veya daha önce kullanıldı.'],
    WALLET_TASK_NOT_FOUND: [503, 'Cüzdan görevi veritabanında bulunamadı.'],
    INVALID_AMOUNT: [400, 'Geçerli bir tutar girin.'],
    WALLET_NOT_CONNECTED: [409, 'Önce TON cüzdanınızı doğrulayarak bağlayın.'],
    MIN_WITHDRAW_NOT_MET: [400, 'Minimum çekim tutarına ulaşmadınız.'],
    INSUFFICIENT_BALANCE: [400, 'Çekilebilir bakiyeniz yetersiz.'],
    INVALID_DECISION: [400, 'Geçersiz yönetici kararı.'],
    TX_HASH_REQUIRED: [400, 'Onay için TON işlem hash değeri gerekli.'],
    WITHDRAWAL_NOT_FOUND: [404, 'Çekim talebi bulunamadı.'],
    WITHDRAWAL_ALREADY_PROCESSED: [409, 'Bu çekim talebi daha önce işlenmiş.']
  };
  for (const [key, [status, message]] of Object.entries(mapping)) {
    if (msg.includes(key)) throw new HttpError(status, message, key);
  }
  console.error('Supabase operation error:', error);
  throw new HttpError(500, fallback, 'DATABASE_OPERATION_FAILED');
}

async function rpc(name, args) {
  const { data, error } = await db().rpc(name, args);
  throwDb(error);
  return data;
}

async function getUser(userId) {
  const { data, error } = await db().from('users').select('*').eq('id', userId).single();
  throwDb(error, 'Kullanıcı bilgileri alınamadı.');
  return data;
}

async function telegramApi(method, body) {
  if (!config.botToken) throw new HttpError(503, 'Telegram botu yapılandırılmamış.', 'TELEGRAM_NOT_CONFIGURED');
  const response = await fetch(`https://api.telegram.org/bot${config.botToken}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000)
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.ok) {
    const description = payload?.description || `Telegram API ${method} failed`;
    throw new HttpError(503, description, 'TELEGRAM_API_ERROR');
  }
  return payload.result;
}

async function getConfiguredChannelUsername() {
  const { data, error } = await db().from('app_config').select('channel_username').eq('id', true).single();
  throwDb(error, 'Kanal ayarı okunamadı. supabase/seed.sql dosyasını çalıştırın.');
  const channel = String(data?.channel_username || config.channelUsername).trim();
  if (!channel) throw new HttpError(503, 'Duyuru kanalı yapılandırılmamış.', 'CHANNEL_NOT_CONFIGURED');
  return channel;
}

async function verifyChannelMember(telegramId) {
  const channelUsername = await getConfiguredChannelUsername();
  let member;
  try {
    member = await telegramApi('getChatMember', {
      chat_id: channelUsername,
      user_id: Number(telegramId)
    });
  } catch (error) {
    if (error instanceof HttpError) {
      throw new HttpError(503, 'Kanal üyeliği kontrol edilemedi. Botun @AirdropNoktasiDuyuru kanalında yönetici olduğundan emin olun.', 'CHANNEL_CHECK_UNAVAILABLE');
    }
    throw error;
  }
  return ['creator', 'administrator', 'member'].includes(member.status) || (member.status === 'restricted' && member.is_member === true);
}

function onlyAdmin(req) {
  if (!config.adminTelegramId) throw new HttpError(503, 'ADMIN_TELEGRAM_ID ayarlanmamış.', 'ADMIN_NOT_CONFIGURED');
  if (req.telegram.user.id !== String(config.adminTelegramId)) throw new HttpError(403, 'Bu işlem için yönetici yetkisi gerekiyor.', 'ADMIN_ONLY');
}

async function bootstrapFor(req) {
  const telegramUser = req.telegram.user;
  const startMatch = /^ref_(\d{5,20})$/.exec(req.telegram.startParam || '');
  let referrerTelegramId = null;
  if (startMatch) {
    try {
      const candidate = BigInt(startMatch[1]);
      if (candidate > 0n && candidate <= 9223372036854775807n) referrerTelegramId = candidate.toString();
    } catch { /* Ignore malformed Telegram start parameters. */ }
  }
  const userId = await rpc('register_telegram_user', {
    p_telegram_id: telegramUser.id,
    p_username: telegramUser.username,
    p_first_name: telegramUser.first_name,
    p_photo_url: telegramUser.photo_url,
    p_language: telegramUser.language_code?.toLowerCase().startsWith('en') ? 'en' : 'tr',
    p_referrer_telegram_id: referrerTelegramId
  });

  const user = await getUser(userId);
  const client = db();
  const [configRes, bannersRes, tasksRes, userTasksRes, referralsRes, txRes, withdrawalsRes, leaderboardRes, dashboardStatsRes] = await Promise.all([
    client.from('app_config').select('referral_reward_usd,channel_join_reward_usd,wallet_task_reward_usd,min_withdraw_usd,channel_username,weekly_prize_pool_usd,hold_days,bot_username,app_short_name').eq('id', true).single(),
    client.from('banners').select('id,badge_tr,badge_en,title_tr,title_en,subtitle_tr,subtitle_en,action_type,action_target,gradient_style,sort_order').eq('is_active', true).order('sort_order'),
    client.from('tasks').select('id,code,title_tr,title_en,description_tr,description_en,task_type,target_url,reward_amount,sort_order').eq('is_active', true).order('sort_order'),
    client.from('user_tasks').select('task_id,status,completed_at').eq('user_id', userId),
    client.from('referrals').select('id,status,reward_amount,created_at,referred:users!referrals_referred_id_fkey(username,first_name,photo_url)').eq('referrer_id', userId).order('created_at', { ascending: false }).limit(50),
    client.from('transactions').select('id,type,amount,description_tr,description_en,status,created_at').eq('user_id', userId).order('created_at', { ascending: false }).limit(50),
    client.from('withdrawals').select('id,amount,status,tx_hash,created_at,processed_at').eq('user_id', userId).order('created_at', { ascending: false }).limit(30),
    client.rpc('get_leaderboard', { p_limit: 100 }),
    client.rpc('get_user_dashboard_stats', { p_user_id: userId })
  ]);
  for (const result of [configRes,bannersRes,tasksRes,userTasksRes,referralsRes,txRes,withdrawalsRes,leaderboardRes,dashboardStatsRes]) throwDb(result.error, 'Uygulama verileri yüklenemedi.');
  if (!configRes.data) throw new HttpError(503, 'app_config kaydı bulunamadı. supabase/seed.sql dosyasını çalıştırın.', 'APP_CONFIG_MISSING');

  const userTaskMap = new Map((userTasksRes.data || []).map(row => [row.task_id, row]));
  const tasks = (tasksRes.data || []).map(task => ({ ...task, user_status: userTaskMap.get(task.id)?.status || 'pending' }));
  const leaderboard = leaderboardRes.data || [];
  const myRankRow = leaderboard.find(row => row.user_id === userId);
  const dashboardStats = dashboardStatsRes.data || {};
  const verifiedReferrals = Number(dashboardStats.verified_referrals || 0);
  const botName = configRes.data.bot_username || config.botUsername;
  const miniAppShortName = configRes.data.app_short_name || config.botAppShortName;
  const referralLink = botName
    ? `https://t.me/${String(botName).replace(/^@/,'')}${miniAppShortName ? `/${miniAppShortName}` : ''}?startapp=ref_${telegramUser.id}`
    : null;

  return {
    user: {
      id: user.id,
      telegram_id: String(user.telegram_id),
      username: user.username,
      first_name: user.first_name,
      photo_url: user.photo_url,
      ton_wallet_address: user.ton_wallet_address,
      balance_available: Number(user.balance_available),
      balance_pending: Number(user.balance_pending),
      total_earned_usd: Number(user.total_earned_usd),
      referral_count: Number(user.referral_count),
      language: user.language,
      fraud_debt_usd: Number(user.fraud_debt_usd)
    },
    config: {
      referral_reward_usd: Number(configRes.data.referral_reward_usd),
      channel_join_reward_usd: Number(configRes.data.channel_join_reward_usd),
      wallet_task_reward_usd: Number(configRes.data.wallet_task_reward_usd),
      min_withdraw_usd: Number(configRes.data.min_withdraw_usd),
      channel_username: configRes.data.channel_username,
      weekly_prize_pool_usd: Number(configRes.data.weekly_prize_pool_usd),
      hold_days: Number(configRes.data.hold_days)
    },
    banners: bannersRes.data || [],
    tasks,
    referrals: referralsRes.data || [],
    transactions: txRes.data || [],
    withdrawals: withdrawalsRes.data || [],
    leaderboard,
    stats: {
      total_referrals: Number(dashboardStats.total_referrals || 0),
      verified_referrals: verifiedReferrals,
      referral_earnings: Number(dashboardStats.referral_earnings || 0),
      rank: dashboardStats.rank ? Number(dashboardStats.rank) : (myRankRow?.rank || null)
    },
    referral_link: referralLink
  };
}

app.get('/health', (_req, res) => res.json({ ok: true, service: 'airdrop-noktasi-rewards', runtime: 'node-express' }));

// Dynamic TON Connect manifest. APP_URL must be the public HTTPS origin.
app.options('/tonconnect-manifest.json', (_req, res) => {
  res.set({
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
  }).sendStatus(204);
});
app.get('/tonconnect-manifest.json', (_req, res) => {
  if (!config.appUrl || !config.appUrl.startsWith('https://')) return res.status(503).json({ error: 'APP_URL must be configured with the production HTTPS origin.' });
  res.set({
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
    'Cross-Origin-Resource-Policy': 'cross-origin',
    'Cache-Control': 'public, max-age=300'
  });
  res.json({ url: config.appUrl, name: 'Airdrop Noktası Rewards', iconUrl: `${config.appUrl}/airdrop-icon.png` });
});
// TON Connect wallets fetch the 180x180 PNG icon cross-origin.
app.use('/airdrop-icon.png', (_req, res, next) => {
  res.set({
    'Access-Control-Allow-Origin': '*',
    'Cross-Origin-Resource-Policy': 'cross-origin',
    'Cache-Control': 'public, max-age=86400'
  });
  next();
});

app.post('/api/bootstrap', auth, async (req, res, next) => {
  try { res.json(await bootstrapFor(req)); }
  catch (error) { next(error); }
});

app.post('/api/tasks/:taskId/complete', auth, async (req, res, next) => {
  try {
    const { data: task, error } = await db().from('tasks').select('id,code,task_type,target_url,is_active').eq('id', req.params.taskId).single();
    throwDb(error, 'Görev bulunamadı.');
    if (!task.is_active) throw new HttpError(404, 'Bu görev artık aktif değil.', 'TASK_INACTIVE');
    if (task.task_type === 'connect_wallet') throw new HttpError(409, 'Bu görev için TON Connect ile cüzdan sahipliğini doğrulayın.', 'WALLET_PROOF_REQUIRED');
    if (task.task_type !== 'channel_join') throw new HttpError(409, 'Bu görev için doğrulama sağlayıcısı henüz yapılandırılmadı.', 'TASK_PROVIDER_NOT_CONFIGURED');
    const isMember = await verifyChannelMember(req.telegram.user.id);
    if (!isMember) throw new HttpError(409, 'Önce duyuru kanalına katılın, ardından üyeliğinizi tekrar kontrol edin.', 'CHANNEL_MEMBERSHIP_REQUIRED');
    const user = await getUser(await rpc('register_telegram_user', {
      p_telegram_id: req.telegram.user.id,
      p_username: req.telegram.user.username,
      p_first_name: req.telegram.user.first_name,
      p_photo_url: req.telegram.user.photo_url,
      p_language: req.telegram.user.language_code?.startsWith('en') ? 'en' : 'tr',
      p_referrer_telegram_id: null
    }));
    const result = await rpc('complete_channel_join', { p_user_id: user.id, p_task_id: task.id });
    res.json({ ok: true, result });
  } catch (error) { next(error); }
});

app.post('/api/ton-proof/payload', tonProofLimiter, auth, async (req, res, next) => {
  try {
    const telegramUser = req.telegram.user;
    const userId = await rpc('register_telegram_user', {
      p_telegram_id: telegramUser.id, p_username: telegramUser.username,
      p_first_name: telegramUser.first_name, p_photo_url: telegramUser.photo_url,
      p_language: telegramUser.language_code?.startsWith('en') ? 'en' : 'tr', p_referrer_telegram_id: null
    });
    await db().from('ton_proof_challenges').delete().lt('expires_at', new Date().toISOString());
    const payload = newTonProofPayload();
    const { error } = await db().from('ton_proof_challenges').insert({
      payload, user_id: userId, expires_at: new Date(Date.now() + 5 * 60_000).toISOString()
    });
    throwDb(error, 'Cüzdan doğrulama isteği oluşturulamadı.');
    res.json({ payload });
  } catch (error) { next(error); }
});

app.post('/api/ton-proof/verify', tonProofLimiter, auth, async (req, res, next) => {
  try {
    if (!config.appUrl.startsWith('https://')) throw new HttpError(503, 'TON Connect için APP_URL HTTPS olarak ayarlanmalı.', 'APP_URL_NOT_CONFIGURED');
    const body = validateTonProofBody(req.body);
    const domain = new URL(config.appUrl).hostname;
    const verified = await verifyTonProof(body, domain, config.tonNetwork);
    if (body.proof.payload.length > 128) throw new HttpError(400, 'Cüzdan doğrulama verisi geçersiz.', 'TON_PROOF_INVALID');

    const telegramUser = req.telegram.user;
    const userId = await rpc('register_telegram_user', {
      p_telegram_id: telegramUser.id, p_username: telegramUser.username,
      p_first_name: telegramUser.first_name, p_photo_url: telegramUser.photo_url,
      p_language: telegramUser.language_code?.startsWith('en') ? 'en' : 'tr', p_referrer_telegram_id: null
    });
    const { data: task, error } = await db().from('tasks').select('id').eq('code','connect_wallet').eq('is_active',true).single();
    throwDb(error, 'Cüzdan görevi veritabanında yok. seed.sql dosyasını çalıştırın.');
    const result = await rpc('complete_wallet_connection', {
      p_user_id: userId,
      p_payload: body.proof.payload,
      p_wallet_address: verified.friendlyAddress,
      p_task_id: task.id
    });
    res.json({ ok: true, address: verified.friendlyAddress, network: verified.network, task_rewarded: result.task_rewarded });
  } catch (error) { next(error); }
});

app.post('/api/profile/language', auth, async (req, res, next) => {
  try {
    const language = req.body?.language;
    if (!['tr','en'].includes(language)) throw new HttpError(400, 'Language must be tr or en.', 'INVALID_LANGUAGE');
    const u = req.telegram.user;
    const { error } = await db().from('users').update({ language }).eq('telegram_id', u.id);
    throwDb(error, 'Dil tercihi kaydedilemedi.');
    res.json({ ok: true, language });
  } catch (error) { next(error); }
});

app.post('/api/wallet/disconnect', auth, async (req, res, next) => {
  try {
    const u = req.telegram.user;
    const userId = await rpc('register_telegram_user', { p_telegram_id:u.id,p_username:u.username,p_first_name:u.first_name,p_photo_url:u.photo_url,p_language:u.language_code?.startsWith('en')?'en':'tr',p_referrer_telegram_id:null });
    await rpc('disconnect_wallet', { p_user_id: userId });
    res.json({ ok: true });
  } catch (error) { next(error); }
});

const withdrawalSchema = z.object({ amount: z.union([z.number(), z.string()]).transform(Number).refine(n => Number.isFinite(n) && n > 0 && Number.isSafeInteger(Math.round(n * 100)), 'Invalid amount') });
app.post('/api/withdrawals', auth, async (req, res, next) => {
  try {
    const parsed = withdrawalSchema.safeParse(req.body || {});
    if (!parsed.success) throw new HttpError(400, 'Çekim tutarı geçersiz.', 'INVALID_AMOUNT');
    const u = req.telegram.user;
    const userId = await rpc('register_telegram_user', { p_telegram_id:u.id,p_username:u.username,p_first_name:u.first_name,p_photo_url:u.photo_url,p_language:u.language_code?.startsWith('en')?'en':'tr',p_referrer_telegram_id:null });
    const isMember = await verifyChannelMember(u.id);
    if (!isMember) {
      await rpc('revoke_rewards_for_channel_leave', { p_referred_telegram_id: String(u.id) });
      throw new HttpError(403, 'Önce duyuru kanalına katılın, ardından üyeliğinizi tekrar kontrol edin.', 'CHANNEL_MEMBERSHIP_REQUIRED');
    }
    const withdrawalId = await rpc('create_withdrawal', { p_user_id: userId, p_amount: Math.round(parsed.data.amount * 100) / 100 });
    res.status(201).json({ ok: true, withdrawal_id: withdrawalId });
  } catch (error) { next(error); }
});

app.get('/api/admin/withdrawals', auth, async (req, res, next) => {
  try {
    onlyAdmin(req);
    const status = req.query.status === 'approved' || req.query.status === 'rejected' ? req.query.status : 'pending';
    const { data, error } = await db().from('withdrawals').select('*,users!withdrawals_user_id_fkey(telegram_id,username,first_name)').eq('status', status).order('created_at', { ascending: true }).limit(100);
    throwDb(error, 'Çekim talepleri alınamadı.');
    res.json({ withdrawals: data || [] });
  } catch (error) { next(error); }
});
app.post('/api/admin/withdrawals/:id/review', auth, async (req, res, next) => {
  try {
    onlyAdmin(req);
    const decision = req.body?.decision;
    const txHash = typeof req.body?.tx_hash === 'string' ? req.body.tx_hash.trim() : null;
    if (!['approved','rejected'].includes(decision)) throw new HttpError(400, 'Karar approved veya rejected olmalı.', 'INVALID_DECISION');
    const result = await rpc('admin_process_withdrawal', { p_withdrawal_id: req.params.id, p_decision: decision, p_tx_hash: txHash });
    res.json({ ok: true, result });
  } catch (error) { next(error); }
});

// Telegram webhook: /start launcher plus channel-member leave monitoring.
app.post('/api/telegram/webhook', async (req, res, next) => {
  try {
    if (!config.webhookSecret || req.get('x-telegram-bot-api-secret-token') !== config.webhookSecret) {
      throw new HttpError(401, 'Webhook secret invalid.', 'WEBHOOK_UNAUTHORIZED');
    }
    const update = req.body || {};
    const message = update.message;
    if (message?.text && /^\/start(?:\s|$)/.test(message.text) && message.chat?.type === 'private') {
      const payload = message.text.trim().split(/\s+/)[1] || '';
      const ref = /^ref_\d{5,20}$/.test(payload) ? payload : '';
      const deepLink = `https://t.me/${config.botUsername}${config.botAppShortName ? `/${config.botAppShortName}` : ''}?startapp=${encodeURIComponent(ref || 'home')}`;
      await telegramApi('sendMessage', {
        chat_id: message.chat.id,
        text: 'Airdrop Noktası Rewards uygulamasını açmak için aşağıdaki butona dokunun.',
        reply_markup: { inline_keyboard: [[{ text: 'Uygulamayı Aç · Open App', url: deepLink }]] }
      });
    }
    const memberUpdate = update.chat_member;
    if (memberUpdate?.chat?.username && `@${memberUpdate.chat.username}`.toLowerCase() === (await getConfiguredChannelUsername()).toLowerCase()) {
      const status = memberUpdate.new_chat_member?.status;
      const isStillMember = ['creator','administrator','member'].includes(status) || (status === 'restricted' && memberUpdate.new_chat_member?.is_member === true);
      if (!isStillMember && memberUpdate.new_chat_member?.user?.id) await rpc('revoke_rewards_for_channel_leave', { p_referred_telegram_id: String(memberUpdate.new_chat_member.user.id) });
    }
    res.sendStatus(200);
  } catch (error) { next(error); }
});

// Static frontend is served by the same trusted origin as the API.
app.use(express.static(publicDir, { index: 'index.html', etag: true, maxAge: 0 }));
app.use((req, res, next) => {
  if (req.path.startsWith('/api/')) return next(new HttpError(404, 'API endpoint not found.', 'NOT_FOUND'));
  if (req.method === 'GET' && !path.extname(req.path)) return res.sendFile(path.join(publicDir, 'index.html'));
  next();
});

app.use((error, _req, res, _next) => {
  const status = Number(error.status) || 500;
  const code = error.code || 'INTERNAL_ERROR';
  if (status >= 500) console.error(error);
  res.status(status).json({ error: config.nodeEnv === 'production' && status >= 500 ? 'Sunucu işlemi tamamlayamadı.' : error.message, code });
});

export { app, config };
