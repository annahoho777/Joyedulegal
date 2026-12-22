# 히든워드 (Hidden Word) — 데블스플랜3 히든워드 게임

강의 현장에서 조별로 즐기는 실시간 단어 추리 게임입니다. 참가자는 로그인 없이 링크/QR로 접속해 조만 고르면 됩니다.

- 참가자: `https://annahoho777.github.io/Joyedulegal/hidden-word/`
- 강사: `https://annahoho777.github.io/Joyedulegal/hidden-word/?admin=1` (PIN `1234`)

## 게임 방식
1. **출제조**가 정답(히든워드)을 정합니다. 정답은 강사가 공개하기 전까지 다른 조에 보이지 않습니다.
2. 출제조가 **힌트 단어**를 하나씩 냅니다. 힌트마다 정답과의 유사도(%)가 자동 계산되어 모든 조 화면에 즉시 표시됩니다.
3. **추리조**가 예상 정답을 제출합니다. 다른 조의 답안은 결과 공개 전까지 보이지 않습니다.
4. 강사가 결과를 공개하고 채점합니다.
   - 정답 조가 있으면 → 정답 조마다 +1점 (2라운드는 ×2)
   - 정답 조가 없으면 → 출제조에 차수 점수 (1차 +1, 2차 +2, 3차 +3, 2라운드는 ×2)
5. 힌트가 **95% 이상**이면 "힌트 자동 종료"로 결과 공개 단계로 넘어갑니다.

## 유사도 계산 방식 (2026-12-22 v5 채점 엔진으로 업그레이드)
- 기본: Supabase Edge Function **`hidden-word-sim`** (`supabase/functions/hidden-word-sim/index.ts`)이 정답·힌트 두 단어를 Google Gemini(`gemini-3.5-flash-lite`, 한도 시 `gemini-3.1-flash-lite`)에게 보내 의미 유사도를 0~99.9%로 평가받습니다.
  - **v5 채점 기준**(`hidden-word-free`의 `hidden-word-solo`와 동일): ① 표준국어대사전 기준으로 동음이의어·다의어를 한자·영어 뜻까지 `senses`로 먼저 펼친다 → ② 각 뜻별로 따로 채점한다 → ③ 가장 높은 점수를 채택한다. 직접 연관어(대표 활동·부분·재료·속성·짝이 되는 말)는 동의어가 아니어도 **95점 이상**, `temperature: 0`, 보정 예시 전체 적용.
  - 한글·한자어(이중어)·영어·외래어·동의어·반의어·상하위어·다의어를 문맥으로 판단합니다. 예: `나무↔가지` 98%, `배↔과즙` 95%, `배↔뱃살` 96%, `대기↔줄서기` 96%, `대기↔공기` 97%, `태양↔sun` 98%, `가옥↔집` 98%, `나무↔컴퓨터` 5%.
  - 고유명사(사람 이름·지명·상호 등)는 힌트로 쓸 수 없고, AI가 `valid:false`와 `invalidReason`으로 돌려줍니다. 한글 명사 제한(`nounOnly`)은 클라이언트가 명시적으로 `nounOnly:true`를 보낼 때만 적용됩니다(기본값은 꺼짐 → 영어·한자어 동의어 허용).
  - 대소문자·띄어쓰기만 다른 같은 단어는 서버에서 바로 `100%`.
  - Edge Function 환경 변수 `GEMINI_API_KEY` 필요(앱 코드에는 키 없음). 로그인 없이 호출(`verify_jwt=false`), IP당 분당 120회 제한, 결과는 12시간 메모리 캐시(키 `v5|정답|힌트|n/x`)·브라우저 7일 캐시(`hw_ai_sim_v5`).
  - 응답 형식: `{ "pct": 98, "score": 98, "valid": true, "reason": "식물의 일부로 아주 가까운 말이에요", "method": "ai", "model": "..." }` (정규화 일치 시 `method: "exact", pct: 100`). `reason`은 정답을 드러내지 않는 25자 이내 한 문장.
  - 클라이언트 타임아웃 45초(서버 모델당 18초). 429·5xx면 1.5초 뒤 1회 재시도.
- 폴백: AI 호출이 타임아웃·오류·무료 한도(분당 15회)로 실패하면, 기존 오프라인 fastText 엔진(`sim.js`, 한국어 40,000단어 × 64차원)으로 자동 대체합니다. (`valid:false` 반려는 폴백하지 않고 안내 문구로 표시)
- 강사 화면에서 힌트의 %를 눌러 직접 수정할 수도 있습니다.

