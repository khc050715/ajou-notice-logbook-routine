// 아주대 공지 3개 게시판을 긁어 Firestore 커서(lastSeen)보다 새 글만 JSON으로 뱉는다.
// 사용:
//   node collect.mjs                → stdout에 순수 JSON 1덩이 (로그는 stderr)
//   node collect.mjs --advance <N>  → 커서를 N으로 갱신 (후퇴 금지)
// 인증: 같은 폴더 sa.json (store.mjs와 동일).

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { initializeApp, cert } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { load } from "cheerio";

const BOARDS = [
  { key: "notice",      name: "일반공지", base: "https://www.ajou.ac.kr/kr/ajou/notice.do" },
  { key: "scholarship", name: "장학공지", base: "https://www.ajou.ac.kr/kr/ajou/notice_scholarship.do" },
  { key: "ebiz",        name: "학과공지", base: "https://www.ajou.ac.kr/ebiz/board/notice.do" },
];
const ARTICLE_LIMIT = 50;
const CURSOR_DOC = "automation/ajou_state"; // 필드: { lastSeen: number }

const here = dirname(fileURLToPath(import.meta.url));
const sa = JSON.parse(readFileSync(join(here, "sa.json"), "utf8"));
initializeApp({ credential: cert(sa) });
const dbf = getFirestore();
const cursorRef = dbf.doc(CURSOR_DOC);

// --advance <N>
if (process.argv[2] === "--advance") {
  const n = Number(process.argv[3]);
  if (!Number.isInteger(n)) {
    console.error(`--advance needs an integer, got: ${process.argv[3]}`);
    process.exit(1);
  }
  const snap = await cursorRef.get();
  const cur = snap.exists ? snap.data().lastSeen : 0;
  if (n < cur) {
    console.error(`refusing to move cursor backwards: ${cur} -> ${n}`);
    process.exit(1);
  }
  await cursorRef.set({ lastSeen: n });
  console.log(`advanced to ${n}`);
  process.exit(0);
}

// 수집
const snap = await cursorRef.get();
const lastSeen = snap.exists ? snap.data().lastSeen : 0;

const boardCounts = {};
const candidates = [];

for (const b of BOARDS) {
  const url = `${b.base}?mode=list&articleLimit=${ARTICLE_LIMIT}&article.offset=0`;
  let html;
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    html = await res.text();
  } catch (e) {
    console.error(`WARN ${b.key} fetch failed: ${e.message}`);
    boardCounts[b.key] = -1;
    continue;
  }
  const $ = load(html);
  const rows = $("table.board-table tbody tr");
  boardCounts[b.key] = rows.length;
  rows.each((_, tr) => {
    const tds = $(tr).find("td");
    const a = $(tr).find("td.b-td-left .b-title-box > a").first();
    const m = (a.attr("href") || "").match(/articleNo=(\d+)/);
    if (!m) return;
    const no = Number(m[1]);
    if (no <= lastSeen) return;
    candidates.push({
      no,
      board: b.name,
      category: tds.eq(1).text().trim(),
      title: (a.attr("title") || "").replace(/ 자세히 보기$/, "").trim(),
      dept: tds.eq(tds.length - 2).text().trim(),
      date: tds.eq(tds.length - 1).text().trim(),
      url: `${b.base}?mode=view&articleNo=${no}`,
    });
  });
}

if (Object.values(boardCounts).every((c) => c === -1)) {
  console.error("all boards failed");
  process.exit(1);
}

candidates.sort((a, b) => b.no - a.no);
const maxNo = candidates.length ? candidates[0].no : lastSeen;

console.log(JSON.stringify({ lastSeen, maxNo, boardCounts, candidates }, null, 2));
process.exit(0); // firebase-admin이 이벤트 루프 잡고 있어 명시 종료
