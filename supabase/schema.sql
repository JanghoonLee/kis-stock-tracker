-- KIS Stock Tracker · Supabase schema
-- Supabase SQL Editor에서 전체 실행하세요. (idempotent)

create extension if not exists pgcrypto;

-- 1) 앱 토큰 (x-app-token 인증)
create table if not exists public.app_secrets (
  id boolean primary key default true check (id),
  app_token text,
  created_at timestamptz not null default now()
);

-- 2) KIS API 자격증명 (Edge Function의 서비스 롤로만 접근)
create table if not exists public.kis_credentials (
  id boolean primary key default true check (id),
  app_key text not null,
  app_secret text not null,
  cano text not null,
  acnt_prdt_cd text not null default '01',
  is_mock boolean not null default false,
  updated_at timestamptz not null default now()
);

-- 3) KIS OAuth 토큰 캐시 (KIS는 토큰 재발급을 제한하므로 만료 전 재사용)
create table if not exists public.kis_tokens (
  env text primary key check (env in ('real', 'mock')),
  access_token text not null,
  expires_at timestamptz not null,
  updated_at timestamptz not null default now()
);

-- 4) 잔고 스냅샷 (새로고침할 때마다 쌓여 선형 추이 그래프가 됨)
create table if not exists public.portfolio_snapshots (
  id bigserial primary key,
  recorded_at timestamptz not null default now(),
  total_eval numeric not null,
  total_purchase numeric not null default 0,
  total_profit numeric not null default 0,
  profit_rate numeric not null default 0,
  day_change numeric not null default 0,
  day_rate numeric not null default 0,
  cash numeric not null default 0,
  fx_rate numeric,
  holdings_json jsonb,
  is_mock boolean not null default false,
  source text not null default 'live'
);

create index if not exists portfolio_snapshots_recorded_at_idx
  on public.portfolio_snapshots (recorded_at desc);

-- 5) 환율 캐시 (해외주식 원화 환산)
create table if not exists public.fx_rates (
  base text primary key,
  quote text not null default 'KRW',
  rate numeric not null,
  fetched_at timestamptz not null default now()
);

-- RLS: 모든 테이블 차단 (Edge Function의 service_role만 통과)
alter table public.app_secrets enable row level security;
alter table public.kis_credentials enable row level security;
alter table public.kis_tokens enable row level security;
alter table public.portfolio_snapshots enable row level security;
alter table public.fx_rates enable row level security;

revoke all on public.app_secrets from anon, authenticated;
revoke all on public.kis_credentials from anon, authenticated;
revoke all on public.kis_tokens from anon, authenticated;
revoke all on public.portfolio_snapshots from anon, authenticated;
revoke all on public.fx_rates from anon, authenticated;
revoke all on sequence public.portfolio_snapshots_id_seq from anon, authenticated;

-- 서비스 롤(Edge Function)에 DML 권한 부여 (RLS는 service_role에 적용되지 않음)
grant usage on schema public to service_role;
grant select, insert, update, delete on
  public.app_secrets, public.kis_credentials, public.kis_tokens,
  public.portfolio_snapshots, public.fx_rates
  to service_role;
grant usage, select on sequence public.portfolio_snapshots_id_seq to service_role;

-- 앱 토큰 검증 함수 (정책 없이 테이블을 직접 노출하지 않기 위한 SECURITY DEFINER)
create or replace function public.app_token_ok(p_token text)
returns boolean
language sql
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.app_secrets
    where app_token is not null and length(app_token) > 0 and app_token = p_token
  );
$$;

revoke all on function public.app_token_ok(text) from public;
grant execute on function public.app_token_ok(text) to anon, authenticated, service_role;

-- 오래된 스냅샷 정리 함수 (400일 보관)
create or replace function public.prune_snapshots()
returns void
language sql
security definer
set search_path = public, pg_temp
as $$
  delete from public.portfolio_snapshots where recorded_at < now() - interval '400 days';
$$;

revoke all on function public.prune_snapshots() from public;
grant execute on function public.prune_snapshots() to service_role;
