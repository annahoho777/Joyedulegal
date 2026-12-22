-- ============================================================
--  히든워드 (Hidden Word) · 강사 출제조 대리 입력 RPC (2026-12-22)
--  Supabase project: joyedu-board (peurtezdswuigbydogum)
--  - 출제조가 히든워드/힌트를 화면에 넣지 못할 때 강사(?admin=1, PIN 확인)가 대신 저장
--  - 기존 참여자 RPC(hw_set_word, hw_add_hint)와 달리 출제조 여부를 묻지 않고
--    p_pin 검증만으로 현재 출제조(setter_team) 자리에 입력한다.
--  - 본게임/연습 게임 모드에 따라 해당 테이블(hw_state/hw_hints 또는 hw_practice_*)에 적용
-- ============================================================

-- 강사 대리: 현재 출제조의 히든워드(정답) 저장/변경
--  - 빈 문자열 거부 / 결과 공개(reveal) 단계에서는 변경 불가
--  - 힌트가 이미 있어도 강사 권한으로 덮어쓸 수 있다(힌트는 유지)
create or replace function public.hw_admin_set_word(p_pin text, p_word text)
returns jsonb language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare
  s public.hw_state;
  ps public.hw_practice_state;
  w text := btrim(coalesce(p_word,''));
  v_hints int := 0;
begin
  perform public.hw_check_pin(p_pin);
  if w = '' then raise exception 'word_required'; end if;
  if char_length(w) > 20 then w := left(w, 20); end if;
  select * into s from public.hw_state where id = 1;

  if s.mode = 'practice' then
    select * into ps from public.hw_practice_state where id = 1;
    if ps.phase = 'reveal' then raise exception 'phase_closed'; end if;
    select count(*) into v_hints from public.hw_practice_hints;
    update public.hw_practice_state set hidden_word = w, updated_at = now() where id = 1;
    update public.hw_state set updated_at = now() where id = 1;
    return jsonb_build_object('ok', true, 'word', w, 'hints', v_hints, 'mode', 'practice');
  end if;

  if s.phase = 'reveal' then raise exception 'phase_closed'; end if;
  select count(*) into v_hints from public.hw_hints where round_no = s.round_no;
  update public.hw_state set hidden_word = w, updated_at = now() where id = 1;
  return jsonb_build_object('ok', true, 'word', w, 'hints', v_hints, 'mode', 'game');
end $$;

-- 강사 대리: 현재 출제조 대신 힌트 추가
--  - 기존 hw_add_hint와 동일: 95% 이상이면 결과 공개(reveal)로 자동 종료,
--    본게임에서는 첫 힌트 등록 시 유사도 탐색 연습(explore_open) 자동 잠금
--  - 정답이 없으면 word_first / 결과 공개 단계면 phase_closed / 정답과 같은 단어면 same_as_word
create or replace function public.hw_admin_add_hint(p_pin text, p_word text, p_pct numeric)
returns jsonb language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare
  s public.hw_state;
  ps public.hw_practice_state;
  w text := btrim(coalesce(p_word,''));
  v_sim numeric(5,1) := greatest(0, least(100, coalesce(p_pct, 0)));
  v_close boolean := false;
begin
  perform public.hw_check_pin(p_pin);
  if w = '' then raise exception 'word_required'; end if;
  if char_length(w) > 20 then w := left(w, 20); end if;
  select * into s from public.hw_state where id = 1;

  if s.mode = 'practice' then
    select * into ps from public.hw_practice_state where id = 1;
    if ps.hidden_word = '' then raise exception 'word_first'; end if;
    if ps.phase = 'reveal' then raise exception 'phase_closed'; end if;
    if public.hw_norm_word(w) = public.hw_norm_word(ps.hidden_word) then raise exception 'same_as_word'; end if;

    insert into public.hw_practice_hints(team, word, sim)
    values (ps.setter_team, w, v_sim)
    on conflict (lower(word)) do nothing;

    if v_sim >= 95 then
      update public.hw_practice_state set phase = 'reveal', updated_at = now() where id = 1;
      v_close := true;
    else
      update public.hw_practice_state set updated_at = now() where id = 1;
    end if;
    update public.hw_state set updated_at = now() where id = 1;

    return jsonb_build_object('ok', true, 'sim', v_sim, 'auto_closed', v_close);
  end if;

  if s.hidden_word = '' then raise exception 'word_first'; end if;
  if s.phase = 'reveal' then raise exception 'phase_closed'; end if;
  if public.hw_norm_word(w) = public.hw_norm_word(s.hidden_word) then raise exception 'same_as_word'; end if;

  insert into public.hw_hints(round_no, attempt, team, word, sim)
  values (s.round_no, s.attempt, s.setter_team, w, v_sim)
  on conflict (round_no, attempt, lower(word)) do nothing;

  if v_sim >= 95 then
    update public.hw_state set phase = 'reveal', updated_at = now() where id = 1;
    v_close := true;
  else
    update public.hw_state set updated_at = now() where id = 1;
  end if;

  -- 본게임에서 힌트가 등록되면 유사도 탐색 연습은 자동으로 잠근다 (hw_add_hint와 동일)
  update public.hw_state set explore_open = false where id = 1;

  return jsonb_build_object('ok', true, 'sim', v_sim, 'auto_closed', v_close);
end $$;

-- 강사 대리: 잘못 남은 정답 비우기 (힌트·답안이 없을 때만, 빈 상태로 되돌림)
--  - 정답 입력 단계(guess)에서 비우면 힌트 제시 단계(setter)로 되돌린다
create or replace function public.hw_admin_clear_word(p_pin text)
returns jsonb language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare
  s public.hw_state;
  ps public.hw_practice_state;
begin
  perform public.hw_check_pin(p_pin);
  select * into s from public.hw_state where id = 1;

  if s.mode = 'practice' then
    select * into ps from public.hw_practice_state where id = 1;
    if ps.phase = 'reveal' then raise exception 'phase_closed'; end if;
    if exists (select 1 from public.hw_practice_hints) then raise exception 'hints_exist'; end if;
    if exists (select 1 from public.hw_practice_guesses) then raise exception 'guesses_exist'; end if;
    update public.hw_practice_state
       set hidden_word = '',
           phase = case when phase = 'guess' then 'setter' else phase end,
           updated_at = now()
     where id = 1;
    update public.hw_state set updated_at = now() where id = 1;
    return jsonb_build_object('ok', true, 'mode', 'practice');
  end if;

  if s.phase = 'reveal' then raise exception 'phase_closed'; end if;
  if exists (select 1 from public.hw_hints where round_no = s.round_no) then raise exception 'hints_exist'; end if;
  if exists (select 1 from public.hw_guesses where round_no = s.round_no) then raise exception 'guesses_exist'; end if;
  update public.hw_state
     set hidden_word = '',
         phase = case when phase = 'guess' then 'setter' else phase end,
         updated_at = now()
   where id = 1;
  return jsonb_build_object('ok', true, 'mode', 'game');
end $$;

revoke all on function public.hw_admin_set_word(text, text) from public;
revoke all on function public.hw_admin_add_hint(text, text, numeric) from public;
revoke all on function public.hw_admin_clear_word(text) from public;

grant execute on function
  public.hw_admin_set_word(text, text),
  public.hw_admin_add_hint(text, text, numeric),
  public.hw_admin_clear_word(text)
  to anon, authenticated;
