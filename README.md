# 아주대 공지 → logbook-v3 자동 다이제스트

매일 07:00 KST, Claude Code **Routine**(클라우드)이 아주대 공지 3개 게시판을 수집·선별해
logbook-v3 앱에 다이제스트 1건을 기록한다. 로컬 `/ajou-check` 수동 루틴은 은퇴했다.

---

## 1. 아키텍처

```
Routine (매일 07:00 KST, 클라우드)
   │  트리거 + 판단(등급·다이제스트 작성) ← LLM 일은 여기뿐
   │
   ├─ 1. node collect.mjs
   │       3개 게시판 fetch → cheerio 파싱 → Firestore 커서(lastSeen)로 신규만 필터
   │       → stdout에 후보 JSON. 0건이면 즉시 종료
   │
   ├─ 2. (세션이) 🔴🟡⚪⚫ 등급 판단 + 다이제스트 마크다운 작성
   │
   ├─ 3. node store.mjs < digest.json
   │       Firestore posts에 문서 1건 set → id 출력 = 성공
   │
   └─ 4. node collect.mjs --advance <maxNo>   ← 반드시 3 성공 후에만 (중복 방지)
              │
              ▼  (logbook-v3 앱이 10초마다 updatedAt > 커서 pull)
        앱 화면에 오늘의 다이제스트 자동 노출 — 앱 코드 수정 0
```

핵심 원칙: **판단은 LLM, 반복 기계작업은 스크립트.**
수집·중복제거·쓰기는 결정론적 코드(collect/store), "나에게 필요한가"만 세션이 판단한다.

중복제거: 아주대 `articleNo`는 순증가 → Firestore `automation/ajou_state`의
`lastSeen` 하나와 숫자 비교하면 끝. 커서는 store 성공 후에만 전진하고, 후퇴는 코드가 거부한다.

## 2. 파일

```
collect.mjs        수집 + 커서 필터 + --advance 커서 갱신
store.mjs          stdin {title,content} JSON → posts 문서 1건 → id 출력
ROUTINE-PROMPT.md  Routine에 붙여넣는 프롬프트 원문 (등급 기준 포함)
sa.json            Firebase 서비스 계정 키 — 커밋 금지 (.gitignore 등록됨)
```

## 3. 수정 가이드

| 바꾸고 싶은 것 | 어디 |
|---------------|------|
| 등급 기준·프로필 (제일 흔함) | `ROUTINE-PROMPT.md` 절차 2 |
| 게시판 추가/변경, 셀렉터 | `collect.mjs` 상단 `BOARDS` 상수 |
| Firestore 스키마 | `store.mjs` |
| 커서 리셋/이동 | `node collect.mjs --advance <N>` (전진만 가능. 후퇴는 Firestore 콘솔에서 `automation/ajou_state.lastSeen` 직접 수정) |

## 4. Post 스키마 함정 2개 (store.mjs가 처리하지만 알고 있을 것)

1. `updatedAt`/`createdAt`은 **숫자(ms epoch)**. Timestamp/Date 객체 넣으면 앱 pull 쿼리가 깨진다.
2. `visibility: "public"` 필수. 누락 시 앱이 private 처리해 안 보인다.

## 5. Routine 등록 정보

- 시크릿: `FIREBASE_SA` = sa.json 내용 통째 (JSON 문자열)
- 셋업: `npm install && printf '%s' "$FIREBASE_SA" > sa.json`
- network allowlist: `www.ajou.ac.kr`, `*.googleapis.com`
- 스케줄: 매일 07:00 Asia/Seoul (UTC 크론 `0 22 * * *`)
- 프롬프트: `ROUTINE-PROMPT.md` 그대로

## 6. 재사용 틀 — 다른 "수집→판단→기록" 프로젝트 만들 때

이 레포를 복붙한 뒤 3곳만 교체:

1. **Source**: `collect.mjs` 상단 상수·셀렉터 교체
2. **Judge**: `ROUTINE-PROMPT.md` 등급 기준 교체
3. **Sink**: `store.mjs` 스키마 교체

프레임워크화는 3호 프로젝트 전까지 금지 (소비자 1개짜리 추상화 금지).

## 7. 보안

- `sa.json` = Firebase 관리자 권한 키. **절대 커밋·업로드·공유 금지.**
- Routine에는 `FIREBASE_SA` 시크릿으로만 전달.
- 봇 글은 `visibility:"public"` — 로그인 없이 보인다.
