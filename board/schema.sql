-- ============================================================================
--  조이 보드 (Joy Board) · Supabase 초기 설정
--  ---------------------------------------------------------------------------
--  사용법
--    Supabase 프로젝트 → SQL Editor → New query
--    이 파일 전체를 붙여 넣고 [RUN] 을 누르세요. (여러 번 실행해도 안전합니다)
--
--  만드는 것
--    · boards / columns / cards / comments / likes 테이블
--    · board-files 스토리지 버킷(공개 읽기 · 익명 업로드)
--    · Realtime publication (실시간 동기화)
--    · RLS 정책 (수강생이 로그인 없이 읽고 쓰기)
--
--  보안 안내
--    참여자는 로그인 없이 카드를 올려야 하므로 anon 키에 읽기/쓰기를 허용합니다.
--    관리자 PIN은 화면 잠금용(편의 기능)이며 서버 보안 장치가 아닙니다.
--    중요한 개인정보·민감정보는 보드에 올리지 마세요.
-- ============================================================================

create extension if not exists pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. 테이블
-- ----------------------------------------------------------------------------
create table if not exists public.boards (
  id          uuid primary key default gen_random_uuid(),
  title       text not null default '새 보드',
  description text not null default '',
  layout      text not null default 'columns' check (layout in ('columns', 'wall')),
  theme       text not null default 'light'   check (theme in ('light', 'dark')),
  background  text not null default '#f4f5f8',
  cover       text not null default '#3b8f7d',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table if not exists public.columns (
  id         uuid primary key default gen_random_uuid(),
  board_id   uuid not null references public.boards(id) on delete cascade,
  title      text not null default '새 칼럼',
  position   integer not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.cards (
  id         uuid primary key default gen_random_uuid(),
  board_id   uuid not null references public.boards(id) on delete cascade,
  column_id  uuid references public.columns(id) on delete cascade,
  type       text not null default 'text' check (type in ('text', 'link', 'image', 'video', 'file')),
  title      text not null default '',
  body       text not null default '',
  url        text,
  file_path  text,          -- 스토리지 경로 (board-files 버킷) 또는 데모용 data URL
  file_name  text,
  file_size  bigint,
  color      text not null default '#ffffff',
  author     text not null default '익명',
  owner_id   text,          -- 작성한 브라우저(기기) 식별자: 본인 카드 수정·삭제 판별용
  position   integer not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.comments (
  id         uuid primary key default gen_random_uuid(),
  card_id    uuid not null references public.cards(id) on delete cascade,
  board_id   uuid not null references public.boards(id) on delete cascade,
  author     text not null default '익명',
  body       text not null default '',
  owner_id   text,
  created_at timestamptz not null default now()
);

create table if not exists public.likes (
  id         uuid primary key default gen_random_uuid(),
  card_id    uuid not null references public.cards(id) on delete cascade,
  board_id   uuid not null references public.boards(id) on delete cascade,
  device_id  text not null,
  created_at timestamptz not null default now(),
  unique (card_id, device_id)
);

-- ----------------------------------------------------------------------------
-- 2. 인덱스
-- ----------------------------------------------------------------------------
create index if not exists idx_columns_board  on public.columns  (board_id, position);
create index if not exists idx_cards_board    on public.cards    (board_id, created_at);
create index if not exists idx_cards_column   on public.cards    (column_id);
create index if not exists idx_comments_board on public.comments (board_id, created_at);
create index if not exists idx_comments_card  on public.comments (card_id);
create index if not exists idx_likes_board    on public.likes    (board_id);
create index if not exists idx_likes_card     on public.likes    (card_id);

-- 삭제(DELETE) 이벤트도 Realtime에서 행 정보를 실어 보내려면 REPLICA IDENTITY FULL이 필요합니다.
alter table public.boards   replica identity full;
alter table public.columns  replica identity full;
alter table public.cards    replica identity full;
alter table public.comments replica identity full;
alter table public.likes    replica identity full;

-- ----------------------------------------------------------------------------
-- 3. boards.updated_at 자동 갱신
-- ----------------------------------------------------------------------------
create or replace function public.touch_board()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_boards_touch on public.boards;
create trigger trg_boards_touch
before update on public.boards
for each row execute function public.touch_board();

-- ----------------------------------------------------------------------------
-- 4. RLS (수강생 = 익명 사용자도 읽기/쓰기 허용)
-- ----------------------------------------------------------------------------
alter table public.boards   enable row level security;
alter table public.columns  enable row level security;
alter table public.cards    enable row level security;
alter table public.comments enable row level security;
alter table public.likes    enable row level security;

drop policy if exists "boards read"   on public.boards;
drop policy if exists "boards insert" on public.boards;
drop policy if exists "boards update" on public.boards;
drop policy if exists "boards delete" on public.boards;
create policy "boards read"   on public.boards for select using (true);
create policy "boards insert" on public.boards for insert with check (true);
create policy "boards update" on public.boards for update using (true) with check (true);
create policy "boards delete" on public.boards for delete using (true);

drop policy if exists "columns read"   on public.columns;
drop policy if exists "columns insert" on public.columns;
drop policy if exists "columns update" on public.columns;
drop policy if exists "columns delete" on public.columns;
create policy "columns read"   on public.columns for select using (true);
create policy "columns insert" on public.columns for insert with check (true);
create policy "columns update" on public.columns for update using (true) with check (true);
create policy "columns delete" on public.columns for delete using (true);

drop policy if exists "cards read"   on public.cards;
drop policy if exists "cards insert" on public.cards;
drop policy if exists "cards update" on public.cards;
drop policy if exists "cards delete" on public.cards;
create policy "cards read"   on public.cards for select using (true);
create policy "cards insert" on public.cards for insert with check (true);
create policy "cards update" on public.cards for update using (true) with check (true);
create policy "cards delete" on public.cards for delete using (true);

drop policy if exists "comments read"   on public.comments;
drop policy if exists "comments insert" on public.comments;
drop policy if exists "comments update" on public.comments;
drop policy if exists "comments delete" on public.comments;
create policy "comments read"   on public.comments for select using (true);
create policy "comments insert" on public.comments for insert with check (true);
create policy "comments update" on public.comments for update using (true) with check (true);
create policy "comments delete" on public.comments for delete using (true);

drop policy if exists "likes read"   on public.likes;
drop policy if exists "likes insert" on public.likes;
drop policy if exists "likes delete" on public.likes;
create policy "likes read"   on public.likes for select using (true);
create policy "likes insert" on public.likes for insert with check (true);
create policy "likes delete" on public.likes for delete using (true);

-- 익명(anon) 사용자에게 테이블 권한 부여 (Supabase 기본 권한이 없는 경우 대비)
grant select, insert, update, delete on public.boards   to anon, authenticated;
grant select, insert, update, delete on public.columns  to anon, authenticated;
grant select, insert, update, delete on public.cards    to anon, authenticated;
grant select, insert, update, delete on public.comments to anon, authenticated;
grant select, insert, update, delete on public.likes    to anon, authenticated;

-- ----------------------------------------------------------------------------
-- 5. 스토리지 버킷 (사진 · 동영상 · 파일)
-- ----------------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('board-files', 'board-files', true)
on conflict (id) do update set public = true;

drop policy if exists "board files read"   on storage.objects;
drop policy if exists "board files insert" on storage.objects;
drop policy if exists "board files update" on storage.objects;
drop policy if exists "board files delete" on storage.objects;

create policy "board files read" on storage.objects
  for select using (bucket_id = 'board-files');

create policy "board files insert" on storage.objects
  for insert with check (bucket_id = 'board-files');

create policy "board files update" on storage.objects
  for update using (bucket_id = 'board-files') with check (bucket_id = 'board-files');

create policy "board files delete" on storage.objects
  for delete using (bucket_id = 'board-files');

-- ----------------------------------------------------------------------------
-- 6. Realtime (새로고침 없이 새 카드·댓글·좋아요 반영)
-- ----------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array['boards', 'columns', 'cards', 'comments', 'likes'] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end;
$$;

-- ----------------------------------------------------------------------------
-- 확인용 (선택)
-- ----------------------------------------------------------------------------
-- select * from public.boards order by updated_at desc;
-- select count(*) from public.cards;
