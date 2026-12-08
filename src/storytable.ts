/**
 * 🎬 故事画布 · 分镜表解析（storytable）
 *
 * 故事概要里可以直接粘一张分镜表，拆镜时按表里的镜号/时长/画面描述逐镜生成，
 * 不再走「4 幕随机」那套 —— 用户已经定好了镜头，就不该再替他决定。
 *
 * 支持的写法（Markdown 表格，表头可省、分隔行可省）：
 *   |镜号|时长|画面描述|口播提示（短句）|
 *   | ---- | ---- | ---- | ---- |
 *   |1|5s|清晨卧室，窗帘漏进柔和晨光，床铺安静空着|清晨，天光悄悄落进房间|
 *
 * 也吃这种更松的写法（同样用竖线分列，第一列是镜号）：
 *   1 | 5s | 画面描述 | 口播
 * 时长写 5 / 5s / 5秒 都认；镜号写 1 / S1 / 镜1 都认。少于 2 行不算表。
 */

export type ShotRow = {
  /** 镜号（表里第一列） */
  n: number;
  /** 时长（秒），没写就是 0（由调用方补默认值） */
  sec: number;
  /** 画面描述（中文原文，界面展示用） */
  pic: string;
  /** 口播提示 / 短句（可选） */
  line: string;
};

const SEP_CELL = /^:?-{2,}:?$/;
const HEADER = /镜号|序号|镜头|shot|no\./i;

export function parseShotTable(text: string): ShotRow[] | null {
  if (!text) return null;
  const rows: ShotRow[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const t = raw.trim();
    if (!t || !t.includes('|')) continue;
    const cells = t.replace(/^\|/, '').replace(/\|$/, '').split('|').map((s) => s.trim());
    if (cells.length < 2) continue;
    // 分隔行（|---|:--:|）整行只有横线和冒号
    if (cells.every((c) => c === '' || SEP_CELL.test(c))) continue;
    if (HEADER.test(cells[0] || '')) continue;
    const nMatch = (cells[0] || '').match(/\d+/);
    const secMatch = (cells[1] || '').match(/\d+(\.\d+)?/);
    // 第三列起都是内容：第三列当画面描述，剩下拼成口播
    const pic = (cells[2] || '').trim();
    const line = cells.slice(3).join(' ').trim();
    if (!nMatch && !pic && !line) continue;
    if (!pic && !line) continue;
    rows.push({
      n: nMatch ? Number(nMatch[0]) : rows.length + 1,
      sec: secMatch ? Number(secMatch[0]) : 0,
      pic, line,
    });
  }
  if (rows.length < 2) return null;
  // 镜号可能乱序或重复：重复的往后顺延，再按镜号排好
  const seen = new Set<number>();
  for (let i = 0; i < rows.length; i++) {
    let n = rows[i].n;
    while (seen.has(n)) n++;
    seen.add(n);
    rows[i].n = n;
  }
  return rows.sort((a, b) => a.n - b.n);
}
