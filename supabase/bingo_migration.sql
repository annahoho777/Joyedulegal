-- ============================================================
--  네트워킹 빙고 (Networking Bingo) · 50명 개인전 5×5 (2026-12-20)
--  Supabase project: joyedu-board (peurtezdswuigbydogum)
--
--  · bingo_config  : 1행 설정 (admin_pin=1234, max_players=50, 강사 기본 25항목)
--  · bingo_players : 참가자별 판 — items(25칸 항목) + marks(25칸 다른 사람 이름·도장)
--  · 점수 = 도장 채운 칸 수 × 1 + 완성 빙고 줄 수 × 5
--           (가로 5줄 + 세로 5줄 + 대각선 2줄 = 최대 12줄)
--  · 모든 읽기·쓰기는 SECURITY DEFINER RPC로만 (테이블 직접 접근 차단)
--  · 강사 RPC는 PIN을 서버에서 확인
--  · 기존 테이블(hw_*, boards, cards 등)은 건드리지 않습니다.
-- ============================================================

create table if not exists public.bingo_config (
  id            int primary key default 1,
  admin_pin     text not null default '1234',
  max_players   int  not null default 50,
  default_items text[] not null default '{}'::text[],
  updated_at    timestamptz not null default now(),
  constraint bingo_config_single check (id = 1)
);
insert into public.bingo_config(id) values (1) on conflict (id) do nothing;

