-- ============================================================
--  히든워드 (Hidden Word) · 연습 게임 + 유사도 탐색 연습 (2026-12-20)
--  Supabase project: joyedu-board (peurtezdswuigbydogum)
--  - hw_state.mode : 'game' | 'practice'
--  - hw_state.explore_open : 참여자 유사도 탐색 연습 열림 여부
--  - 연습 게임은 hw_practice_* 테이블에 분리 저장 → 점수(hw_scores)에 영향 없음
-- ============================================================

alter table public.hw_state add column if not exists mode text not null default 'game';
alter table public.hw_state add column if not exists explore_open boolean not null default false;

create table if not exists public.hw_practice_state (
  id           int primary key default 1,
  setter_team  text not null default '1조',
  phase        text not null default 'setter',   -- setter | guess | reveal
  hidden_word  text not null default '',
  show_word    boolean not null default false,
  show_guesses boolean not null default false,
  updated_at   timestamptz not null default now(),
  constraint hw_practice_state_single check (id = 1)
);
insert into public.hw_practice_state(id) values (1) on conflict (id) do nothing;

create table if not exists public.hw_practice_hints (
  id         bigserial primary key,
  team       text not null,
  word       text not null,
  sim        numeric(5,1) not null default 0,
  created_at timestamptz not null default now()
);
create unique index if not exists hw_practice_hints_word_key
  on public.hw_practice_hints (lower(word));

