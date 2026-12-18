-- No users, balances, referrals, or transactions are seeded.
insert into public.app_config (
  id, referral_reward_usd, channel_join_reward_usd, wallet_task_reward_usd,
  min_withdraw_usd, channel_username, weekly_prize_pool_usd, hold_days
) values (
  true, 0.50, 0.20, 0.25, 5.00, '@AirdropNoktasiDuyuru', 0, 0
) on conflict (id) do update set
  referral_reward_usd=excluded.referral_reward_usd,
  channel_join_reward_usd=excluded.channel_join_reward_usd,
  wallet_task_reward_usd=excluded.wallet_task_reward_usd,
  min_withdraw_usd=excluded.min_withdraw_usd,
  channel_username=excluded.channel_username,
  hold_days=excluded.hold_days;

insert into public.tasks(code,title_tr,title_en,description_tr,description_en,task_type,target_url,reward_amount,is_active,sort_order)
values
('join_channel','Telegram kanalına katıl','Join the Telegram channel','@AirdropNoktasiDuyuru kanalına katıl ve üyeliğini doğrula.','Join @AirdropNoktasiDuyuru and verify your membership.','channel_join','https://t.me/AirdropNoktasiDuyuru',0.20,true,10),
('connect_wallet','TON cüzdanını bağla','Connect your TON wallet','TON Connect ile cüzdan sahipliğini doğrula.','Verify wallet ownership with TON Connect proof.','connect_wallet',null,0.25,true,20)
on conflict (code) do update set
  title_tr=excluded.title_tr,title_en=excluded.title_en,
  description_tr=excluded.description_tr,description_en=excluded.description_en,
  task_type=excluded.task_type,target_url=excluded.target_url,
  reward_amount=excluded.reward_amount,is_active=excluded.is_active,sort_order=excluded.sort_order;

insert into public.banners(code,badge_tr,badge_en,title_tr,title_en,subtitle_tr,subtitle_en,action_type,action_target,gradient_style,sort_order,is_active)
values
('community_leaderboard','TOPLULUK SIRALAMASI','COMMUNITY RANKING','Topluluğun en aktif davetçileri arasında yüksel.','Climb the community invite rankings.','Gerçek ve doğrulanmış davetlerinle sıranı yükselt.','Grow your rank with real, verified invites.','tab','leaderboard','blue',10,true),
('referral_reward','DAVET BONUSU','REFERRAL REWARD','Arkadaşını getir, ödül kazan.','Invite a friend and earn a reward.','Her doğrulanmış davet için hesaplanan ödül.','Reward is credited after a verified channel join.','tab','invite','purple',20,true),
('wallet_connect','TON CONNECT','WALLET BONUS','TON cüzdanını güvenli şekilde bağla.','Securely connect your TON wallet.','Cüzdan sahipliği doğrulanınca cüzdan görevi tamamlanır.','The wallet task completes after ownership proof.','tab','withdraw','gold',30,true),
('community_updates','TOPLULUK','COMMUNITY UPDATES','Kanal duyurularını kaçırma.','Stay up to date with channel announcements.','Yeni fırsatlar için duyuru kanalımızı takip et.','Follow our announcement channel for updates.','url','https://t.me/AirdropNoktasiDuyuru','mint',40,true)
on conflict (code) do update set
  badge_tr=excluded.badge_tr,badge_en=excluded.badge_en,title_tr=excluded.title_tr,title_en=excluded.title_en,
  subtitle_tr=excluded.subtitle_tr,subtitle_en=excluded.subtitle_en,action_type=excluded.action_type,
  action_target=excluded.action_target,gradient_style=excluded.gradient_style,sort_order=excluded.sort_order,is_active=excluded.is_active;
