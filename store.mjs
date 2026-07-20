// 아주대 공지 다이제스트를 logbook-v3 Firestore `posts`에 1건 쓴다.
// 입력: stdin JSON  { "title": "...", "content": "markdown..." }
// 출력: 쓴 문서 id 한 줄.
// 인증: 같은 폴더의 sa.json (Firebase 서비스 계정 키). 규칙 우회.
//
// Post 스키마는 src/core/storage/db.ts 와 정확히 일치해야 pull 루프가 렌더한다.
// 특히 updatedAt/createdAt 은 숫자(ms) — pull 이 where("updatedAt",">",number).

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { initializeApp, cert } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

const here = dirname(fileURLToPath(import.meta.url));
const sa = JSON.parse(readFileSync(join(here, "sa.json"), "utf8"));

const { title, content } = JSON.parse(readFileSync(0, "utf8")); // stdin
if (!title || !content) {
  console.error("stdin JSON needs {title, content}");
  process.exit(1);
}

initializeApp({ credential: cert(sa) });
const dbf = getFirestore();

const now = Date.now();
const post = {
  id: randomUUID(),
  title,
  content,
  metadata: {},
  isPinned: 0,
  pinnedAt: null,
  categoryId: null,
  visibility: "public", // 없으면 앱이 private 로 떨궈 안 보임
  createdAt: now,
  updatedAt: now, // pull 커서 트리거
  deviceId: "automation:ajou-bot",
  deleted: 0,
};

await dbf.collection("posts").doc(post.id).set(post);
console.log(post.id);
