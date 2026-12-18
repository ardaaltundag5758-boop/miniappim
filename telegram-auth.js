import crypto from 'node:crypto';

export class HttpError extends Error {
  constructor(status, message, code = 'REQUEST_FAILED') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function validateTelegramInitData(rawInitData, botToken, maxAgeSeconds = 3600) {
  if (!rawInitData || typeof rawInitData !== 'string' || rawInitData.length > 16_384) {
    throw new HttpError(401, 'Telegram oturumu bulunamadı. Mini App\'i yeniden açın.', 'INIT_DATA_MISSING');
  }
  if (!botToken) throw new HttpError(503, 'Telegram bot ayarları eksik.', 'TELEGRAM_NOT_CONFIGURED');

  const params = new URLSearchParams(rawInitData);
  const seenKeys = new Set();
  for (const [key] of params.entries()) {
    if (seenKeys.has(key)) throw new HttpError(401, 'Telegram imzası geçersiz.', 'INIT_DATA_DUPLICATE_FIELD');
    seenKeys.add(key);
  }
  const suppliedHash = params.get('hash');
  if (!suppliedHash || !/^[a-f0-9]{64}$/i.test(suppliedHash)) {
    throw new HttpError(401, 'Telegram imzası geçersiz.', 'INIT_DATA_HASH_MISSING');
  }

  const dataCheckString = [...params.entries()]
    .filter(([key]) => key !== 'hash')
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');
  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const calculatedHash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest();
  const givenHash = Buffer.from(suppliedHash, 'hex');
  if (givenHash.length !== calculatedHash.length || !crypto.timingSafeEqual(givenHash, calculatedHash)) {
    throw new HttpError(401, 'Telegram oturumu doğrulanamadı.', 'INIT_DATA_INVALID');
  }

  const authDate = Number(params.get('auth_date'));
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(authDate) || authDate <= 0 || authDate > now + 30 || now - authDate > maxAgeSeconds) {
    throw new HttpError(401, 'Telegram oturumunun süresi dolmuş. Mini App\'i yeniden açın.', 'INIT_DATA_EXPIRED');
  }

  let user;
  try { user = JSON.parse(params.get('user') || 'null'); }
  catch { throw new HttpError(401, 'Telegram kullanıcı bilgisi okunamadı.', 'INIT_DATA_USER_INVALID'); }
  if (!user || !Number.isSafeInteger(Number(user.id)) || Number(user.id) <= 0 || !user.first_name) {
    throw new HttpError(401, 'Telegram kullanıcı bilgisi eksik.', 'INIT_DATA_USER_INVALID');
  }

  return {
    user: {
      id: String(user.id),
      username: typeof user.username === 'string' ? user.username : null,
      first_name: String(user.first_name).slice(0, 128),
      photo_url: typeof user.photo_url === 'string' ? user.photo_url : null,
      language_code: typeof user.language_code === 'string' ? user.language_code : 'tr'
    },
    startParam: params.get('start_param') || null,
    authDate
  };
}

export function telegramAuth(config) {
  return (req, res, next) => {
    try {
      const raw = req.get('x-telegram-init-data') || '';
      req.telegram = validateTelegramInitData(raw, config.botToken, config.maxAgeSeconds);
      next();
    } catch (error) { next(error); }
  };
}
