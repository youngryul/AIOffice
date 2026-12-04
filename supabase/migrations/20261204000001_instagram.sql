-- =====================================================================
-- Instagram 게시: 회사별 Instagram 계정 연결 + 게시 초안(미리보기 이미지 · 캡션)
-- 흐름: 콘텐츠 → 미리보기 만들기(슬라이드 JPEG 렌더 → Storage 업로드) → CEO 확인 → 게시 버튼 → Graph API
-- =====================================================================

create table if not exists public.aio_instagram_connections (
  id                uuid primary key default gen_random_uuid(),
  company_id        uuid not null unique references public.aio_companies(id) on delete cascade,
  api_host          text not null default 'graph.instagram.com' check (api_host in ('graph.instagram.com', 'graph.facebook.com')),
  ig_user_id        text not null,
  username          text,
  profile_picture_url text,
  access_token_enc  text not null,   -- AES-256-GCM 암호화. authenticated 역할은 SELECT 불가
  status            text not null default 'connected' check (status in ('connected', 'error')),
  last_error        text,
  connected_at      timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create table if not exists public.aio_instagram_publishes (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid not null references public.aio_companies(id) on delete cascade,
  content_idea_id  uuid not null references public.aio_content_ideas(id) on delete cascade,
  image_urls       text[] not null default '{}',
  image_paths      text[] not null default '{}',
  caption          text not null default '',
  status           text not null default 'draft' check (status in ('draft', 'publishing', 'published', 'failed')),
  ig_media_id      text,
  permalink        text,
  error            text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  published_at     timestamptz
);
create index if not exists aio_instagram_publishes_content_idx on public.aio_instagram_publishes(company_id, content_idea_id, created_at desc);

-- 연결: 토큰 컬럼은 SELECT 권한 자체가 없다 (Notion 연결과 같은 방식). 저장은 서버(service role)만.
alter table public.aio_instagram_connections enable row level security;
revoke all on public.aio_instagram_connections from anon;
revoke all on public.aio_instagram_connections from authenticated;
drop policy if exists aio_instagram_connections_select on public.aio_instagram_connections;
drop policy if exists aio_instagram_connections_delete on public.aio_instagram_connections;
create policy aio_instagram_connections_select on public.aio_instagram_connections for select to authenticated using (company_id = public.aio_current_company_id());
create policy aio_instagram_connections_delete on public.aio_instagram_connections for delete to authenticated using (company_id = public.aio_current_company_id());
grant select (id, company_id, api_host, ig_user_id, username, profile_picture_url, status, last_error, connected_at, updated_at)
  on public.aio_instagram_connections to authenticated;
grant delete on public.aio_instagram_connections to authenticated;

-- 게시 초안: 사용자는 읽기만. 생성 · 게시 상태 변경은 서버(service role)가 한다 (이중 게시 방지).
alter table public.aio_instagram_publishes enable row level security;
revoke all on public.aio_instagram_publishes from anon;
revoke all on public.aio_instagram_publishes from authenticated;
drop policy if exists aio_instagram_publishes_select on public.aio_instagram_publishes;
create policy aio_instagram_publishes_select on public.aio_instagram_publishes for select to authenticated using (company_id = public.aio_current_company_id());
grant select on public.aio_instagram_publishes to authenticated;

-- 슬라이드 이미지 버킷: Instagram 서버가 image_url 로 직접 내려받아야 하므로 public 읽기
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('aio-instagram', 'aio-instagram', true, 8388608, array['image/jpeg'])
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
