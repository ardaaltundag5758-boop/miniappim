-- Airdrop Noktası Rewards — Supabase PostgreSQL schema
-- Run once in Supabase SQL Editor as project owner.
create extension if not exists pgcrypto;

create table if not exists public.users (
  id uuid primary key default gen_random_uuid(),
  telegram_id bigint not null unique,
  username text,
  first_name text not null,
  photo_url text,
  referrer_id uuid references public.users(id) on delete set null,
  ton_wallet_address text,
  balance_available numeric(14,2) not null default 0 check (balance_available >= 0),
  balance_pending numeric(14,2) not null default 0 check (balance_pending >= 0),
  total_earned_usd numeric(14,2) not null default 0 check (total_earned_usd >= 0),
  referral_count integer not null default 0 check (referral_count >= 0),
  fraud_debt_usd numeric(14,2) not null default 0 check (fraud_debt_usd >= 0),
  language text not null default 'tr' check (language in ('tr','en')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.referrals (
  id uuid primary key default gen_random_uuid(),
  referrer_id uuid not null references public.users(id) on delete restrict,
  referred_id uuid not null unique references public.users(id) on delete restrict,
  status text not null default 'pending' check (status in ('pending','verified','rejected')),
  reward_amount numeric(14,2) not null check (reward_amount >= 0),
  created_at timestamptz not null default now(),
  verified_at timestamptz,
  rejected_at timestamptz,
  constraint referrals_no_self check (referrer_id <> referred_id)
);

create table if not exists public.tasks (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  title_tr text not null,
  title_en text not null,
  description_tr text not null default '',
  description_en text not null default '',
  task_type text not null check (task_type in ('channel_join','connect_wallet','social','partner')),
  target_url text,
  reward_amount numeric(14,2) not null default 0 check (reward_amount >= 0),
  is_active boolean not null default true,
  sort_order integer not null default 100,
  created_at timestamptz not null default now()
);

create table if not exists public.user_tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  task_id uuid not null references public.tasks(id) on delete restrict,
  status text not null default 'pending' check (status in ('pending','completed','rejected')),
  completed_at timestamptz,
  reward_gross_usd numeric(14,2) not null default 0 check (reward_gross_usd >= 0),
  debt_paid_usd numeric(14,2) not null default 0 check (debt_paid_usd >= 0),
  created_at timestamptz not null default now(),
  unique (user_id, task_id)
);

create table if not exists public.transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete restrict,
  type text not null check (type in ('referral_reward','task_reward','withdraw_request','withdraw_refund','bonus')),
  amount numeric(14,2) not null,
  description_tr text not null,
  description_en text not null,
  status text not null default 'approved' check (status in ('pending','approved','rejected')),
  created_at timestamptz not null default now(),
  related_referral_id uuid references public.referrals(id) on delete set null,
  related_user_task_id uuid references public.user_tasks(id) on delete set null
);

create table if not exists public.withdrawals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete restrict,
  ton_wallet_address text not null,
  amount numeric(14,2) not null check (amount > 0),
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  tx_hash text,
  created_at timestamptz not null default now(),
  processed_at timestamptz
);

alter table public.user_tasks add column if not exists reward_gross_usd numeric(14,2) not null default 0;
alter table public.user_tasks add column if not exists debt_paid_usd numeric(14,2) not null default 0;

alter table public.transactions add column if not exists related_withdrawal_id uuid references public.withdrawals(id) on delete set null;
alter table public.transactions add column if not exists related_referral_id uuid references public.referrals(id) on delete set null;
alter table public.transactions add column if not exists related_user_task_id uuid references public.user_tasks(id) on delete set null;

