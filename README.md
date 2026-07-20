# 아주대 공지 → logbook-v3 루틴 설명서

매일 아침 `/ajou-check` 한 번으로 아주대 공지를 확인하고, 나에게 필요한 것만 골라
터미널에 브리핑 + logbook-v3 웹앱에 아카이브하는 루틴.

---

## 1. 설계 원리 — "판단과 기계작업 분리"

이 루틴의 핵심 사상 하나:

> **반복적·기계적인 일(수집·중복제거·쓰기)은 결정론적 코드가, "나에게 필요한가"라는
> 판단만 LLM(클로드)이 한다.**

왜? 매번 공지 표 전체를 LLM에 던져 "이거 새 거야? 중요해?"를 다 시키면
- 토큰 낭비 (같은 공지를 매일 다시 판단)
- 불안정 (어제 🔴였던 게 오늘 🟡로 흔들림)
- 중복 제거가 부정확 (LLM이 "이거 전에 봤나?"를 기억 못 함)

그래서 **2계층**으로 나눴다:

| 계층 | 담당 | 도구 |
|------|------|------|
| 기계 (결정론) | 신규 판별(중복제거), Firestore 쓰기 | `articleNo` 숫자 비교 + `store.mjs` |
| 판단 (LLM) | "이 공지가 복학생인 나에게 필요한가" 등급 매기기 | 클로드가 커맨드 지침 따라 |

중복제거 트릭: 아주대 공지 번호(`articleNo`)가 **순증가**(369746 > 369635…)라,
"직전에 본 최대 번호보다 큰 것"만 신규다. 상태파일에 그 최대 번호 하나만 저장하면 끝.

---

## 2. 구성 요소 (MCP 아님)

전부 클로드 코드 **내장 기능 + 작은 스크립트**. MCP 서버 안 씀 (고정 작업 1개라 과함).

```
C:\Users\khc07\.claude\
├─ commands\ajou-check.md      ← 슬래시 커맨드 = 클로드에게 주는 "지침"(프롬프트)
├─ .ajou_state.json            ← 중복제거 상태 (직전 최대 articleNo 하나)
└─ ajou\
   ├─ store.mjs                ← Firestore 쓰기 스크립트 (Firebase Admin SDK)
   ├─ sa.json                  ← 서비스 계정 키 (비밀! 커밋 금지)
   ├─ package.json             ← firebase-admin 의존성
   └─ node_modules\            ← firebase-admin 설치본
```

| 요소 | 정체 | 역할 |
|------|------|------|
| `ajou-check.md` | 커스텀 슬래시 커맨드 | 클로드가 따를 절차·판단기준 문서 |
| WebFetch | 클로드 내장 툴 | 게시판 3개 HTML을 텍스트로 읽음 |
| Read/Write | 클로드 내장 툴 | 상태파일·임시 JSON 읽고 씀 |
| Bash | 클로드 내장 툴 | `node store.mjs` 실행 |
| `store.mjs` | Node 접착 스크립트 | 다이제스트 1건을 Firestore `posts`에 씀 |
| `sa.json` | Firebase 서비스 계정 키 | 앱 보안 규칙 우회하고 관리자 권한으로 쓰기 |

---

## 3. 동작 흐름 (한 번 실행하면)

```
/ajou-check
   │
   ├─ 1. 상태 로드    .ajou_state.json → last_seen (직전 최대 articleNo). 없으면 0
   ├─ 2. 수집        WebFetch로 3개 게시판 표 → (articleNo,분류,제목,부서,날짜)
   │                 · 일반공지  notice.do
   │                 · 장학공지  notice_scholarship.do
   │                 · 학과공지  ebiz/board/notice.do
   ├─ 3. 신규 필터    articleNo > last_seen 인 것만 남김   ← 중복제거 핵심
   ├─ 4. 등급 판단    🔴필수 / 🟡챙김 / ⚪관심 / ⚫제외    ← 클로드 판단
   ├─ 5. 터미널 출력  등급순 브리핑, 마감임박 ⏰ 최상단
   ├─ 6. 아카이브     신규 있으면:
   │                 · 다이제스트 마크다운 → 임시 JSON 파일로 Write
   │                 · node store.mjs < 임시파일  → posts/{uuid} 문서 set
   │                 · 반환 id를 "📮 logbook 저장됨 <id>"로 출력
   └─ 7. 상태 저장    이번 최대 articleNo를 .ajou_state.json에 기록
                        │
                        ▼  (logbook-v3 앱이 10초마다 pull)
              앱 화면에 오늘의 공지 글 자동 노출
```