## 연습 문제 (2026-12-20 추가)
본게임 점수·진행 방식(정답 조 +1, 없으면 출제조 +차수, 배점 ×1/×2/×3, 95% 자동 종료)은 그대로이고, 그 위에 연습 기능만 더했습니다.
- **연습 게임** (강사 화면 상단 `연습 문제` → `연습 게임 시작`): 본게임과 똑같이 정답 → 힌트(유사도 AI 계산) → 정답 입력 → 결과 공개를 한 판 연습합니다. 기록은 `hw_practice_*` 테이블에 분리 저장되고 점수(`hw_scores`)에는 전혀 반영되지 않으며, `연습 끝 · 본게임으로`를 누르면 본게임 상태·점수는 그대로 돌아갑니다. `연습 다시 하기`로 연습 기록만 비울 수 있습니다. 결과 공개 시 정확히 같은 단어를 낸 조는 자동 정답 표시됩니다.
- **유사도 탐색 연습**: 아무 단어 두 개를 넣어 AI 유사도(`hidden-word-sim`)를 미리 시험해 보는 칸입니다. 참여자 화면에는 `유사도 탐색 열기`를 누른 동안만 열리고(기본 잠김), 본게임에서 힌트가 나오거나 `본게임으로` 돌아가면 자동으로 잠깁니다. 강사 화면에서는 PIN 안에서 언제든 같은 칸을 쓸 수 있습니다.
- 데이터: `hw_state.mode` (`game`|`practice`), `hw_state.explore_open`, `hw_practice_state/hints/guesses` 테이블과 RPC `hw_practice_reset`, `hw_practice_reveal`, `hw_practice_set_correct` 추가. `hw_public`·`hw_admin_state`·`hw_config`·`hw_set_word`·`hw_add_hint`·`hw_guess`·`hw_set_hint_sim`·`hw_del_hint`는 현재 모드에 따라 동작합니다. 스키마 변경 SQL은 `../supabase/hw_practice_migration.sql`.

## 강사 대리 입력 (2026-12-22 추가)
출제조가 화면에서 히든워드나 힌트를 넣지 못할 때, 강사 화면(`?admin=1`)의 **`정답 · 히든워드`** 카드 안 **`출제조 대신 입력`** 메뉴에서 강사가 대신 저장합니다.
- **정답 저장 / 덮어쓰기**: 입력란에 정답 단어를 넣고 `정답 저장`. 이미 정답이 있어도 다시 저장해 덮어쓸 수 있고(힌트·답안이 있으면 확인 창 한 번), 힌트가 없는 정답은 `정답 비우기`로 빈 상태로 되돌릴 수 있습니다. 결과 공개 단계에서는 바꾸거나 비울 수 없습니다.
- **힌트 대신 추가**: 정답을 저장한 뒤 힌트 단어를 넣으면 기존 `hidden-word-sim`(v5 AI 유사도)로 미리보기·계산되고(실패 시 오프라인 `HWSim` 폴백), `힌트 대신 추가`로 현재 출제조 자리에 힌트를 등록합니다. 정답과 같은 단어·이미 등록된 힌트는 막히고, 95% 이상이면 기존과 동일하게 힌트 단계가 자동 종료됩니다. 본게임에서는 첫 힌트 등록 시 유사도 탐색 연습도 자동으로 잠깁니다.
- 서버 RPC(모두 PIN 검증): `hw_admin_set_word(p_pin, p_word)`, `hw_admin_add_hint(p_pin, p_word, p_pct)`, `hw_admin_clear_word(p_pin)`. 본게임/연습 게임 모드에 따라 해당 테이블(`hw_state/hw_hints` 또는 `hw_practice_*`)에 적용됩니다. 스키마 SQL은 `../supabase/hw_admin_override_migration.sql`.

## 파일
| 파일 | 설명 |
|---|---|
| `index.html` | 참가자·강사 화면 전체 (단일 파일) |
| `sim.js` | (오프라인 폴백용) 한국어 단어 유사도 엔진 |
| `vocab.txt` / `vecs.bin` / `meta.json` | 단어 목록·임베딩·양자화 스케일 |
| `../supabase/functions/hidden-word-sim/index.ts` | AI 유사도 Edge Function 소스 (Gemini 호출·캐시·폴백 프롬프트) |

## 데이터
Supabase `joyedu-board`(`peurtezdswuigbydogum`)의 `hw_*` 테이블과 RPC, 그리고 Edge Function `hidden-word-sim`을 사용합니다.
테이블 직접 접근은 막혀 있고, 모든 읽기·쓰기는 함수로만 이뤄집니다. 강사 기능은 PIN(`1234`)으로 서버에서 확인합니다.
Edge Function 비밀 값 `GEMINI_API_KEY`는 Supabase 프로젝트 secrets에 저장되어 있습니다.