create table if not exists public.hw_practice_guesses (
  id         bigserial primary key,
  team       text not null unique,
  word       text not null,
  correct    boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.hw_practice_state   enable row level security;
alter table public.hw_practice_hints   enable row level security;
alter table public.hw_practice_guesses enable row level security;

revoke all on public.hw_practice_state, public.hw_practice_hints, public.hw_practice_guesses
  from anon, authenticated;
revoke all on sequence public.hw_practice_hints_id_seq, public.hw_practice_guesses_id_seq
  from anon, authenticated;

-- 정답 비교용 정규화 (앱의 HWSim.normalize 와 같은 규칙)
create or replace function public.hw_norm_word(p text)
returns text language sql immutable as $$
  select regexp_replace(lower(btrim(coalesce(p,''))), '[^0-9a-z가-힣]', '', 'g');
$$;
revoke all on function public.hw_norm_word(text) from public, anon, authenticated;

-- ============================================================
--  참여자용
-- ============================================================

create or replace function public.hw_public(p_team text default '')
returns jsonb language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare
  s      public.hw_state;
  ps     public.hw_practice_state;
  v_team text := btrim(coalesce(p_team,''));
  is_prac boolean;
  is_setter boolean;
  v_hints   jsonb;
  v_scores  jsonb;
  v_my      jsonb := null;
  v_myword  text  := '';
  v_rev     jsonb := null;
  v_teams   jsonb;
begin
  select * into s from public.hw_state where id = 1;
  select * into ps from public.hw_practice_state where id = 1;
  is_prac := (s.mode = 'practice');

  select coalesce(jsonb_object_agg(sc.team, sc.points), '{}'::jsonb)
    into v_scores from public.hw_scores sc;

  v_teams := public.hw_teams(s.team_count);

  if is_prac then
    is_setter := (v_team <> '' and v_team = ps.setter_team);

    select coalesce(jsonb_agg(jsonb_build_object(
             'id', h.id, 'attempt', 1, 'team', h.team,
             'word', h.word, 'sim', h.sim) order by h.id), '[]'::jsonb)
      into v_hints
      from public.hw_practice_hints h;

    if v_team <> '' then
      select jsonb_build_object('word', g.word, 'attempt', 1,
                                'correct', g.correct, 'updated_at', g.updated_at)
        into v_my
        from public.hw_practice_guesses g
       where g.team = v_team;
    end if;

    if is_setter then v_myword := ps.hidden_word; end if;

    if ps.phase = 'reveal' then
      v_rev := jsonb_build_object(
        'word', case when ps.show_word then ps.hidden_word else '' end,
        'guesses', case when ps.show_guesses then (
           select coalesce(jsonb_agg(jsonb_build_object(
                    'team', g.team, 'word', g.word, 'correct', g.correct)
                    order by public.hw_team_no(g.team), g.team), '[]'::jsonb)
             from public.hw_practice_guesses g)
          else '[]'::jsonb end,
        'correct_teams', case when ps.show_guesses then (
           select coalesce(jsonb_agg(distinct g.team), '[]'::jsonb)
             from public.hw_practice_guesses g where g.correct)
          else '[]'::jsonb end
      );
    end if;

    return jsonb_build_object(
      'state', jsonb_build_object(
        'mode', 'practice',
        'explore_open', s.explore_open,
        'team_count', s.team_count,
        'round_no', 1,
        'attempt', 1,
        'setter_team', ps.setter_team,
        'phase', ps.phase,
        'round_mult', 1,
        'show_word', ps.show_word,
        'show_guesses', ps.show_guesses,
        'hidden_len', char_length(ps.hidden_word),
        'hidden_set', (ps.hidden_word <> ''),
        'updated_at', ps.updated_at),
      'teams', v_teams,
      'hints', v_hints,
      'scores', v_scores,
      'my', case when v_team = '' then null else jsonb_build_object(
               'team', v_team, 'is_setter', is_setter,
               'word', v_myword, 'guess', v_my) end,
      'reveal', v_rev);
  end if;

  -- ---------- 본게임 ----------
  is_setter := (v_team <> '' and v_team = s.setter_team);

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', h.id, 'attempt', h.attempt, 'team', h.team,
           'word', h.word, 'sim', h.sim) order by h.attempt, h.id), '[]'::jsonb)
    into v_hints
    from public.hw_hints h
   where h.round_no = s.round_no;

  if v_team <> '' then
    select jsonb_build_object('word', g.word, 'attempt', g.attempt,
                              'correct', g.correct, 'updated_at', g.updated_at)
      into v_my
      from public.hw_guesses g
     where g.round_no = s.round_no and g.attempt = s.attempt and g.team = v_team;
  end if;

  if is_setter then v_myword := s.hidden_word; end if;

  if s.phase = 'reveal' then
    v_rev := jsonb_build_object(
      'word', case when s.show_word then s.hidden_word else '' end,
      'guesses', case when s.show_guesses then (
         select coalesce(jsonb_agg(jsonb_build_object(
                  'team', g.team, 'word', g.word, 'correct', g.correct)
                  order by public.hw_team_no(g.team), g.team), '[]'::jsonb)
           from public.hw_guesses g
          where g.round_no = s.round_no and g.attempt = s.attempt)
        else '[]'::jsonb end,
      'correct_teams', case when s.show_guesses then (
         select coalesce(jsonb_agg(distinct g.team), '[]'::jsonb)
           from public.hw_guesses g
          where g.round_no = s.round_no and g.correct and g.attempt = s.attempt)
        else '[]'::jsonb end
    );
  end if;

  return jsonb_build_object(
    'state', jsonb_build_object(
      'mode', 'game',
      'explore_open', s.explore_open,
      'team_count', s.team_count,
      'round_no', s.round_no,
      'attempt', s.attempt,
      'setter_team', s.setter_team,
      'phase', s.phase,
      'round_mult', s.round_mult,
      'show_word', s.show_word,
      'show_guesses', s.show_guesses,
      'hidden_len', char_length(s.hidden_word),
      'hidden_set', (s.hidden_word <> ''),
      'updated_at', s.updated_at),
    'teams', v_teams,
    'hints', v_hints,
    'scores', v_scores,
    'my', case when v_team = '' then null else jsonb_build_object(
             'team', v_team, 'is_setter', is_setter,
             'word', v_myword, 'guess', v_my) end,
    'reveal', v_rev);
end $$;