create table if not exists public.bingo_players (
  id         uuid primary key default gen_random_uuid(),
  name       text not null,
  name_key   text not null unique,
  items      text[] not null default '{}'::text[],
  marks      text[] not null default '{}'::text[],
  joined_at  timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists bingo_players_joined_idx on public.bingo_players (joined_at);

alter table public.bingo_config  enable row level security;
alter table public.bingo_players enable row level security;

revoke all on public.bingo_config, public.bingo_players from anon, authenticated;

-- ============================================================
--  내부 도우미 함수 (직접 호출 막음)
-- ============================================================

-- 공백 정리 + 앞뒤 자르기, 빈 문자열은 NULL
create or replace function public.bingo_clean(p text, p_max int)
returns text language sql immutable as $$
  select nullif(left(btrim(regexp_replace(coalesce(p, ''), '\s+', ' ', 'g')), greatest(1, coalesce(p_max, 60))), '');
$$;

-- 이름 비교용 키 (대소문자·앞뒤/중복 공백 무시)
create or replace function public.bingo_name_key(p text)
returns text language sql immutable as $$
  select lower(btrim(regexp_replace(coalesce(p, ''), '\s+', ' ', 'g')));
$$;

-- 항상 길이 25인 text[]로 맞춤 (모자라면 NULL 채움)
create or replace function public.bingo_pad25(p_arr text[])
returns text[] language sql immutable as $$
  select coalesce(p_arr[1:25], '{}'::text[])
         || array_fill(null::text, array[25 - coalesce(array_length(p_arr[1:25], 1), 0)]);
$$;

-- 도장 찍힌 칸 수
create or replace function public.bingo_cell_count(p_marks text[])
returns int language sql immutable as $$
  select count(*)::int
    from unnest(public.bingo_pad25(p_marks)) as m
   where nullif(btrim(coalesce(m, '')), '') is not null;
$$;

-- 완성된 빙고 줄 수 (가로 5 + 세로 5 + 대각선 2)
create or replace function public.bingo_line_count(p_marks text[])
returns int language plpgsql immutable as $$
declare
  m text[] := public.bingo_pad25(p_marks);
  n int := 0;
  r int; c int; i int;
  ok boolean;
begin
  -- 가로 5줄
  for r in 0..4 loop
    ok := true;
    for c in 0..4 loop
      if nullif(btrim(coalesce(m[r * 5 + c + 1], '')), '') is null then ok := false; end if;
    end loop;
    if ok then n := n + 1; end if;
  end loop;
  -- 세로 5줄
  for c in 0..4 loop
    ok := true;
    for r in 0..4 loop
      if nullif(btrim(coalesce(m[r * 5 + c + 1], '')), '') is null then ok := false; end if;
    end loop;
    if ok then n := n + 1; end if;
  end loop;
  -- 대각선 (좌상단→우하단)
  ok := true;
  for i in 0..4 loop
    if nullif(btrim(coalesce(m[i * 5 + i + 1], '')), '') is null then ok := false; end if;
  end loop;
  if ok then n := n + 1; end if;
  -- 대각선 (우상단→좌하단)
  ok := true;
  for i in 0..4 loop
    if nullif(btrim(coalesce(m[i * 5 + (4 - i) + 1], '')), '') is null then ok := false; end if;
  end loop;
  if ok then n := n + 1; end if;
  return n;
end $$;

create or replace function public.bingo_check_pin(p_pin text)
returns boolean language sql stable security definer set search_path to 'public','pg_temp' as $$
  select coalesce(p_pin, '') = (select admin_pin from public.bingo_config where id = 1);
$$;

create or replace function public.bingo_player_json(p public.bingo_players)
returns jsonb language sql stable as $$
  select jsonb_build_object(
    'id', p.id,
    'name', p.name,
    'items', to_jsonb(public.bingo_pad25(p.items)),
    'marks', to_jsonb(public.bingo_pad25(p.marks)),
    'filled', public.bingo_cell_count(p.marks),
    'lines', public.bingo_line_count(p.marks),
    'score', public.bingo_cell_count(p.marks) + 5 * public.bingo_line_count(p.marks),
    'joined_at', p.joined_at,
    'updated_at', p.updated_at
  );
$$;

-- ============================================================
--  참여자용 RPC
-- ============================================================

-- 입장 (정원 50명 제한 · 같은 이름이면 기존 판 복원)
create or replace function public.bingo_join(p_name text)
returns jsonb language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare
  v_cfg  public.bingo_config;
  v_name text := public.bingo_clean(p_name, 20);
  v_key  text := public.bingo_name_key(p_name);
  v_p    public.bingo_players;
  v_cnt  int;
begin
  if v_name is null or v_name = '' then raise exception 'name_required'; end if;

  -- 동시 입장 시 정원 초과가 뚫리지 않도록 직렬화
  perform pg_advisory_xact_lock(hashtext('bingo_join'));

  select * into v_cfg from public.bingo_config where id = 1;

  select * into v_p from public.bingo_players where name_key = v_key;
  if found then
    select count(*) into v_cnt from public.bingo_players;
    return jsonb_build_object('ok', true, 'existing', true,
      'player', public.bingo_player_json(v_p),
      'count', v_cnt, 'max', v_cfg.max_players);
  end if;

  select count(*) into v_cnt from public.bingo_players;
  if v_cnt >= v_cfg.max_players then
    return jsonb_build_object('ok', false, 'error', 'full', 'count', v_cnt, 'max', v_cfg.max_players);
  end if;

  insert into public.bingo_players(name, name_key, items, marks)
  values (v_name, v_key, public.bingo_pad25(v_cfg.default_items), public.bingo_pad25(null))
  returning * into v_p;

  return jsonb_build_object('ok', true, 'existing', false,
    'player', public.bingo_player_json(v_p),
    'count', v_cnt + 1, 'max', v_cfg.max_players);
end $$;

-- 내 판 상태 + 현재 인원 (p_name이 비면 인원수만)
create or replace function public.bingo_state(p_name text)
returns jsonb language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare
  v_cfg public.bingo_config;
  v_key text := public.bingo_name_key(p_name);
  v_p   public.bingo_players;
  v_cnt int;
begin
  select * into v_cfg from public.bingo_config where id = 1;
  select count(*) into v_cnt from public.bingo_players;
  if coalesce(v_key, '') <> '' then
    select * into v_p from public.bingo_players where name_key = v_key;
  end if;
  return jsonb_build_object(
    'ok', v_p.id is not null,
    'player', case when v_p.id is null then null else public.bingo_player_json(v_p) end,
    'count', v_cnt,
    'max', v_cfg.max_players
  );
end $$;

-- 내용 여러 개를 빈 칸에 순서대로 자동 배치
create or replace function public.bingo_add_items(p_name text, p_items text[])
returns jsonb language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare
  v_p       public.bingo_players;
  v_items   text[];
  v_txt     text;
  v_added   int := 0;
  v_full    int := 0;
  v_skipped int := 0;
  i         int;
  j         int;
begin
  select * into v_p from public.bingo_players
   where name_key = public.bingo_name_key(p_name) for update;
  if not found then raise exception 'player_not_found'; end if;
  if p_items is null then raise exception 'items_required'; end if;

  v_items := public.bingo_pad25(v_p.items);

  for j in 1..coalesce(array_length(p_items, 1), 0) loop
    v_txt := public.bingo_clean(p_items[j], 60);
    if v_txt is null then
      v_skipped := v_skipped + 1;
    else
      i := 1;
      while i <= 25 and v_items[i] is not null loop i := i + 1; end loop;
      if i > 25 then
        v_full := v_full + 1;
      else
        v_items[i] := v_txt;
        v_added := v_added + 1;
      end if;
    end if;
  end loop;

  update public.bingo_players
     set items = v_items, updated_at = now()
   where id = v_p.id
  returning * into v_p;

  return jsonb_build_object('ok', true, 'added', v_added, 'full', v_full,
                            'skipped', v_skipped, 'player', public.bingo_player_json(v_p));
end $$;

-- 한 칸의 항목 내용 저장/수정/비우기 (비우면 그 칸 도장도 함께 지움)
create or replace function public.bingo_set_item(p_name text, p_idx int, p_item text)
returns jsonb language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare
  v_p     public.bingo_players;
  v_items text[];
  v_marks text[];
  v_txt   text;
begin
  if p_idx is null or p_idx < 0 or p_idx > 24 then raise exception 'bad_index'; end if;
  select * into v_p from public.bingo_players
   where name_key = public.bingo_name_key(p_name) for update;
  if not found then raise exception 'player_not_found'; end if;

  v_items := public.bingo_pad25(v_p.items);
  v_marks := public.bingo_pad25(v_p.marks);
  v_txt := public.bingo_clean(p_item, 60);
  v_items[p_idx + 1] := v_txt;
  if v_txt is null then v_marks[p_idx + 1] := null; end if;

  update public.bingo_players
     set items = v_items, marks = v_marks, updated_at = now()
   where id = v_p.id
  returning * into v_p;

  return jsonb_build_object('ok', true, 'cleared', (v_txt is null),
                            'player', public.bingo_player_json(v_p));
end $$;

-- 다른 사람 이름(도장) 저장/수정/지우기 — 빈 이름이면 지움
create or replace function public.bingo_set_mark(p_name text, p_idx int, p_mark text)
returns jsonb language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare
  v_p     public.bingo_players;
  v_key   text := public.bingo_name_key(p_name);
  v_marks text[];
  v_mark  text;
begin
  if p_idx is null or p_idx < 0 or p_idx > 24 then raise exception 'bad_index'; end if;
  select * into v_p from public.bingo_players where name_key = v_key for update;
  if not found then raise exception 'player_not_found'; end if;

  v_mark := public.bingo_clean(p_mark, 20);
  if v_mark is not null and public.bingo_name_key(v_mark) = v_key then
    raise exception 'self_mark';
  end if;

  v_marks := public.bingo_pad25(v_p.marks);
  v_marks[p_idx + 1] := v_mark;

  update public.bingo_players
     set marks = v_marks, updated_at = now()
   where id = v_p.id
  returning * into v_p;

  return jsonb_build_object('ok', true, 'cleared', (v_mark is null),
                            'player', public.bingo_player_json(v_p));
end $$;

-- 두 칸 맞바꾸기 (항목 + 도장을 한 칸으로 통째로 교환)
create or replace function public.bingo_swap(p_name text, p_a int, p_b int)
returns jsonb language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare
  v_p     public.bingo_players;
  v_items text[];
  v_marks text[];
  v_t     text;
begin
  if p_a is null or p_b is null or p_a < 0 or p_a > 24 or p_b < 0 or p_b > 24 then
    raise exception 'bad_index';
  end if;
  select * into v_p from public.bingo_players
   where name_key = public.bingo_name_key(p_name) for update;
  if not found then raise exception 'player_not_found'; end if;

  v_items := public.bingo_pad25(v_p.items);
  v_marks := public.bingo_pad25(v_p.marks);

  if p_a <> p_b then
    v_t := v_items[p_a + 1]; v_items[p_a + 1] := v_items[p_b + 1]; v_items[p_b + 1] := v_t;
    v_t := v_marks[p_a + 1]; v_marks[p_a + 1] := v_marks[p_b + 1]; v_marks[p_b + 1] := v_t;
  end if;

  update public.bingo_players
     set items = v_items, marks = v_marks, updated_at = now()
   where id = v_p.id
  returning * into v_p;

  return jsonb_build_object('ok', true, 'player', public.bingo_player_json(v_p));
end $$;

-- 25칸 랜덤 섞기 (Fisher–Yates, 항목 + 도장을 한 칸으로 통째로 이동)
create or replace function public.bingo_shuffle(p_name text)
returns jsonb language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare
  v_p     public.bingo_players;
  v_items text[];
  v_marks text[];
  n_items text[] := array_fill(null::text, array[25]);
  n_marks text[] := array_fill(null::text, array[25]);
  v_ord   int[] := array(select g from generate_series(1, 25) g);
  i int; j int; t int;
begin
  select * into v_p from public.bingo_players
   where name_key = public.bingo_name_key(p_name) for update;
  if not found then raise exception 'player_not_found'; end if;

  v_items := public.bingo_pad25(v_p.items);
  v_marks := public.bingo_pad25(v_p.marks);

  for i in reverse 25..2 loop
    j := 1 + floor(random() * i)::int;
    t := v_ord[i]; v_ord[i] := v_ord[j]; v_ord[j] := t;
  end loop;
  for i in 1..25 loop
    n_items[i] := v_items[v_ord[i]];
    n_marks[i] := v_marks[v_ord[i]];
  end loop;

  update public.bingo_players
     set items = n_items, marks = n_marks, updated_at = now()
   where id = v_p.id
  returning * into v_p;

  return jsonb_build_object('ok', true, 'player', public.bingo_player_json(v_p));
end $$;

-- ============================================================
--  강사용 RPC (PIN 확인)
-- ============================================================

create or replace function public.bingo_admin_state(p_pin text)
returns jsonb language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare
  v_cfg     public.bingo_config;
  v_players jsonb;
  v_cnt     int;
begin
  if not public.bingo_check_pin(p_pin) then raise exception 'bad_pin'; end if;
  select * into v_cfg from public.bingo_config where id = 1;
  select count(*) into v_cnt from public.bingo_players;

  select coalesce(jsonb_agg(x.js order by x.score desc, x.filled desc, x.joined_at asc, x.name asc), '[]'::jsonb)
    into v_players
    from (
      select public.bingo_player_json(p) as js,
             public.bingo_cell_count(p.marks) + 5 * public.bingo_line_count(p.marks) as score,
             public.bingo_cell_count(p.marks) as filled,
             p.joined_at, p.name
        from public.bingo_players p
    ) x;

  return jsonb_build_object(
    'ok', true,
    'count', v_cnt,
    'max', v_cfg.max_players,
    'default_items', to_jsonb(coalesce(v_cfg.default_items, '{}'::text[])),
    'updated_at', v_cfg.updated_at,
    'players', v_players
  );
end $$;

-- 25칸 기본 항목 일괄 배포 (전체 참가자 판을 새 항목으로 바꾸고 도장·점수 초기화)
create or replace function public.bingo_admin_distribute(p_pin text, p_items text[])
returns jsonb language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare
  v_clean text[] := '{}'::text[];
  v_items text[];
  v_txt   text;
  v_n     int := 0;
  v_upd   int := 0;
  i       int;
begin
  if not public.bingo_check_pin(p_pin) then raise exception 'bad_pin'; end if;
  if p_items is not null then
    for i in 1..coalesce(array_length(p_items, 1), 0) loop
      v_txt := public.bingo_clean(p_items[i], 60);
      if v_txt is not null then
        if v_n >= 25 then raise exception 'too_many_items'; end if;
        v_clean := array_append(v_clean, v_txt);
        v_n := v_n + 1;
      end if;
    end loop;
  end if;
  if v_n = 0 then raise exception 'items_required'; end if;

  perform pg_advisory_xact_lock(hashtext('bingo_join'));

  v_items := public.bingo_pad25(v_clean);
  update public.bingo_config
     set default_items = v_clean, updated_at = now()
   where id = 1;

  update public.bingo_players
     set items = v_items, marks = public.bingo_pad25(null), updated_at = now()
   where id is not null;
  get diagnostics v_upd = row_count;

  return jsonb_build_object('ok', true, 'updated', v_upd, 'count_items', v_n);
end $$;

-- 초기화: p_mode = 'marks' (도장·점수만) | 'all' (전체)
create or replace function public.bingo_admin_reset(p_pin text, p_mode text)
returns jsonb language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare
  v_aff int := 0;
begin
  if not public.bingo_check_pin(p_pin) then raise exception 'bad_pin'; end if;
  perform pg_advisory_xact_lock(hashtext('bingo_join'));

  if coalesce(p_mode, '') = 'marks' then
    update public.bingo_players
       set marks = public.bingo_pad25(null), updated_at = now()
     where id is not null;
    get diagnostics v_aff = row_count;
    return jsonb_build_object('ok', true, 'mode', 'marks', 'affected', v_aff);
  elsif coalesce(p_mode, '') = 'all' then
    delete from public.bingo_players where id is not null;
    get diagnostics v_aff = row_count;
    update public.bingo_config set default_items = '{}'::text[], updated_at = now() where id = 1;
    return jsonb_build_object('ok', true, 'mode', 'all', 'deleted', v_aff);
  else
    raise exception 'bad_mode';
  end if;
end $$;

-- ============================================================
--  실행 권한
-- ============================================================

-- 내부 도우미는 외부 호출 차단
revoke all on function
  public.bingo_clean(text, int),
  public.bingo_name_key(text),
  public.bingo_pad25(text[]),
  public.bingo_cell_count(text[]),
  public.bingo_line_count(text[]),
  public.bingo_check_pin(text),
  public.bingo_player_json(public.bingo_players)
  from public, anon, authenticated;

revoke all on function
  public.bingo_join(text),
  public.bingo_state(text),
  public.bingo_add_items(text, text[]),
  public.bingo_set_item(text, int, text),
  public.bingo_set_mark(text, int, text),
  public.bingo_swap(text, int, int),
  public.bingo_shuffle(text),
  public.bingo_admin_state(text),
  public.bingo_admin_distribute(text, text[]),
  public.bingo_admin_reset(text, text)
  from public;

grant execute on function
  public.bingo_join(text),
  public.bingo_state(text),
  public.bingo_add_items(text, text[]),
  public.bingo_set_item(text, int, text),
  public.bingo_set_mark(text, int, text),
  public.bingo_swap(text, int, int),
  public.bingo_shuffle(text),
  public.bingo_admin_state(text),
  public.bingo_admin_distribute(text, text[]),
  public.bingo_admin_reset(text, text)
  to anon, authenticated;

notify pgrst, 'reload schema';
