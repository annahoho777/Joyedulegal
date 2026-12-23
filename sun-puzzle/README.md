# 뭉크의 《태양》 조별 협동 퍼즐

에드바르 뭉크의 《태양 The Sun》(1911, 퍼블릭 도메인)을 조별로 나눠 맞추는 강의용 협동 퍼즐 웹앱.

- 주소: https://annahoho777.github.io/Joyedulegal/sun-puzzle/
- 그림: `the-sun.jpg` (1280×742)
- 동기화: 기존 조이 보드 Supabase(`boards` / `cards`) 익명 키 + Realtime 구독 + 2.5초 폴링

## 화면과 URL

| 화면 | 주소 | 설명 |
| --- | --- | --- |
| 홈(강사) | `/sun-puzzle/` | 조 개수(4~10조) · 조당 조각 수(16조각 4×4 쉬움 / 36조각 6×6 보통) 선택 → 방 만들기, 최근 방·링크로 열기 |
| 강사 화면 | `?room=<id>&mode=host` | 참여 QR·링크, 조별 진행 현황, 빔 화면 열기, 테스트(강제 완성/초기화), 방 삭제 |
| 참여자 조 선택 | `?room=<id>` | QR로 들어오는 첫 화면. 1~N조 중 자기 조 선택 |
| 참여자 퍼즐 | `?room=<id>&team=<n>` | 그 조 구역의 4×4 = 16조각 또는 6×6 = 36조각 직소 퍼즐. 보드에 **은은한 밑그림**(팀 구역 원화를 옅게 깔고 직소 빈 칸 가이드선), 아래 **조각 트레이**(밑에서 가로 스크롤·모바일 2줄)에서 조각을 끌어와 맞는 자리에 가까이 가면 **자석처럼 스냅**되고 찰칵 들어가며, 놓치면 트레이로 복귀한다. 조각을 탭해 고른 뒤 놓을 자리를 탭해도 놓인다. 툴바의 **밑그림 진하게** 스위치와 강사 허용 시 **원본 힌트 보기**로 밑그림을 더 선명하게 |
| 빔 프로젝터 | `?room=<id>&mode=projector` | 다크 갤러리 프레임 전체 화면, 완성된 조 구역이 원화로 채워지고 전 조 완성 시 피날레 + 작품 배너. 상단에서 원본 힌트 허용/잠금 토글 가능 |

## 조 분할 (조당 16조각 = 4×4 또는 36조각 = 6×6)

| 조 수 | 구성 |
| --- | --- |
| 4 | 2열 × 2행 |
| 5 | 상단 3열 + 하단 2열 |
| 6 | 3열 × 2행 |
| 7 | 상단 4열 + 하단 3열 |
| 8 | 4열 × 2행 |
| 9 | 3열 × 3행 |
| 10 | 5열 × 2행 |

조 번호는 왼쪽→오른쪽, 위→아래 순(행 우선). 각 조는 자기 구역 전체를 4×4(16조각) 또는 6×6(36조각)으로 나눈 조각을 맞춘다.

## 데이터 구조

- `boards`: `title: "[퍼즐] 뭉크의 태양 (N조)"`, `description: {app:'sun-puzzle', teams:N, gridSize:4|6, piecesPerTeam:16|36, allowHint:false|true, createdAt}`, `layout:'wall'`, `theme:'dark'`
  - `gridSize`/`piecesPerTeam`이 없는 기존 방은 6×6 = 36조각으로 동작한다.
  - `allowHint`가 없는 기존 방은 `false`(잠금)로 동작한다. 강사 화면·빔 화면의 토글이 `boards.description`을 최신 내용에 합쳐 PATCH하며, 참여자 화면은 Realtime + 2.5초 폴링으로 허용 상태를 따라간다. 허용이 풀리면 열려 있던 원본 힌트 창도 즉시 닫힌다.
- `cards` (1조 1행): `board_id`, `author: "team-N"`, `title: {team, solved, total:16|36, completed, elapsedSec}`
  - 같은 `board_id` + `author`가 있으면 PATCH, 없으면 POST
- 로컬 진행 저장: `localStorage` 키 `sunpuzzle:v3:<roomId>:g<gridSize>:t<team>` — `{placed[slot]=pid|null, tray[pid...], startedAt, completed, elapsedSec}`. 업데이트 전 `sunpuzzle:v2:...`(자리바꿈 `order[]`)는 제자리에 맞은 조각만 남기고 나머지를 트레이로 옮겨 이어 간다. 밑그림 진하게 설정은 `sunpuzzle:ghost:v1`.
- 조각 하나는 SVG 하나(자기 원래 칸 기준 직소 곡선 실루엣 + 원화의 그 구역 부분 + 아래 두께면·베벨 테두리·광택 그라디언트). 조각 실루엣이 칸 경계에 정확히 맞물려 다 맞추면 빈틈없이 한 그림이 된다.
