# 아주대 공지 루틴 — 하이브리드 자동화 구현 계획서 (확정판)

> **실행자(Claude Code)에게**: 이 문서는 합의 끝난 확정 명세다. 순서대로 구현하라.
> 작업 레포: `https://github.com/khc050715/ajou-notice-logbook-routine` (로컬에 클론해서 작업).
> 각 단계 끝의 ✅ 검증을 통과한 뒤 다음 단계로 넘어갈 것.

---

## 0. 확정된 결정 (재논의 금지)

| 결정 | 내용 |
|------|------|
| 트리거 | Claude Code **Routine** (클라우드, 매일 07:00 KST) |
| 판단(judge) | **Routine 세션 자신이** 등급 판단 + 다이제스트 작성. 외부 LLM API 없음 |
| 파일 구조 | **2파일**: `collect.mjs`(신규) + `store.mjs`(기존, 무수정) |
| 커서 저장소 | Firestore 문서 `automation/ajou_state` (repo 파일 커밋 방식 ❌) |
| 포스트 단위 | 하루 1개 다이제스트 |
| 로컬 `/ajou-check` | **은퇴(삭제)** — 이중 커서 방지 |
| 원칙 | 판단은 LLM, 반복 기계작업은 스크립트. 소비자 1개짜리 추상화 금지 |

---

## 1. 배경 (검증 완료된 사실 — 재확인 불필요)

### 1-1. logbook-v3 연동 원리
- 앱은 10초마다 Firestore `posts` 컬렉션에서 `where("updatedAt", ">", 커서)` pull.
- 봇이 규격 맞는 문서를 넣으면 앱 코드 수정 0으로 자동 렌더.
- `store.mjs`(레포에 이미 있음)가 이 쓰기를 담당. **수정하지 마라.**
- 인증: 같은 폴더 `sa.json`(Firebase 서비스 계정 키, Admin SDK, 보안규칙 우회).
  `.gitignore`에 이미 등록됨 — **절대 커밋 금지.**

### 1-2. Post 스키마 함정 2개 (store.mjs가 이미 처리하지만 알고 있을 것)
- `updatedAt`/`createdAt`은 숫자(ms epoch). Timestamp/Date 객체 ❌.
- `visibility: "public"` 필수. 누락 시 앱이 private 처리해 안 보임.

### 1-3. 게시판 3개 (표 구조 동일)
```
일반공지  https://www.ajou.ac.kr/kr/ajou/notice.do
장학공지  https://www.ajou.ac.kr/kr/ajou/notice_scholarship.do
학과공지  https://www.ajou.ac.kr/ebiz/board/notice.do   (경영인텔리전스학과)
```
- 목록: `?mode=list&articleLimit=50&article.offset=0` (50으로 — 실행 간격 유실 방지)
- 상세: `?mode=view&articleNo=<번호>`
- 표는 서버렌더 HTML, `번호|분류|제목|파일|부서|작성일` 6열 **추정** — §3-1에서 실측 확정.
- `articleNo`는 순증가 → `articleNo > lastSeen`이 곧 신규 판별(중복제거).
- 상단 고정행은 번호 셀이 "공지"(비숫자)지만 링크 href엔 articleNo 있음
  → **href에서 번호 추출**하면 고정행도 자연히 커서로 걸러짐. 번호 셀에 의존하지 마라.

### 1-4. 사용자 프로필 (등급 기준의 근거)
2026-2학기 복학 예정, 경영인텔리전스학과(ebiz) 24학번.

---

## 2. 목표 구조

```
ajou-notice-logbook-routine/
├─ collect.mjs    ← 신규. fetch + cheerio 파싱 + Firestore 커서 필터 + 커서 갱신
├─ store.mjs      ← 기존 그대로 (stdin {title,content} JSON → posts 문서 1건 → id 출력)
├─ package.json   ← dependencies에 cheerio 추가 (firebase-admin은 이미 있음)
├─ .gitignore     ← 기존 그대로 (sa.json, node_modules/)
├─ README.md      ← §6에서 갱신
└─ ROUTINE-PROMPT.md ← 신규. Routine에 붙여넣을 프롬프트 원문 (§4)
```