-- 출제조: 히든워드 저장 (힌트가 이미 있으면 변경 불가) — 본게임/연습 공용
create or replace function public.hw_set_word(p_team text, p_word text)
returns jsonb language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare
  s public.hw_state;
  ps public.hw_practice_state;
  w text := btrim(coalesce(p_word,''));
begin
  select * into s from public.hw_state where id = 1;
  if w = '' then raise exception 'word_required'; end if;
  if char_length(w) > 20 then w := left(w, 20); end if;

  if s.mode = 'practice' then
    select * into ps from public.hw_practice_state where id = 1;
    if btrim(coalesce(p_team,'')) <> ps.setter_team then raise exception 'not_setter'; end if;
    if ps.phase = 'reveal' then raise exception 'phase_closed'; end if;
    if exists (select 1 from public.hw_practice_hints) then raise exception 'hints_exist'; end if;
    update public.hw_practice_state set hidden_word = w, updated_at = now() where id = 1;
    return jsonb_build_object('ok', true, 'word', w);
  end if;

  if btrim(coalesce(p_team,'')) <> s.setter_team then raise exception 'not_setter'; end if;
  if exists (select 1 from public.hw_hints where round_no = s.round_no) then
    raise exception 'hints_exist';
  end if;
  update public.hw_state set hidden_word = w, updated_at = now() where id = 1;
  return jsonb_build_object('ok', true, 'word', w);
end $$;

-- 출제조: 힌트 추가 (95 이상이면 힌트 단계 자동 종료) — 본게임/연습 공용
create or replace function public.hw_add_hint(p_team text, p_word text, p_sim numeric)
returns jsonb language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare
  s public.hw_state;
  ps public.hw_practice_state;
  w text := btrim(coalesce(p_word,''));
  v_sim numeric(5,1) := greatest(0, least(100, coalesce(p_sim, 0)));
  v_close boolean := false;
begin
  select * into s from public.hw_state where id = 1;

  if s.mode = 'practice' then
    select * into ps from public.hw_practice_state where id = 1;
    if btrim(coalesce(p_team,'')) <> ps.setter_team then raise exception 'not_setter'; end if;
    if ps.hidden_word = '' then raise exception 'word_first'; end if;
    if ps.phase = 'reveal' then raise exception 'phase_closed'; end if;
    if w = '' then raise exception 'word_required'; end if;
    if char_length(w) > 20 then w := left(w, 20); end if;

    insert into public.hw_practice_hints(team, word, sim)
    values (ps.setter_team, w, v_sim)
    on conflict (lower(word)) do nothing;

    if v_sim >= 95 then
      update public.hw_practice_state set phase = 'reveal', updated_at = now() where id = 1;
      v_close := true;
    else
      update public.hw_practice_state set updated_at = now() where id = 1;
    end if;

    return jsonb_build_object('ok', true, 'sim', v_sim, 'auto_closed', v_close);
  end if;

  if btrim(coalesce(p_team,'')) <> s.setter_team then raise exception 'not_setter'; end if;
  if s.hidden_word = '' then raise exception 'word_first'; end if;
  if s.phase = 'reveal' then raise exception 'phase_closed'; end if;
  if w = '' then raise exception 'word_required'; end if;
  if char_length(w) > 20 then w := left(w, 20); end if;

  insert into public.hw_hints(round_no, attempt, team, word, sim)
  values (s.round_no, s.attempt, s.setter_team, w, v_sim)
  on conflict (round_no, attempt, lower(word)) do nothing;

  if v_sim >= 95 then
    update public.hw_state set phase = 'reveal', updated_at = now() where id = 1;
    v_close := true;
  else
    update public.hw_state set updated_at = now() where id = 1;
  end if;

  -- 본게임에서 첫 힌트가 나오면 유사도 탐색 연습은 자동으로 잠근다
  update public.hw_state set explore_open = false where id = 1;

  return jsonb_build_object('ok', true, 'sim', v_sim, 'auto_closed', v_close);
end $$;

