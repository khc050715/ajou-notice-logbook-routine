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
   │       posts/ajou-notice-<date>(메타) + .../body/main(본문) 2문서 set → id 출력 = 성공
   │       id가 날짜 고정(Asia/Seoul)이라 같은 날 재실행은 덮어쓰기(멱등)
   │
   └─ 4. node collect.mjs --advance <maxNo>   ← 반드시 3 성공 후에만 (중복 방지)
              │
              ▼  (logbook-v3 앱이 60초마다 updatedAt > 커서 pull, 본문은 body/main)
        앱 화면에 오늘의 다이제스트 자동 노출 — 앱 코드 수정 0
```

핵심 원칙: **판단은 LLM, 반복 기계작업은 스크립트.**
수집·중복제거·쓰기는 결정론적 코드(collect/store), "나에게 필요한가"만 세션이 판단한다.

중복제거: 아주대 `articleNo`는 순증가 → Firestore `automation/ajou_state`의
`lastSeen` 하나와 숫자 비교하면 끝. 커서는 store 성공 후에만 전진하고, 후퇴는 코드가 거부한다.

## 2. 파일

```
collect.mjs        수집 + 커서 필터 + --advance 커서 갱신
store.mjs          stdin {title,content} → posts/{id} + body/main 2문서 → id 출력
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

## 4. Post 스키마 함정 (store.mjs가 처리하지만 알고 있을 것)

1. `updatedAt`/`createdAt`은 **숫자(ms epoch)**. Timestamp/Date 객체 넣으면 앱 pull 쿼리가 깨진다.
2. `visibility: "public"` 필수. 누락 시 앱이 private 처리해 안 보인다.
3. **본문은 부모가 아니라 `posts/{id}/body/main` 서브문서에 넣는다.** 앱 pull은
   본문을 body/main 에서만 읽는다. 부모에 넣으면 빈 본문으로 뜬다.
   body/main 도 자체 `visibility:"public"` 를 들고 있어야 공개 읽기 규칙을 통과한다.
4. `authorId` 필수 = **봇 전용 계정 uid**(env `BOT_AUTHOR_UID`). 그 uid의
   `members/{botUid}` 문서가 `approved: true` 여야 앱 규칙(`isMember()`)을 통과한다.
   `role`은 넣지 않는다 — `role: 'admin'`은 전체 글 모더레이션 권한이라 봇에 불필요.
   빈 값 금지 — 앱 push가 남의 uid로 입양해버린다.
5. 문서 id는 `ajou-notice-YYYY-MM-DD` **날짜 고정**(Asia/Seoul, store.mjs가 직접 계산).
   collect에 날짜 필드가 없어 stdin으로 받지 않는다. 같은 날 재실행 = 덮어쓰기.

## 5. Routine 등록 정보

- 시크릿:
  - `FIREBASE_SA` = sa.json 내용 통째 (JSON 문자열)
  - `BOT_AUTHOR_UID` = **봇 전용 계정**의 Firebase uid (`members/{botUid}`가 `approved:true` 선행)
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

## 8. logbook-v3 호환성 (다른 사용자·기여자용)

이 봇은 logbook-v3 Firestore 스키마에 **직접** 쓴다. 의존하는 형태:

- `posts/{id}` = 메타(본문 없음), `posts/{id}/body/main` = 본문
- `visibility: "public"`, `updatedAt`/`createdAt` = 숫자(ms)
- `authorId` = 봇 전용 계정 uid (`members/{botUid}`.`approved == true`, role 없음)

원칙 2가지:

1. **로그북 스키마가 기준.** 스키마가 바뀌면 봇을 맞춘다(봇이 종속). 앱 코드는
   건드리지 않는다.
2. **봇 글은 항상 퍼블릭.** 읽기는 전원(비로그인 포함), 수정/삭제는 소유자인
   봇 계정과 `role:'admin'` 회원만(로그북 규칙 `isMember() && authorId==uid`).

기준 로그북 커밋: `9dc6af6` — db v5(`authorId` 추가), 본문 `body/main` 서브컬렉션.
스키마 원본: logbook-v3 `src/core/storage/db.ts`, `src/sync/engine.ts`, `firestore.rules`.