### Routine 실행 흐름 (세션이 하는 일)
```
1. node collect.mjs                     → 후보 JSON. candidates 0건이면 즉시 종료
2. (세션이) 등급 판단 + 다이제스트 마크다운 작성    ← LLM 일은 여기뿐
3. node store.mjs < digest.json         → 문서 id 출력 = 성공
4. node collect.mjs --advance <maxNo>   ← 반드시 3 성공 후에만
```

---

## 3. 구현 단계

### 3-1. 파싱 실측 (제일 먼저 — 나머지가 여기 얹힘)
1. 게시판 3개를 실제 fetch해 HTML 저장 (`curl` 또는 node fetch).
2. 표 구조 확인: 셀 순서, 제목 링크 셀렉터, href 형식, 고정행 생김새.
3. cheerio 셀렉터 확정. 3보드 공통 셀렉터 1벌이 목표 (같은 CMS라 거의 확실).
- ✅ 검증: 보드당 파싱 행 수 = 눈으로 센 행 수. articleNo 전부 숫자. 제목 한글 안 깨짐(인코딩 확인 — 페이지가 EUC-KR이면 iconv 처리 필요, UTF-8이면 그대로).

### 3-2. `collect.mjs` 작성
**상수 (파일 상단, config 파일 만들지 마라):**
```js
const BOARDS = [
  { key: "notice",      name: "일반공지", base: "https://www.ajou.ac.kr/kr/ajou/notice.do" },
  { key: "scholarship", name: "장학공지", base: "https://www.ajou.ac.kr/kr/ajou/notice_scholarship.do" },
  { key: "ebiz",        name: "학과공지", base: "https://www.ajou.ac.kr/ebiz/board/notice.do" },
];
const ARTICLE_LIMIT = 50;
const CURSOR_DOC = "automation/ajou_state";   // 필드: { lastSeen: number }
```

**동작 (인자 없이 실행):**
1. `sa.json`으로 Admin SDK 초기화 (store.mjs와 동일 패턴 복붙).
2. Firestore `automation/ajou_state`에서 `lastSeen` 읽기. 문서 없으면 0.
3. 3보드 fetch (내장 `fetch()` — axios 등 추가 의존성 금지) + cheerio 파싱.
4. `articleNo > lastSeen`만 남김.
5. stdout에 **순수 JSON 한 덩이**만 출력:
```json
{
  "lastSeen": 372492,
  "maxNo": 372510,
  "boardCounts": { "notice": 50, "scholarship": 50, "ebiz": 30 },
  "candidates": [
    { "no": 372510, "board": "일반공지", "category": "학사", "title": "…",
      "dept": "…", "date": "2026-07-23",
      "url": "https://www.ajou.ac.kr/kr/ajou/notice.do?mode=view&articleNo=372510" }
  ]
}
```
   - `boardCounts` = 필터 전 파싱된 총 행 수 (파싱 깨짐 감지용).
   - candidates 0건이어도 위 형식 그대로 (빈 배열).
   - 로그·디버그 출력은 전부 stderr로. stdout은 JSON만.

**동작 (`--advance <N>`):**
- `automation/ajou_state`에 `{ lastSeen: N }` set. 성공 시 `advanced to N` 한 줄 출력.
- N이 숫자 아니거나 현재 lastSeen보다 작으면 에러 exit 1 (실수로 커서 후퇴 방지).

**에러 처리 (이것만, 더 만들지 마라):**
- 보드 fetch 실패 → 해당 보드 boardCounts에 `-1`, 나머지 보드는 계속. stderr에 경고.
- 3보드 전부 실패 → exit 1.
- ✅ 검증: `node collect.mjs` 실행 → JSON 파싱됨, candidates에 최신 공지 보임,
  `node collect.mjs --advance <maxNo>` → Firestore 콘솔(또는 재실행 시 lastSeen 반영)로 확인,
  재실행 시 candidates가 줄어드는(신규만 남는) 것 확인.