-- 추리조: 정답 제출 / 수정 (정답 입력 중 단계에서만) — 본게임/연습 공용
create or replace function public.hw_guess(p_team text, p_word text)
returns jsonb language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare
  s public.hw_state;
  ps public.hw_practice_state;
  w text := btrim(coalesce(p_word,''));
  t text := btrim(coalesce(p_team,''));
begin
  select * into s from public.hw_state where id = 1;

  if s.mode = 'practice' then
    select * into ps from public.hw_practice_state where id = 1;
    if t = '' then raise exception 'team_required'; end if;
    if t = ps.setter_team then raise exception 'setter_cannot_guess'; end if;
    if ps.phase <> 'guess' then raise exception 'phase_closed'; end if;
    if w = '' then raise exception 'word_required'; end if;
    if char_length(w) > 30 then w := left(w, 30); end if;

    insert into public.hw_practice_guesses(team, word, correct, updated_at)
    values (t, w, false, now())
    on conflict (team) do update
      set word = excluded.word, correct = false, updated_at = now();
    update public.hw_practice_state set updated_at = now() where id = 1;
    return jsonb_build_object('ok', true);
  end if;

  if t = '' then raise exception 'team_required'; end if;
  if t = s.setter_team then raise exception 'setter_cannot_guess'; end if;
  if s.phase <> 'guess' then raise exception 'phase_closed'; end if;
  if w = '' then raise exception 'word_required'; end if;
  if char_length(w) > 30 then w := left(w, 30); end if;

  insert into public.hw_guesses(round_no, attempt, team, word, correct, updated_at)
  values (s.round_no, s.attempt, t, w, false, now())
  on conflict (round_no, attempt, team) do update
    set word = excluded.word, correct = false, updated_at = now();
  update public.hw_state set updated_at = now() where id = 1;
  return jsonb_build_object('ok', true);
end $$;

-- ============================================================
--  강사용 (PIN)
-- ============================================================

create or replace function public.hw_admin_state(p_pin text)
returns jsonb language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare
  s public.hw_state;
  ps public.hw_practice_state;
  v_hints   jsonb;
  v_guesses jsonb;
  v_scores  jsonb;
begin
  perform public.hw_check_pin(p_pin);
  select * into s from public.hw_state where id = 1;

  select coalesce(jsonb_object_agg(sc.team, sc.points), '{}'::jsonb)
    into v_scores from public.hw_scores sc;

  if s.mode = 'practice' then
    select * into ps from public.hw_practice_state where id = 1;

    select coalesce(jsonb_agg(jsonb_build_object(
             'id', h.id, 'attempt', 1, 'team', h.team, 'word', h.word,
             'sim', h.sim, 'created_at', h.created_at) order by h.id), '[]'::jsonb)
      into v_hints from public.hw_practice_hints h;

    select coalesce(jsonb_agg(jsonb_build_object(
             'id', g.id, 'attempt', 1, 'team', g.team, 'word', g.word,
             'correct', g.correct, 'updated_at', g.updated_at)
             order by public.hw_team_no(g.team), g.team), '[]'::jsonb)
      into v_guesses from public.hw_practice_guesses g;

    return jsonb_build_object(
      'state', jsonb_build_object(
        'mode', 'practice', 'explore_open', s.explore_open,
        'team_count', s.team_count, 'round_no', 1, 'attempt', 1,
        'setter_team', ps.setter_team, 'phase', ps.phase, 'hidden_word', ps.hidden_word,
        'round_mult', 1, 'show_word', ps.show_word,
        'show_guesses', ps.show_guesses, 'updated_at', ps.updated_at),
      'teams', public.hw_teams(s.team_count),
      'hints', v_hints, 'guesses', v_guesses, 'scores', v_scores,
      'log', '[]'::jsonb);
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', h.id, 'attempt', h.attempt, 'team', h.team, 'word', h.word,
           'sim', h.sim, 'created_at', h.created_at) order by h.attempt, h.id), '[]'::jsonb)
    into v_hints from public.hw_hints h where h.round_no = s.round_no;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', g.id, 'attempt', g.attempt, 'team', g.team, 'word', g.word,
           'correct', g.correct, 'updated_at', g.updated_at)
           order by public.hw_team_no(g.team), g.team, g.attempt), '[]'::jsonb)
    into v_guesses from public.hw_guesses g where g.round_no = s.round_no;

  return jsonb_build_object(
    'state', jsonb_build_object(
      'mode', 'game', 'explore_open', s.explore_open,
      'team_count', s.team_count, 'round_no', s.round_no, 'attempt', s.attempt,
      'setter_team', s.setter_team, 'phase', s.phase, 'hidden_word', s.hidden_word,
      'round_mult', s.round_mult, 'show_word', s.show_word,
      'show_guesses', s.show_guesses, 'updated_at', s.updated_at),
    'teams', public.hw_teams(s.team_count),
    'hints', v_hints, 'guesses', v_guesses, 'scores', v_scores,
    'log', (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'kind', l.kind,
              'payload', l.payload, 'created_at', l.created_at) order by l.id desc),
              '[]'::jsonb) from (select * from public.hw_log order by id desc limit 12) l));
