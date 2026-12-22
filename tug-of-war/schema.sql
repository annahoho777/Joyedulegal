CREATE TABLE public.tug_games (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), team_a text NOT NULL DEFAULT 'A팀', team_b text NOT NULL DEFAULT 'B팀', status text NOT NULL DEFAULT 'waiting', pulls_a integer NOT NULL DEFAULT 0, pulls_b integer NOT NULL DEFAULT 0, count_a integer NOT NULL DEFAULT 0, count_b integer NOT NULL DEFAULT 0, starts_at timestamptz, ends_at timestamptz, winner text, round integer NOT NULL DEFAULT 1);
GRANT SELECT ON public.tug_games TO anon, authenticated; GRANT ALL ON public.tug_games TO service_role;
ALTER TABLE public.tug_games ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Public game scoreboard" ON public.tug_games FOR SELECT TO anon, authenticated USING (true);
CREATE TABLE public.tug_hosts (game_id uuid PRIMARY KEY REFERENCES public.tug_games(id) ON DELETE CASCADE, token uuid NOT NULL);
GRANT ALL ON public.tug_hosts TO service_role; ALTER TABLE public.tug_hosts ENABLE ROW LEVEL SECURITY;
CREATE TABLE public.tug_players (token uuid PRIMARY KEY, game_id uuid NOT NULL REFERENCES public.tug_games(id) ON DELETE CASCADE, team text NOT NULL, pulls integer NOT NULL DEFAULT 0, seen_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX tug_players_game_idx ON public.tug_players(game_id);
GRANT ALL ON public.tug_players TO service_role; ALTER TABLE public.tug_players ENABLE ROW LEVEL SECURITY;
ALTER PUBLICATION supabase_realtime ADD TABLE public.tug_games;
CREATE OR REPLACE FUNCTION public.tug_create(p_token uuid) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$ DECLARE gid uuid; BEGIN INSERT INTO public.tug_games DEFAULT VALUES RETURNING id INTO gid; INSERT INTO public.tug_hosts VALUES (gid,p_token); RETURN gid; END $$;
CREATE OR REPLACE FUNCTION public.tug_action(p_game uuid, p_action text, p_token uuid DEFAULT NULL, p_team text DEFAULT NULL, p_a text DEFAULT NULL, p_b text DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE g public.tug_games; pl public.tug_players; balance numeric; BEGIN
 SELECT * INTO g FROM public.tug_games WHERE id=p_game FOR UPDATE; IF NOT FOUND THEN RAISE EXCEPTION '경기를 찾을 수 없습니다'; END IF;
 IF p_action IN ('start','reset','rename') AND NOT EXISTS(SELECT 1 FROM public.tug_hosts WHERE game_id=p_game AND token=p_token) THEN RAISE EXCEPTION '강사 권한이 필요합니다'; END IF;
 IF g.status='countdown' AND now()>=g.starts_at THEN g.status:='playing'; END IF;
 IF g.status='playing' AND now()>=g.ends_at THEN g.status:='finished'; END IF;
 IF p_action='join' THEN
 IF g.status NOT IN ('waiting','finished') THEN RAISE EXCEPTION '다음 경기에서 참여해 주세요'; END IF;
 IF p_team NOT IN ('a','b') OR p_token IS NULL THEN RAISE EXCEPTION '팀을 선택해 주세요'; END IF;
 INSERT INTO public.tug_players(token,game_id,team) VALUES(p_token,p_game,p_team) ON CONFLICT(token) DO UPDATE SET team=excluded.team,seen_at=now() WHERE tug_players.game_id=p_game;
 ELSIF p_action='heartbeat' THEN UPDATE public.tug_players SET seen_at=now() WHERE token=p_token AND game_id=p_game;
 ELSIF p_action='pull' AND g.status='playing' THEN
 SELECT * INTO pl FROM public.tug_players WHERE token=p_token AND game_id=p_game;
 IF NOT FOUND THEN RAISE EXCEPTION '먼저 팀을 선택해 주세요'; END IF;
 UPDATE public.tug_players SET pulls=pulls+1,seen_at=now() WHERE token=p_token;
 IF pl.team='a' THEN g.pulls_a:=g.pulls_a+1; ELSE g.pulls_b:=g.pulls_b+1; END IF;
 ELSIF p_action='rename' AND g.status='waiting' THEN g.team_a:=coalesce(nullif(left(trim(p_a),20),''),'A팀'); g.team_b:=coalesce(nullif(left(trim(p_b),20),''),'B팀');
 ELSIF p_action='reset' THEN g.status:='waiting'; g.pulls_a:=0; g.pulls_b:=0; g.starts_at:=NULL; g.ends_at:=NULL; g.winner:=NULL; g.round:=g.round+1; UPDATE public.tug_players SET pulls=0 WHERE game_id=p_game;
 END IF;
 IF g.status='waiting' THEN SELECT count(*) FILTER(WHERE team='a'),count(*) FILTER(WHERE team='b') INTO g.count_a,g.count_b FROM public.tug_players WHERE game_id=p_game AND seen_at>now()-interval '45 seconds'; END IF;
 IF p_action='start' AND g.status='waiting' THEN IF g.count_a=0 OR g.count_b=0 THEN RAISE EXCEPTION '양 팀에 한 명 이상 참여해야 합니다'; END IF; g.status:='countdown';g.starts_at:=now()+interval '3 seconds';g.ends_at:=g.starts_at+interval '30 seconds'; END IF;
 balance:=g.pulls_a::numeric/greatest(g.count_a,1)-g.pulls_b::numeric/greatest(g.count_b,1);
 IF g.status='playing' AND abs(balance)>=20 THEN g.status:='finished'; END IF;
 IF g.status='finished' THEN g.winner:=CASE WHEN balance>0 THEN 'a' WHEN balance<0 THEN 'b' ELSE 'draw' END; END IF;
 UPDATE public.tug_games SET team_a=g.team_a,team_b=g.team_b,status=g.status,pulls_a=g.pulls_a,pulls_b=g.pulls_b,count_a=g.count_a,count_b=g.count_b,starts_at=g.starts_at,ends_at=g.ends_at,winner=g.winner,round=g.round WHERE id=p_game AND (team_a,team_b,status,pulls_a,pulls_b,count_a,count_b,starts_at,ends_at,winner,round) IS DISTINCT FROM (g.team_a,g.team_b,g.status,g.pulls_a,g.pulls_b,g.count_a,g.count_b,g.starts_at,g.ends_at,g.winner,g.round);
 RETURN to_jsonb(g); END $$;
REVOKE ALL ON FUNCTION public.tug_create(uuid) FROM PUBLIC; GRANT EXECUTE ON FUNCTION public.tug_create(uuid) TO anon,authenticated;
REVOKE ALL ON FUNCTION public.tug_action(uuid,text,uuid,text,text,text) FROM PUBLIC; GRANT EXECUTE ON FUNCTION public.tug_action(uuid,text,uuid,text,text,text) TO anon,authenticated;CREATE OR REPLACE FUNCTION public.tug_play_action(p_game uuid,p_action text,p_token uuid,p_team text DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ DECLARE result jsonb; mine integer; BEGIN IF p_action NOT IN ('join','heartbeat','pull','tick') THEN RAISE EXCEPTION '허용되지 않은 동작'; END IF; result:=public.tug_action(p_game,p_action,p_token,p_team); SELECT pulls INTO mine FROM public.tug_players WHERE game_id=p_game AND token=p_token; RETURN result || jsonb_build_object('my_pulls',coalesce(mine,0)); END $$;
REVOKE ALL ON FUNCTION public.tug_play_action(uuid,text,uuid,text) FROM PUBLIC; GRANT EXECUTE ON FUNCTION public.tug_play_action(uuid,text,uuid,text) TO anon,authenticated;