# 당겨! — 폰 줄다리기 (Team Tug Challenge) · 3D 중계 화면

휴대폰 하나로 하는 실시간 팀 줄다리기 게임을 **추가 결제 0원**(기존 `joyedu-board` Supabase + GitHub Pages)으로 독립 배포한 버전입니다.
Lovable 원본(커밋 `3688d6b…`)의 **경기 로직·참가자 화면은 그대로 보존**하고, 강사 중계 화면의 `src/components/game-art.tsx`(기존 SVG)만 **Three.js 3D 경기장**으로 교체했습니다.

- 라이브(강사): https://annahoho777.github.io/Joyedulegal/tug-of-war/#/host
- 참가자: 강사 화면의 QR / 참가 링크(`…/tug-of-war/#/play?room=<game-id>`)
- 라우팅: 해시 히스토리(`#/host`, `#/play?room=…`) — GitHub Pages 서브경로에서 새로고침·직접 링크 404 없음

## 보존한 원본 로직
- `src/lib/game.ts` — `average`, `position`, `winner` (1인당 평균 당김, 차이 20이면 줄 끝·즉시 우승)
- `src/hooks/use-game.ts` — Supabase Realtime 구독 + 5초 폴백 폴링 + 1초 tick
- `src/components/play-screen.tsx` — 참가자 폰 화면(큰 터치/스와이프 영역, 내 당김 횟수만 표시, 3D 캔버스 없음)
- `src/integrations/supabase/client.ts`, `src/integrations/supabase/types.ts` — Supabase 클라이언트(공개 publishable 키만 사용)
- `src/components/host-screen.tsx` — 화면·점수·타이머·QR·팀 인원·팀 이름 변경·시작/다시 하기 로직 그대로.
  바뀐 곳은 **참가 링크에 `#/play` 해시 경로**를 붙인 것과, 3D 캔버스 위에 겹치지 않도록 오버레이 CSS를 조정한 것뿐입니다.
- **강사 화면 `경기 준비` 카드 보조 버튼 2개(추가)**:
  - **`다시 하기 / 초기화`** — 참가자는 유지하고 점수·상태만 초기화(`tug_action` `reset` → `waiting`). `countdown`/`playing`/`finished`에서 바로 누를 수 있고, 대기 중에는 비활성. DB RPC `tug_action`은 `reset`을 상태 제한 없이 허용하는 것을 `schema.sql`에서 확인(마이그레이션 불필요)
  - **`새 방 (다시 세팅)`** — `sessionStorage('tug-host')`를 비우고 새 `tug_create`로 완전히 새로운 방·QR·참가자 0명으로 리셋. 경기 중이거나 참가자가 1명 이상이면 버튼이 인라인 확인(`정말 새 방으로 바꿀까요? [취소] [새 방]`)으로 바뀜(`confirm()` 미사용)
  - 방이 바뀐 뒤 도착한 이전 방 RPC 응답이 새 방 상태를 덮지 않도록 `use-game.ts`에 방 id 가드만 추가

## 3D 중계 화면 (`src/components/tug-scene.ts` + `game-art.tsx`)
- **Three.js**(WebGLRenderer, 그림자·ACES 톤매핑)로 절차적으로 만든 밝은 야외 잔디 경기장
  - 잔디 줄무늬·흰 라인·중앙 라인·중앙 서클·양 팀 진영 색, 미니멀 스탠드·광고판 펜스·조명 타워·팀 코너 깃발, 절제된 구름·나무, 따뜻한 햇빛과 부드러운 그림자
  - 굵은 밧줄(꼬임 텍스처)과 중앙 빨간 리본·흰 띠, 중앙 라인 위 링 마커
- **3D 사람 캐릭터 6명(블루팀 3 : 오렌지팀 3)**: 매끈한 캡슐/스피어 관절 리깅, 성인 비율(머리 축소)·차분한 기업교육 스포츠 톤 유니폼
  - 머리(얼굴·눈·눈썹·코·볼·입·깜빡임), 헤어 스타일(포니테일·짧은머리·번·모자·곱슬·헤드밴드), 등번호·팀 유니폼·반바지·양말·운동화
  - **팔 2본 IK**: 대기·준비·경기 중에는 양손이 실제 밧줄의 옆면(local x)·높이(ROPE_Y)에 정확히 닿도록 어깨·팔꿈치 회전을 매 프레임 계산(가까운 손은 바깥에서, 먼 손은 몸 앞쪽에서 한 손씩 쥠)
- **실시간 상태 연동**
  - 대기: 가벼운 호흡·좌우를 살피는 준비 자세
  - 카운트다운: 웅크린 준비 자세
  - 경기 중: 힘 차이(`position`: 1인당 평균 당김 차이 / 20)에 따라 밧줄·리본 이동, 이기는 팀은 뒤로 젖혀 당기고 밀리는 팀은 발로 버티며 끌려감. 당김 감지(pulls 증가) 시 몸 흔들림·발밑 에너지 링·먼지 파티클
  - 종료: 승리 팀 만세·점프, 진 팀 고개 숙인 아쉬운 자세, 종이꽃가루(컨페티), 무승부는 양 팀 중립 환호, 승리 배너는 한글 통일(`우승!!` + 팀 이름)
- **폴백**: WebGL을 쓸 수 없거나 컨텍스트를 잃으면 원본 2D SVG(`game-art-svg.tsx`)로 자동 전환
- **레이아웃**: 16:9 프로젝터(1440~1920px)와 좁은 창(≤800px) 모두에서 캔버스와 점수/타이머/팀 인원/오버레이가 겹치지 않도록 반응형 CSS(`src/styles.css` 하단 블록). 카메라 거리·시야는 화면 비율에 맞춰 자동 조정되어 인물이 크게 보임

## Supabase (기존 `joyedu-board` 프로젝트 · 추가 비용 0원)
- 프로젝트: `peurtezdswuigbydogum` (기존 히든워드·빙고·조이보드와 같은 무료 프로젝트, 별도 org/과금 없음)
- 줄다리기 전용으로 `tug_` 접두어 객체만 추가했습니다. 기존 `hw_*`, `bingo_*`, `boards` 등은 건드리지 않았습니다.
  - 테이블: `tug_games`, `tug_hosts`, `tug_players` (RLS 적용, `tug_games`만 anon SELECT 정책 + `supabase_realtime` 게시)
  - RPC: `tug_create(uuid)`, `tug_action(game, action, token, team, a, b)`, `tug_play_action(game, action, token, team)`
  - `schema.sql`(= `drizzle/migrations/0000`, `0001` 원문) 참고
- 프론트에는 **공개 publishable 키**만 들어갑니다(빌드 시 `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`). service_role/비밀키 없음.

## 다시 빌드하기
원본 소스는 워크스페이스 `work/tug-of-war/`(TanStack Start 원본을 정적 Vite SPA로 정리: `index.html`, `src/main.tsx`, `vite.config.ts` base `/Joyedulegal/tug-of-war/`).
```
VITE_SUPABASE_URL=https://peurtezdswuigbydogum.supabase.co \
VITE_SUPABASE_PUBLISHABLE_KEY=<publishable key> \
npx vite build
# dist/* → 이 폴더(tug-of-war/)에 복사 후 커밋·푸시
```