end $$;

-- 설정 변경 (넘긴 값만 반영). p_mode: 'game' | 'practice', p_explore: 유사도 탐색 열림
drop function if exists public.hw_config(text, int, int, int, text, text, int, boolean, boolean);
create or replace function public.hw_config(
  p_pin text,
  p_team_count int default null,
  p_round_no   int default null,
  p_attempt    int default null,
  p_setter     text default null,
  p_phase      text default null,
  p_round_mult int default null,
  p_show_word    boolean default null,
  p_show_guesses boolean default null,
  p_mode         text default null,
  p_explore      boolean default null)
returns jsonb language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare
  s public.hw_state;
  ps public.hw_practice_state;
  v_count int;
  v_mode text;
  v_setter text;
  v_enter_practice boolean := false;
begin
  perform public.hw_check_pin(p_pin);
  select * into s from public.hw_state where id = 1;
  select * into ps from public.hw_practice_state where id = 1;

  v_count := case when p_team_count is null then s.team_count
                  else greatest(2, least(24, p_team_count)) end;
  v_mode := case when p_mode in ('game','practice') then p_mode else s.mode end;
  v_enter_practice := (v_mode = 'practice' and s.mode <> 'practice');

  update public.hw_state set team_count = v_count where id = 1;

  if v_mode = 'practice' then
    if v_enter_practice then
      delete from public.hw_practice_hints where id > 0;
      delete from public.hw_practice_guesses where id > 0;
      update public.hw_practice_state
         set phase = 'setter', hidden_word = '', show_word = false, show_guesses = false,
             updated_at = now()
       where id = 1;
    end if;
    select * into ps from public.hw_practice_state where id = 1;

    v_setter := coalesce(nullif(btrim(p_setter), ''), ps.setter_team);
    if public.hw_team_no(v_setter) is null or public.hw_team_no(v_setter) > v_count then
      v_setter := '1조';
    end if;

    update public.hw_practice_state set
      setter_team = v_setter,
      phase = case when p_phase in ('setter','guess','reveal') then p_phase else phase end,
      show_word    = coalesce(p_show_word, show_word),
      show_guesses = coalesce(p_show_guesses, show_guesses),
      updated_at = now()
    where id = 1;

    update public.hw_state set
      mode = 'practice',
      explore_open = case when p_explore is not null then p_explore
                          when v_enter_practice then false
                          else explore_open end,
      updated_at = now()
    where id = 1;
  else
    v_setter := coalesce(nullif(btrim(p_setter), ''), s.setter_team);
    if public.hw_team_no(v_setter) is null or public.hw_team_no(v_setter) > v_count then
      v_setter := '1조';
    end if;

    update public.hw_state set
      round_no    = coalesce(p_round_no, round_no),
      attempt     = case when p_attempt is null then attempt else greatest(1, least(6, p_attempt)) end,
      setter_team = v_setter,
      phase       = case when p_phase in ('setter','guess','reveal') then p_phase else phase end,
      round_mult  = case when p_round_mult is null then round_mult else greatest(1, least(5, p_round_mult)) end,
      show_word    = coalesce(p_show_word, show_word),
      show_guesses = coalesce(p_show_guesses, show_guesses),
      mode = 'game',
      explore_open = case when p_explore is not null then p_explore
                          when s.mode = 'practice' then false
                          else explore_open end,
      updated_at  = now()
    where id = 1;
  end if;

  select * into s from public.hw_state where id = 1;
  return jsonb_build_object('ok', true, 'state', to_jsonb(s));