### 3-3. 커서 초기 시드
- 최초 lastSeen = **372492** (2026-07-22 로컬 실행에서 이미 브리핑된 최대 번호).
- `node collect.mjs --advance 372492` 한 번 실행으로 시드.
  (이러면 첫 Routine 실행이 30×3 폭탄이 아니라 진짜 신규만 잡는다.)
- ✅ 검증: `node collect.mjs`의 lastSeen이 372492로 나옴.

### 3-4. 로컬 end-to-end 리허설 (Routine 등록 전)
1. `node collect.mjs` → 후보 확인.
2. 수동으로 다이제스트 JSON 작성 (§4 형식) → `node store.mjs < digest.json` → id 출력.
3. logbook-v3 앱에서 10초 내 노출 확인. 확인 후 앱 UI에서 삭제(소프트삭제).
4. `node collect.mjs --advance <maxNo>`.
- ✅ 검증: 위 4단계 전부 통과.

### 3-5. Routine 등록 (클라우드)
- **환경 시크릿**: `FIREBASE_SA` = sa.json 파일 내용 통째 (JSON 문자열).
- **셋업 스크립트**:
```bash
npm install
printf '%s' "$FIREBASE_SA" > sa.json
```
- **network allowlist**: `www.ajou.ac.kr`, `*.googleapis.com` (Firestore가 googleapis 사용).
- **스케줄**: 매일 07:00 Asia/Seoul (UTC 크론이면 `0 22 * * *`).
- **프롬프트**: `ROUTINE-PROMPT.md` 내용 그대로.
- ✅ 검증: "Run now" 1회 → 세션 로그에서 4단계 흐름 확인 → 앱에 다이제스트 노출 확인.

### 3-6. 로컬 루틴 은퇴 (마지막)
사용자 머신에서 삭제:
- `C:\Users\khc07\.claude\commands\ajou-check.md`
- 로컬 상태파일 (`.ajou_state.json` — 위치는 커맨드 파일 절차 1에 적힌 경로, 없으면 무시)
- `C:\Users\khc07\.claude\ajou\` 폴더는 유지해도 무방하나, 레포로 이관 완료했으면 정리 가능.
  단 **sa.json은 파쇄 주의해서 처리** (필요시 레포 로컬 클론 쪽으로 이동).
- ✅ 검증: `/ajou-check` 커맨드가 더 이상 목록에 없음.

---

## 4. `ROUTINE-PROMPT.md` — Routine 프롬프트 원문 (그대로 파일로 만들 것)

```markdown
# 아주대 공지 일일 다이제스트

너는 매일 아침 아주대 공지를 수집·선별해 logbook에 기록하는 루틴이다.
프로필: 2026-2학기 복학 예정, 경영인텔리전스학과 24학번.

## 절차 (정확히 이 순서)

1. `node collect.mjs` 실행. stdout JSON을 파싱한다.
   - `candidates`가 빈 배열이면: "새 공지 없음" 보고하고 **여기서 종료** (포스트·커서갱신 없음).
   - `boardCounts`에 -1 또는 0인 보드가 있으면: 파싱/접속 이상. 다이제스트 맨 아래에
     "⚠ <보드명> 수집 실패 — 셀렉터/접속 점검 필요" 한 줄을 반드시 포함.

2. 각 candidate에 등급 부여:
   - 🔴 필수: 복학·휴학 / 수강신청 / 등록·등록금 / 학사일정 / 성적 / 졸업·어학인증
   - 🟡 챙김: 국가·교내외 장학 / 경영대·경영인텔리전스 / 파란학기제 /
             AI·데이터·개발 비교과·부트캠프·공모전 / 근로장학
   - ⚪ 관심: 창업지원단 / 국제교류·교환 / IT 특강·자격
   - ⚫ 제외: 대학원 전용 / 타 단과대 전용 / 교직원 대상 / 단순 행정·시설
   - 애매하면 🟡 (버리는 것보다 안전).