앱 연동 원리: logbook-v3는 10초마다 Firestore `posts`에서 `updatedAt > 커서`인 문서를
당겨온다(pull). 봇이 새 `updatedAt`으로 문서를 넣으면 다음 tick에 앱이 받아 렌더.
**앱 코드는 하나도 안 건드린다.**

---

## 4. Firestore 문서 스키마 (store.mjs가 쓰는 것)

logbook-v3의 `Post` 타입(`src/core/storage/db.ts`)과 **정확히 일치해야** 앱이 렌더한다.
12개 필드:

| 필드 | 값 | 왜 |
|------|-----|-----|
| `id` | UUID | 문서 ID 겸용 |
| `title` | `아주대 공지 · 2026-07-21` | 하루 1개 다이제스트 제목 |
| `content` | 마크다운 본문 | 🔴🟡⚪ 그룹 + 링크 |
| `metadata` | `{}` | 플러그인용. 비워도 됨 |
| `isPinned` | `0` | 고정 안 함 |
| `pinnedAt` | `null` | |
| `categoryId` | `null` | 빠른기록 슬롯 |
| `visibility` | `"public"` | **누락하면 앱이 private로 떨궈 안 보임** ⚠ |
| `createdAt` | `Date.now()` (ms 숫자) | |
| `updatedAt` | `Date.now()` (ms 숫자) | **pull 커서 트리거. 반드시 숫자!** ⚠ |
| `deviceId` | `"automation:ajou-bot"` | 봇 표식 |
| `deleted` | `0` | 0=살아있음 |

⚠ 함정 2개 (여기 틀리면 앱에 안 뜸):
1. `updatedAt`/`createdAt`은 **숫자(ms epoch)**. Firestore Timestamp나 Date 객체 넣으면
   pull 쿼리 `where("updatedAt", ">", 숫자)`가 깨진다.
2. `visibility`는 반드시 `"public"`. 빠지면 앱이 `"private"`로 기본 처리해 목록에 안 나옴.

---

## 5. 나중에 수정하는 법 (자주 할 것들)

대부분 **`ajou-check.md` 하나만** 고치면 된다. Firestore 스키마 건드는 것만 `store.mjs`.

### A. 관련성 기준 바꾸기 (제일 흔함)
`ajou-check.md` 절차 4번 등급표를 편집. 예: 특정 교수·과목 키워드 추가, ⚪ 등급 삭제 등.
```
🔴 필수: 복학·휴학 / 수강신청 / ...   ← 여기 키워드 추가/삭제
```

### B. 프로필 바꾸기 (학년·학과·학기)
`ajou-check.md` 맨 위 `# 역할` 문장 수정.
```
**2026-2학기 복학 예정, 경영인텔리전스학과 24학번**   ← 여기
```
복학 끝나고 재학 중이면 "복학" 관련 🔴을 낮추는 식으로 등급표도 같이 손보면 좋음.

### C. 게시판 추가/변경
`ajou-check.md` 절차 2번 URL 목록에 줄 추가. 표 구조가 같은 `.do` 게시판이면 그냥 붙이면 됨.
```
- 새게시판  https://www.ajou.ac.kr/.../xxx.do?mode=list&articleLimit=30&article.offset=0
```
한 번에 더 많이 긁고 싶으면 `articleLimit=30`을 늘림.

### D. 포스트 형식/제목 바꾸기
`ajou-check.md` 절차 6번. 제목 형식, 본문 마크다운 구성 편집.
예: 제목에 요일 추가, 마감임박만 굵게 등.