end $$;

-- 연습 게임 다시 하기 (연습 기록만 비운다)
create or replace function public.hw_practice_reset(p_pin text)
returns jsonb language plpgsql security definer set search_path to 'public','pg_temp' as $$
begin
  perform public.hw_check_pin(p_pin);
  delete from public.hw_practice_hints where id > 0;
  delete from public.hw_practice_guesses where id > 0;
  update public.hw_practice_state
     set phase = 'setter', hidden_word = '', show_word = false, show_guesses = false,
         updated_at = now()
   where id = 1;
  update public.hw_state set updated_at = now() where id = 1;
  return jsonb_build_object('ok', true);
end $$;

-- 연습 게임 결과 공개 (정확히 같은 단어를 낸 조는 자동 정답 표시, 점수 없음)
create or replace function public.hw_practice_reveal(p_pin text)
returns jsonb language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare
  ps public.hw_practice_state;
begin
  perform public.hw_check_pin(p_pin);
  select * into ps from public.hw_practice_state where id = 1;
  update public.hw_practice_guesses g
     set correct = (public.hw_norm_word(g.word) <> ''
                    and public.hw_norm_word(g.word) = public.hw_norm_word(ps.hidden_word)),
         updated_at = now()
   where g.id > 0;
  update public.hw_practice_state
     set phase = 'reveal', show_word = true, show_guesses = true, updated_at = now()
   where id = 1;
  update public.hw_state set updated_at = now() where id = 1;
  return jsonb_build_object('ok', true);
end $$;

-- 연습 게임 정답 표시 수정
create or replace function public.hw_practice_set_correct(p_pin text, p_teams text[] default '{}')
returns jsonb language plpgsql security definer set search_path to 'public','pg_temp' as $$
begin
  perform public.hw_check_pin(p_pin);
  update public.hw_practice_guesses set correct = (team = any(coalesce(p_teams,'{}'))), updated_at = now() where id > 0;
  update public.hw_practice_state set updated_at = now() where id = 1;
  return jsonb_build_object('ok', true);
end $$;

-- 본게임 채점/정답 표시는 연습 모드에서 막는다. 힌트 수정·삭제는 모드에 따라 해당 테이블에 적용
drop function if exists public.hw_set_hint_sim(text, bigint, numeric);
create or replace function public.hw_set_hint_sim(p_pin text, p_id bigint, p_sim numeric)
returns jsonb language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare
  s public.hw_state;
begin
  perform public.hw_check_pin(p_pin);
  select * into s from public.hw_state where id = 1;
  if s.mode = 'practice' then
    update public.hw_practice_hints set sim = greatest(0, least(100, coalesce(p_sim,0))) where id = p_id;
    update public.hw_practice_state set updated_at = now() where id = 1;
  else
    update public.hw_hints set sim = greatest(0, least(100, coalesce(p_sim,0))) where id = p_id;
    update public.hw_state set updated_at = now() where id = 1;
  end if;
  return jsonb_build_object('ok', true);
end $$;

drop function if exists public.hw_del_hint(text, bigint);
create or replace function public.hw_del_hint(p_pin text, p_id bigint)
returns jsonb language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare
  s public.hw_state;
