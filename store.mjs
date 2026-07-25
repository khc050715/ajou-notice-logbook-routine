// 아주대 공지 다이제스트를 logbook-v3 Firestore `posts`에 1건 쓴다.
// 입력: stdin JSON  { "title": "...", "content": "markdown..." }
// 출력: 쓴 문서 id 한 줄.
// 인증: 같은 폴더의 sa.json (Firebase 서비스 계정 키). 규칙 우회.
//
// Post 스키마는 logbook-v3 src/core/storage/db.ts 와 정확히 일치해야 pull 루프가 렌더한다.
// 함정:
//  - updatedAt/createdAt 은 숫자(ms) — pull 이 where("updatedAt",">",number).
//  - content 는 부모 문서가 아니라 posts/{id}/body/main 서브문서에 있다.
//    부모엔 content 넣지 않는다(앱 push 와 동일). pull 이 body/main 에서만 읽는다.
//  - authorId 는 봇 전용 계정 uid(env BOT_AUTHOR_UID). members/{uid} 문서가
//    approved:true 여야 앱 규칙(isMember) 통과. role 은 넣지 않는다(admin 전용).
//    빈 값 금지 — push()가 남의 uid로 입양해버림.
//  - body/main 도 자체 visibility 를 들고 있어야 공개 읽기 규칙 통과.
//  - 문서 id 는 날짜 고정 → 같은 날 재실행은 덮어쓰기(멱등). uuid 면 중복 글 생김.
//    날짜는 여기서 Asia/Seoul 로 계산한다(서버는 UTC — collect 에 날짜 필드 없음).

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { initializeApp, cert } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

const here = dirname(fileURLToPath(import.meta.url));
const sa = JSON.parse(readFileSync(join(here, "sa.json"), "utf8"));

const AUTHOR = process.env.BOT_AUTHOR_UID; // 봇 글 소유자 = 봇 전용 계정 uid
if (!AUTHOR) {
  console.error("env BOT_AUTHOR_UID needed (bot account uid, members/{uid} approved:true)");
  process.exit(1);
}

const { title, content } = JSON.parse(readFileSync(0, "utf8")); // stdin
if (!title || !content) {
  console.error("stdin JSON needs {title, content}");
  process.exit(1);
}

initializeApp({ credential: cert(sa) });
const dbf = getFirestore();

const now = Date.now();
// sv-SE 로케일 = YYYY-MM-DD. 하루 1건 보장, 재실행은 덮어쓰기
const date = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" });
const id = `ajou-notice-${date}`;
const post = {
  id,
  title,
  metadata: {},
  isPinned: 0,
  pinnedAt: null,
  categoryId: null,
  visibility: "public", // 없으면 앱이 private 로 떨궈 안 보임
  createdAt: now,
  updatedAt: now, // pull 커서 트리거
  deviceId: "automation:ajou-bot",
  authorId: AUTHOR, // 봇 계정 소유 → 앱에서 수정/삭제 가능
  deleted: 0, // ponytail: 같은 날 삭제한 글을 재실행이 되살림. 하루 1회 크론이라 미발생
};

const ref = dbf.collection("posts").doc(id);
await ref.set(post); // 부모엔 content 없음
await ref.collection("body").doc("main").set({
  content,
  visibility: "public", // 규칙: body 읽기는 자체 visibility 로 판정
  authorId: AUTHOR,
});
console.log(id);