create table if not exists public.banners (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  badge_tr text not null,
  badge_en text not null,
  title_tr text not null,
  title_en text not null,
  subtitle_tr text not null,
  subtitle_en text not null,
  action_type text not null default 'none' check (action_type in ('tab','url','none')),
  action_target text,
  gradient_style text not null default 'blue' check (gradient_style in ('blue','purple','gold','mint')),
  sort_order integer not null default 100,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.app_config (
  id boolean primary key default true check (id),
  referral_reward_usd numeric(14,2) not null default 0.50 check (referral_reward_usd >= 0),
  channel_join_reward_usd numeric(14,2) not null default 0.20 check (channel_join_reward_usd >= 0),
  wallet_task_reward_usd numeric(14,2) not null default 0.25 check (wallet_task_reward_usd >= 0),
  min_withdraw_usd numeric(14,2) not null default 5.00 check (min_withdraw_usd > 0),
  channel_username text not null default '@AirdropNoktasiDuyuru',
  bot_username text,
  app_short_name text,
  weekly_prize_pool_usd numeric(14,2) not null default 0 check (weekly_prize_pool_usd >= 0),
  hold_days integer not null default 0 check (hold_days >= 0),
  updated_at timestamptz not null default now()
);

create table if not exists public.ton_proof_challenges (
  payload text primary key,
  user_id uuid not null references public.users(id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_referrals_referrer_created on public.referrals(referrer_id, created_at desc);
create index if not exists idx_referrals_status on public.referrals(status);
create index if not exists idx_user_tasks_user on public.user_tasks(user_id, status);
create index if not exists idx_transactions_user_created on public.transactions(user_id, created_at desc);
create index if not exists idx_withdrawals_user_created on public.withdrawals(user_id, created_at desc);
create index if not exists idx_users_leaderboard on public.users(referral_count desc, total_earned_usd desc);
create index if not exists idx_ton_challenges_expiry on public.ton_proof_challenges(expires_at);

-- RLS is enabled for every application table. No anon/authenticated write policies exist.
-- All application access goes through the trusted server using SUPABASE_SERVICE_ROLE_KEY.
do $$ declare t text; begin
  foreach t in array array['users','referrals','tasks','user_tasks','transactions','withdrawals','banners','app_config','ton_proof_challenges'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant all on table public.%I to service_role', t);
  end loop;
end $$;

create or replace function public.register_telegram_user(
  p_telegram_id bigint,
  p_username text,
  p_first_name text,
  p_photo_url text,
  p_language text,
  p_referrer_telegram_id bigint default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_user_id uuid;
  v_referrer_id uuid;
  v_reward numeric(14,2);
begin
  insert into public.users(telegram_id, username, first_name, photo_url, language)
  values (p_telegram_id, nullif(p_username,''), p_first_name, nullif(p_photo_url,''), case when p_language='en' then 'en' else 'tr' end)
  on conflict (telegram_id) do update set
    username = coalesce(excluded.username, users.username),
    first_name = excluded.first_name,
    photo_url = coalesce(excluded.photo_url, users.photo_url),
    updated_at = now()
  returning id into v_user_id;

  if p_referrer_telegram_id is not null and p_referrer_telegram_id <> p_telegram_id then
    select id into v_referrer_id from public.users where telegram_id = p_referrer_telegram_id;
    select referral_reward_usd into v_reward from public.app_config where id = true;
    if v_referrer_id is not null and v_reward is not null then
      update public.users set referrer_id = v_referrer_id, updated_at = now()
      where id = v_user_id and referrer_id is null and created_at > now() - interval '24 hours';
      if found then
        insert into public.referrals(referrer_id, referred_id, status, reward_amount)
        values (v_referrer_id, v_user_id, 'pending', v_reward)
        on conflict (referred_id) do nothing;
        if found then
          update public.users set balance_pending = balance_pending + v_reward, updated_at = now()
          where id = v_referrer_id;
        end if;
      end if;
    end if;
  end if;
  return v_user_id;
end;
$$;

create or replace function public.complete_channel_join(p_user_id uuid, p_task_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_task public.tasks%rowtype;
  v_user public.users%rowtype;
  v_ref public.referrals%rowtype;
  v_net numeric(14,2);
  v_debt_paid numeric(14,2);
  v_user_task_id uuid;
begin
  select * into v_task from public.tasks where id=p_task_id and is_active=true and task_type='channel_join' for update;
  if not found then raise exception 'TASK_NOT_FOUND'; end if;
  select * into v_user from public.users where id=p_user_id for update;
  if not found then raise exception 'USER_NOT_FOUND'; end if;
  if exists(select 1 from public.user_tasks where user_id=p_user_id and task_id=p_task_id) then
    raise exception 'TASK_ALREADY_COMPLETED';
  end if;

  v_debt_paid := least(v_user.fraud_debt_usd, v_task.reward_amount);
  v_net := v_task.reward_amount - v_debt_paid;
  insert into public.user_tasks(user_id, task_id, status, completed_at, reward_gross_usd, debt_paid_usd)
  values (p_user_id, p_task_id, 'completed', now(), v_task.reward_amount, v_debt_paid)
  returning id into v_user_task_id;
  update public.users set
    fraud_debt_usd = fraud_debt_usd - v_debt_paid,
    balance_available = balance_available + v_net,
    total_earned_usd = total_earned_usd + v_net,
    updated_at = now()
  where id=p_user_id;
  if v_net > 0 then
    insert into public.transactions(user_id,type,amount,description_tr,description_en,status,related_user_task_id)
    values (p_user_id,'task_reward',v_net,'Telegram kanalına katılım görevi','Telegram channel join task','approved',v_user_task_id);
  end if;

  select * into v_ref from public.referrals where referred_id=p_user_id and status='pending' for update;
  if found then
    update public.referrals set status='verified', verified_at=now() where id=v_ref.id;
    update public.users set
      balance_pending = greatest(0,balance_pending-v_ref.reward_amount),
      referral_count = referral_count + 1,
      updated_at = now()
    where id=v_ref.referrer_id;
    select * into v_user from public.users where id=v_ref.referrer_id for update;
    v_debt_paid := least(v_user.fraud_debt_usd, v_ref.reward_amount);
    v_net := v_ref.reward_amount - v_debt_paid;
    update public.users set
      fraud_debt_usd = fraud_debt_usd - v_debt_paid,
      balance_available = balance_available + v_net,
      total_earned_usd = total_earned_usd + v_net,
      updated_at = now()
    where id=v_ref.referrer_id;
    if v_net > 0 then
      insert into public.transactions(user_id,type,amount,description_tr,description_en,status,related_referral_id)
      values (v_ref.referrer_id,'referral_reward',v_net,'Doğrulanmış arkadaş daveti ödülü','Verified friend referral reward','approved',v_ref.id);
    end if;
  end if;

  return jsonb_build_object('task_reward',v_task.reward_amount,'referral_verified',v_ref.id is not null);
end;
$$;

create or replace function public.complete_wallet_connection(
  p_user_id uuid,
  p_payload text,
  p_wallet_address text,
  p_task_id uuid
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_challenge text;
  v_task public.tasks%rowtype;
  v_user public.users%rowtype;
  v_net numeric(14,2);
  v_debt_paid numeric(14,2);
  v_already boolean;
  v_user_task_id uuid;
begin
  delete from public.ton_proof_challenges
  where payload=p_payload and user_id=p_user_id and expires_at > now()
  returning payload into v_challenge;
  if v_challenge is null then raise exception 'TON_PROOF_CHALLENGE_INVALID'; end if;

  select * into v_user from public.users where id=p_user_id for update;
  if not found then raise exception 'USER_NOT_FOUND'; end if;
  update public.users set ton_wallet_address=p_wallet_address, updated_at=now() where id=p_user_id;
  select * into v_task from public.tasks where id=p_task_id and is_active=true and task_type='connect_wallet' for update;
  if not found then raise exception 'WALLET_TASK_NOT_FOUND'; end if;
  select exists(select 1 from public.user_tasks where user_id=p_user_id and task_id=p_task_id and status='completed') into v_already;
  if not v_already then
    v_debt_paid := least(v_user.fraud_debt_usd, v_task.reward_amount);
    v_net := v_task.reward_amount-v_debt_paid;
    insert into public.user_tasks(user_id,task_id,status,completed_at,reward_gross_usd,debt_paid_usd)
    values(p_user_id,p_task_id,'completed',now(),v_task.reward_amount,v_debt_paid)
    on conflict (user_id,task_id) do update set
      status='completed',completed_at=now(),reward_gross_usd=excluded.reward_gross_usd,debt_paid_usd=excluded.debt_paid_usd
    returning id into v_user_task_id;
    update public.users set
      fraud_debt_usd=fraud_debt_usd-v_debt_paid,
      balance_available=balance_available+v_net,
      total_earned_usd=total_earned_usd+v_net,
      updated_at=now()
    where id=p_user_id;
    if v_net > 0 then
      insert into public.transactions(user_id,type,amount,description_tr,description_en,status,related_user_task_id)
      values(p_user_id,'task_reward',v_net,'TON cüzdanı bağlama ödülü','TON wallet connection reward','approved',v_user_task_id);
    end if;
  end if;
  return jsonb_build_object('wallet_address',p_wallet_address,'task_rewarded',not v_already);
end;
$$;

create or replace function public.create_withdrawal(p_user_id uuid, p_amount numeric)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_user public.users%rowtype;
  v_min numeric(14,2);
  v_id uuid;
begin
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount,2) then raise exception 'INVALID_AMOUNT'; end if;
  select * into v_user from public.users where id=p_user_id for update;
  if not found then raise exception 'USER_NOT_FOUND'; end if;
  select min_withdraw_usd into v_min from public.app_config where id=true;
  if v_user.ton_wallet_address is null then raise exception 'WALLET_NOT_CONNECTED'; end if;
  if p_amount < v_min then raise exception 'MIN_WITHDRAW_NOT_MET'; end if;
  if p_amount > v_user.balance_available then raise exception 'INSUFFICIENT_BALANCE'; end if;
  update public.users set balance_available=balance_available-p_amount, updated_at=now() where id=p_user_id;
  insert into public.withdrawals(user_id,ton_wallet_address,amount,status)
  values(p_user_id,v_user.ton_wallet_address,p_amount,'pending') returning id into v_id;
  insert into public.transactions(user_id,type,amount,description_tr,description_en,status,related_withdrawal_id)
  values(p_user_id,'withdraw_request',-p_amount,'Çekim talebi oluşturuldu','Withdrawal request created','pending',v_id);
  return v_id;
end;
$$;

create or replace function public.admin_process_withdrawal(
  p_withdrawal_id uuid,
  p_decision text,
  p_tx_hash text default null
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_w public.withdrawals%rowtype;
begin
  if p_decision not in ('approved','rejected') then raise exception 'INVALID_DECISION'; end if;
  if p_decision='approved' and (p_tx_hash is null or length(trim(p_tx_hash)) < 10) then raise exception 'TX_HASH_REQUIRED'; end if;
  select * into v_w from public.withdrawals where id=p_withdrawal_id for update;
  if not found then raise exception 'WITHDRAWAL_NOT_FOUND'; end if;
  if v_w.status <> 'pending' then raise exception 'WITHDRAWAL_ALREADY_PROCESSED'; end if;

  update public.withdrawals set status=p_decision, tx_hash=case when p_decision='approved' then p_tx_hash else null end, processed_at=now() where id=v_w.id;
  update public.transactions set status=p_decision
  where related_withdrawal_id=v_w.id and type='withdraw_request' and status='pending';
  if p_decision='rejected' then
    update public.users set balance_available=balance_available+v_w.amount, updated_at=now() where id=v_w.user_id;
    insert into public.transactions(user_id,type,amount,description_tr,description_en,status,related_withdrawal_id)
    values(v_w.user_id,'withdraw_refund',v_w.amount,'Reddedilen çekim iadesi','Refund for rejected withdrawal','approved',v_w.id);
  end if;
  return jsonb_build_object('id',v_w.id,'status',p_decision);
end;
$$;

create or replace function public.disconnect_wallet(p_user_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.users set ton_wallet_address=null, updated_at=now() where id=p_user_id;
end;
$$;

create or replace function public.get_user_dashboard_stats(p_user_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_user public.users%rowtype;
  v_total bigint;
  v_verified bigint;
  v_earnings numeric(14,2);
  v_rank bigint;
begin
  select * into v_user from public.users where id=p_user_id;
  if not found then raise exception 'USER_NOT_FOUND'; end if;
  select count(*), count(*) filter (where status='verified')
    into v_total, v_verified
    from public.referrals where referrer_id=p_user_id;
  select coalesce(sum(amount),0) into v_earnings
    from public.transactions
    where user_id=p_user_id and status='approved'
      and ((type='referral_reward' and amount > 0) or (type='bonus' and related_referral_id is not null and amount < 0));
  select 1 + count(*) into v_rank
    from public.users u
    where (u.referral_count > v_user.referral_count)
       or (u.referral_count = v_user.referral_count and u.total_earned_usd > v_user.total_earned_usd)
       or (u.referral_count = v_user.referral_count and u.total_earned_usd = v_user.total_earned_usd and u.created_at < v_user.created_at)
       or (u.referral_count = v_user.referral_count and u.total_earned_usd = v_user.total_earned_usd and u.created_at = v_user.created_at and u.id < v_user.id);
  if v_user.referral_count=0 and v_user.total_earned_usd=0 then v_rank := null; end if;
  return jsonb_build_object(
    'total_referrals', v_total,
    'verified_referrals', v_verified,
    'referral_earnings', v_earnings,
    'rank', v_rank
  );
end;
$$;

-- A channel leave reverses any still-pending referral and both the referred
-- user's channel-task reward and the inviter's verified referral reward.
-- Any amount already spent becomes a fraud debt offset against future earnings.
create or replace function public.revoke_rewards_for_channel_leave(p_referred_telegram_id bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_referred public.users%rowtype;
  v_ref public.referrals%rowtype;
  v_referrer public.users%rowtype;
  v_task_row record;
  v_task_reward numeric(14,2) := 0;
  v_task_net numeric(14,2) := 0;
  v_task_net_total numeric(14,2) := 0;
  v_ref_net numeric(14,2) := 0;
  v_task_deduct numeric(14,2) := 0;
  v_ref_deduct numeric(14,2) := 0;
  v_referrer_id uuid;
begin
  select * into v_referred from public.users where telegram_id=p_referred_telegram_id for update;
  if not found then return jsonb_build_object('revoked',false,'reason','USER_NOT_FOUND'); end if;

  -- Reverse every completed channel-join task, not only the latest one.
  for v_task_row in
    select ut.id as user_task_id, ut.reward_gross_usd
    from public.user_tasks ut
    join public.tasks t on t.id=ut.task_id
    where ut.user_id=v_referred.id and ut.status='completed' and t.task_type='channel_join'
    order by ut.completed_at desc
    for update of ut
  loop
    select * into v_referred from public.users where id=v_referred.id for update;
    v_task_reward := v_task_row.reward_gross_usd;
    select coalesce(sum(amount),0) into v_task_net
    from public.transactions
    where user_id=v_referred.id and type='task_reward'
      and related_user_task_id=v_task_row.user_task_id and status='approved' and amount > 0;
    v_task_deduct := least(v_referred.balance_available, v_task_net);
    update public.users set
      balance_available=balance_available-v_task_deduct,
      total_earned_usd=greatest(0,total_earned_usd-v_task_net),
      fraud_debt_usd=fraud_debt_usd+greatest(0,v_task_reward-v_task_deduct),
      updated_at=now()
    where id=v_referred.id;
    update public.user_tasks set status='rejected' where id=v_task_row.user_task_id;
    v_task_net_total := v_task_net_total + v_task_net;
    if v_task_net > 0 then
      insert into public.transactions(user_id,type,amount,description_tr,description_en,status,related_user_task_id)
      values(v_referred.id,'bonus',-v_task_net,'Kanaldan ayrılma nedeniyle görev ödülü düzeltmesi','Channel task reward reversal after leaving','approved',v_task_row.user_task_id);
    end if;
  end loop;

  select * into v_ref from public.referrals
  where referred_id=v_referred.id and status in ('pending','verified')
  for update;
  if found then
    v_referrer_id := v_ref.referrer_id;
    select * into v_referrer from public.users where id=v_referrer_id for update;
    if v_ref.status='pending' then
      update public.users set balance_pending=greatest(0,balance_pending-v_ref.reward_amount), updated_at=now()
      where id=v_referrer_id;
    else
      select coalesce(sum(amount),0) into v_ref_net
      from public.transactions
      where user_id=v_referrer_id and type='referral_reward'
        and related_referral_id=v_ref.id and status='approved' and amount > 0;
      v_ref_deduct := least(v_referrer.balance_available, v_ref_net);
      update public.users set
        balance_available=balance_available-v_ref_deduct,
        total_earned_usd=greatest(0,total_earned_usd-v_ref_net),
        referral_count=greatest(0,referral_count-1),
        fraud_debt_usd=fraud_debt_usd+greatest(0,v_ref.reward_amount-v_ref_deduct),
        updated_at=now()
      where id=v_referrer_id;
      if v_ref_net > 0 then
        insert into public.transactions(user_id,type,amount,description_tr,description_en,status,related_referral_id)
        values(v_referrer_id,'bonus',-v_ref_net,'Kanaldan ayrılan davet için ödül düzeltmesi','Referral reward reversal after leaving the channel','approved',v_ref.id);
      end if;
    end if;
    update public.referrals set status='rejected', rejected_at=now() where id=v_ref.id;
  end if;

  return jsonb_build_object('revoked',true,'channel_task_reversed',v_task_net_total,'referral_reversed',v_ref_net);
end;
$$;

create or replace function public.get_leaderboard(p_limit integer default 50)
returns table(rank bigint, user_id uuid, telegram_id bigint, username text, first_name text, photo_url text, total_earned_usd numeric, referral_count integer)
language sql stable security definer set search_path = public as $$
  select row_number() over(order by u.referral_count desc, u.total_earned_usd desc, u.created_at asc, u.id asc) as rank,
         u.id, u.telegram_id, u.username, u.first_name, u.photo_url, u.total_earned_usd, u.referral_count
  from public.users u
  where u.referral_count > 0 or u.total_earned_usd > 0
  order by u.referral_count desc, u.total_earned_usd desc, u.created_at asc, u.id asc
  limit greatest(1,least(coalesce(p_limit,50),100));
$$;

-- Prevent direct invocation of privileged RPCs by public client roles.
revoke all on function public.register_telegram_user(bigint,text,text,text,text,bigint) from public, anon, authenticated;
revoke all on function public.complete_channel_join(uuid,uuid) from public, anon, authenticated;
revoke all on function public.complete_wallet_connection(uuid,text,text,uuid) from public, anon, authenticated;
revoke all on function public.create_withdrawal(uuid,numeric) from public, anon, authenticated;
revoke all on function public.admin_process_withdrawal(uuid,text,text) from public, anon, authenticated;
revoke all on function public.disconnect_wallet(uuid) from public, anon, authenticated;
revoke all on function public.get_leaderboard(integer) from public, anon, authenticated;
revoke all on function public.get_user_dashboard_stats(uuid) from public, anon, authenticated;
revoke all on function public.revoke_rewards_for_channel_leave(bigint) from public, anon, authenticated;
grant execute on function public.register_telegram_user(bigint,text,text,text,text,bigint) to service_role;
grant execute on function public.complete_channel_join(uuid,uuid) to service_role;
grant execute on function public.complete_wallet_connection(uuid,text,text,uuid) to service_role;
grant execute on function public.create_withdrawal(uuid,numeric) to service_role;
grant execute on function public.admin_process_withdrawal(uuid,text,text) to service_role;
grant execute on function public.disconnect_wallet(uuid) to service_role;
grant execute on function public.get_leaderboard(integer) to service_role;
grant execute on function public.get_user_dashboard_stats(uuid) to service_role;
grant execute on function public.revoke_rewards_for_channel_leave(bigint) to service_role;


create or replace function public.sync_configured_task_rewards()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.tasks set reward_amount=new.channel_join_reward_usd where code='join_channel';
  update public.tasks set reward_amount=new.wallet_task_reward_usd where code='connect_wallet';
  return new;
end;
$$;
drop trigger if exists trg_sync_configured_task_rewards on public.app_config;
revoke all on function public.sync_configured_task_rewards() from public, anon, authenticated;
create trigger trg_sync_configured_task_rewards after insert or update of channel_join_reward_usd, wallet_task_reward_usd
on public.app_config for each row execute function public.sync_configured_task_rewards();

-- Trigger to maintain updated_at.
create or replace function public.set_updated_at() returns trigger language plpgsql as $$ begin new.updated_at=now(); return new; end $$;
drop trigger if exists trg_users_updated_at on public.users;
create trigger trg_users_updated_at before update on public.users for each row execute function public.set_updated_at();
drop trigger if exists trg_config_updated_at on public.app_config;
create trigger trg_config_updated_at before update on public.app_config for each row execute function public.set_updated_at();