begin
  perform public.hw_check_pin(p_pin);
  select * into s from public.hw_state where id = 1;
  if s.mode = 'practice' then
    delete from public.hw_practice_hints where id = p_id;
    update public.hw_practice_state set updated_at = now() where id = 1;
  else
    delete from public.hw_hints where id = p_id;
    update public.hw_state set updated_at = now() where id = 1;
  end if;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.hw_set_correct(p_pin text, p_teams text[] default '{}')
returns jsonb language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare
  s public.hw_state;
begin
  perform public.hw_check_pin(p_pin);
  select * into s from public.hw_state where id = 1;
  if s.mode = 'practice' then raise exception 'practice_mode'; end if;
  update public.hw_guesses g set correct = (g.team = any(coalesce(p_teams,'{}')))
   where g.round_no = s.round_no;
  update public.hw_state set updated_at = now() where id = 1;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.hw_award(p_pin text, p_teams text[] default null)
returns jsonb language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare
  s public.hw_state;
  v_correct text[];
  v_changes jsonb := '[]'::jsonb;
  v_pts int;
  v_total int := 0;
  t text;
  v_kind text;
begin
  perform public.hw_check_pin(p_pin);
  select * into s from public.hw_state where id = 1;
  if s.mode = 'practice' then raise exception 'practice_mode'; end if;

  if p_teams is not null then
    update public.hw_guesses g set correct = (g.team = any(p_teams))
     where g.round_no = s.round_no;
  end if;

  select coalesce(array_agg(distinct g.team), '{}')
    into v_correct
    from public.hw_guesses g
   where g.round_no = s.round_no and g.correct;

  if array_length(v_correct, 1) is not null then
    v_kind := 'guess';
    v_pts := 1 * s.round_mult;
    foreach t in array v_correct loop
      insert into public.hw_scores(team, points, updated_at) values (t, v_pts, now())
      on conflict (team) do update set points = public.hw_scores.points + v_pts, updated_at = now();
      v_changes := v_changes || jsonb_build_object('team', t, 'delta', v_pts);
      v_total := v_total + v_pts;
    end loop;
  else
    v_kind := 'setter';
    v_pts := s.attempt * s.round_mult;
    insert into public.hw_scores(team, points, updated_at) values (s.setter_team, v_pts, now())
    on conflict (team) do update set points = public.hw_scores.points + v_pts, updated_at = now();
    v_changes := v_changes || jsonb_build_object('team', s.setter_team, 'delta', v_pts);
    v_total := v_pts;
  end if;

  insert into public.hw_log(kind, payload)
  values ('award', jsonb_build_object(
    'round_no', s.round_no, 'attempt', s.attempt, 'mult', s.round_mult,
    'kind', v_kind, 'correct', to_jsonb(v_correct), 'changes', v_changes,
    'setter', s.setter_team));

  update public.hw_state set show_word = true, show_guesses = true, updated_at = now() where id = 1;
  return jsonb_build_object('ok', true, 'kind', v_kind, 'total', v_total,
           'changes', v_changes, 'correct', to_jsonb(v_correct));
end $$;

-- ---------- 실행 권한 ----------
grant execute on function
  public.hw_public(text),
  public.hw_set_word(text, text),
  public.hw_add_hint(text, text, numeric),
  public.hw_guess(text, text)
  to anon, authenticated;

grant execute on function
  public.hw_admin_state(text),
  public.hw_config(text, int, int, int, text, text, int, boolean, boolean, text, boolean),
  public.hw_practice_reset(text),
  public.hw_practice_reveal(text),
  public.hw_practice_set_correct(text, text[]),
  public.hw_set_hint_sim(text, bigint, numeric),
  public.hw_del_hint(text, bigint),
  public.hw_set_correct(text, text[]),
  public.hw_award(text, text[]),
  public.hw_undo(text),
  public.hw_adjust(text, text, int),
  public.hw_next_attempt(text),
  public.hw_next_round(text),
  public.hw_reset_round(text),
  public.hw_reset_all(text)
  to anon, authenticated;