### E. 하루 1개 → 공지별 1개로 쪼개기
지금은 하루 1개 다이제스트. 공지 1건 = 글 1개로 바꾸려면:
1. `store.mjs`를 `{title,content}` 하나가 아니라 **배열**을 받아 루프 돌며 여러 문서 set 하도록 수정.
2. `ajou-check.md` 6번을 "신규 각 건마다 store.mjs 호출"로 변경.
→ 매일 글이 여러 개 생겨 피드가 빽빽해짐. 그래서 기본은 다이제스트.

### F. 중복제거 커서 리셋 (처음부터 다시 보기)
`.ajou_state.json`을 지우거나 `{"last_seen": 0}`으로 만들면 다음 실행 때 최근 것 전부 신규로 잡힘.
반대로 특정 번호부터 보고 싶으면 그 숫자로 세팅.

### G. 서비스 계정 키 교체
Firebase 콘솔에서 새 키 발급 → `ajou\sa.json` 덮어쓰기. 코드 수정 불필요.

---

## 6. 문제 해결

| 증상 | 원인 | 해결 |
|------|------|------|
| 앱에 글이 안 뜸 | `visibility`가 public 아님 | store.mjs가 `"public"` 넣는지 확인 |
| 앱에 글이 안 뜸 | `updatedAt`이 숫자 아님 | `Date.now()` (ms 숫자)인지 확인 |
| 앱에 글이 안 뜸 | 앱 pull 커서가 이미 앞서감 | 새 문서는 새 `updatedAt`이라 정상. 10초 기다림 |
| 브리핑 컬럼이 엉킴 | 게시판 표 셀 순서가 6열 가정과 다름 | `ajou-check.md` 2번 컬럼 지정 조정 |
| `store.mjs` 인증 에러 | `sa.json` 없음/만료 | 콘솔에서 새 키 발급해 교체 |
| 매일 글이 안 씌워짐 | 신규 공지가 0건 | 정상 — "새 공지 없음"이면 아카이브 스킵 |
| 첫 실행이 너무 큼 | last_seen=0이라 30×3 전부 신규 | 정상. 한 번 훑고 나면 이후 새 것만 |

수동 스모크 테스트 (앱 연동만 빠르게 확인):
```bash
cd C:/Users/khc07/.claude/ajou
echo '{"title":"[테스트] 봇","content":"# 확인\n동작"}' | node store.mjs
# → UUID 한 줄 나오면 쓰기 성공. 앱에서 10초 내 확인 후 UI에서 삭제.
```

---

## 7. 보안 주의

- `sa.json` = Firebase **관리자 권한 키**. 유출되면 남이 네 DB를 마음대로 씀.
  - **절대 git 커밋·업로드·공유 금지.** `C:\Users\khc07\.claude`는 git 레포가 아니라 지금은 안전.
  - 이 폴더를 어딘가에 백업·동기화할 때 `sa.json`은 빼라.
- 앱 보안 규칙·로그인은 안 건드렸다. Admin SDK가 규칙을 우회하는 것뿐, 규칙 자체는 그대로.
- 봇 글은 `visibility:"public"`이라 로그인 없이 보인다. 비공개로 하려면 `"private"`로 바꾸되
  그럼 앱에서 관리자 로그인해야 보임.

---

## 8. 나중에 자동화하고 싶으면 (지금은 수동)

지금은 매일 아침 직접 `/ajou-check`를 누르는 방식. "매일 7시 자동"으로 키우려면:
- 클로드 코드엔 스케줄러가 없다 → 외부 트리거 필요.
- 방법: GitHub Actions cron(`0 22 * * *` = 07:00 KST)이 `run.py`(수집·판단·쓰기 통합 스크립트)를
  돌리는 그림. 이 경우 WebFetch 대신 `requests + BeautifulSoup`로 파싱을 결정론화하는 게 안전.
- 필요하면 그때 "자동 스케줄로 바꿔줘" 하면 `run.py` + workflow 파일로 재구성.

---

## 참고: 다음에 비슷한 거 만들 때 할 말

> "[소스]에서 읽어서 → [내 기준]으로 걸러서 → [목적지]에 [형식]으로 써주는 `/커맨드` 만들어줘.
>  판단은 네가, 반복 기계작업은 스크립트로 분리해. MCP는 과하면 쓰지 마."

핵심 원칙 한 줄: **"판단은 LLM, 반복 기계작업은 스크립트."**