3. 다이제스트 마크다운 작성:
   - 제목: `아주대 공지 · YYYY-MM-DD` — 날짜는 **반드시 Asia/Seoul 기준** (서버는 UTC다).
   - 본문: 🔴 → 🟡 → ⚪ 순 섹션. 각 줄 = `- 제목 — 왜 중요한지 1줄. [보기](url)`
   - 제목에 마감일 보이면 **굵게**. 마감 7일 이내로 보이면 줄 맨 앞 ⏰.
   - 맨 아래 구분선 후 `_제외(⚫): 제목(번호), … 요약 한 줄_`
   - 🔴🟡⚪가 전부 0건이고 ⚫만 있으면 포스트하지 말고 "관련 공지 없음" 보고 후
     `node collect.mjs --advance <maxNo>`만 실행하고 종료.

4. `{"title": "...", "content": "..."}` JSON을 파일로 저장 후:
   `node store.mjs < digest.json`
   - 문서 id가 출력되면 성공.
   - 에러면: **커서 갱신하지 말고** 에러 내용 보고 후 종료 (다음 실행이 자동 재시도).

5. 성공했을 때만: `node collect.mjs --advance <maxNo>` (maxNo는 1번 JSON의 값).

## 금지
- collect.mjs / store.mjs 코드 수정 금지. 스키마 임의 변경 금지.
- 후보를 다시 fetch하거나 상세 페이지를 열지 마라 — 제목·분류만으로 판단한다.
- 포스트는 하루 1건. 등급별로 쪼개지 마라.
```

---

## 5. 리스크 대비 (구현에 반영할 것 — 이미 위 명세에 포함됨)

| 리스크 | 반영 위치 |
|--------|-----------|
| 학교 HTML 변경 → 파싱 깨짐 | boardCounts 0/-1 → 다이제스트에 ⚠ 경고 줄 (§4 절차 1) |
| 중복 포스트 | 커서는 store 성공 후에만 advance (§4 절차 5) + advance 후퇴 방지 (§3-2) |
| 실행 간격 중 공지 폭증 | ARTICLE_LIMIT 50 (§3-2) |
| UTC 날짜 어긋남 | 제목 날짜 Asia/Seoul 강제 (§4 절차 3) |
| 판단 출력 오염 | 세션이 직접 작성하므로 JSON 계약 검증 불필요 — store.mjs가 title/content 없으면 exit 1로 이미 방어 |
| 이중 커서 | 로컬 커맨드 은퇴 (§3-6) |

---

## 6. README 갱신 (마지막 단계)

기존 README의 로컬 `/ajou-check` 서술을 다음으로 대체:
1. 아키텍처: Routine(트리거+판단) + collect.mjs(수집·커서) + store.mjs(기록) 그림
2. "판단은 LLM, 반복 기계작업은 스크립트" 원칙 유지
3. 수정 가이드: 등급 기준 → ROUTINE-PROMPT.md / 게시판·셀렉터 → collect.mjs 상단 상수 /
   스키마 → store.mjs / 커서 리셋 → `node collect.mjs --advance <N>`
4. **재사용 틀 섹션**: 다른 "수집→판단→기록" 프로젝트 만들 때 = 이 레포 복붙 후
   ① collect.mjs 상수·셀렉터 교체(Source) ② ROUTINE-PROMPT.md 기준 교체(Judge)
   ③ store.mjs 스키마 교체(Sink). 프레임워크화는 3호 프로젝트 전까지 금지.

---

## 7. 최종 체크리스트

- [ ] 3-1 파싱 실측 통과 (3보드, 인코딩 확인)
- [ ] collect.mjs: stdout 순수 JSON / stderr 로그 분리
- [ ] --advance 후퇴 방지
- [ ] 커서 시드 372492
- [ ] 로컬 e2e 리허설 (store → 앱 노출 → UI 삭제)
- [ ] Routine 등록: FIREBASE_SA 시크릿, allowlist, 07:00 KST
- [ ] Run now 성공 + 앱 노출
- [ ] 로컬 /ajou-check 삭제
- [ ] README 갱신
- [ ] sa.json 커밋 안 됨 최종 확인 (`git status`)
