/**
 * 🎬 故事画布 · 分镜表解析（storytable）
 *
 * 故事概要里可以直接粘一张分镜表，拆镜时按表里的镜号/画面描述逐镜生成，
 * 不再走「4 幕随机」那套 —— 用户已经定好了镜头，就不该再替他决定。
 *
 * 现在的写法（Markdown 表格，表头可省、分隔行可省）：
 *   |镜号|画面描述|
 *   | ---- | ---- |
 *   |1|清晨卧室，窗帘漏进柔和晨光，床铺安静空着|
 *   |2|女孩躺在被窝里，眼闭着，神态安稳熟睡|
 *
 * 也兼容更早的四列写法（多出来的时长 / 口播当可选列，认得出就收）：
 *   |镜号|时长|画面描述|口播提示（短句）|
 *   |1|5s|清晨卧室，窗帘漏进柔和晨光|清晨，天光悄悄落进房间|
 *
 * 还吃 1 | 画面描述 这种松写法（竖线分列，第一列是镜号）。
 * 时长写 5 / 5s / 5秒 都认（不写就用界面的每镜秒数）；镜号写 1 / S1 / 镜1 都认。
 * 少于 2 行不算表（单行更像普通文字描述，交给「4 幕随机」润色那条路）。
 */

export type ShotRow = {
  /** 镜号（表里第一列） */
  n: number;
  /** 时长（秒），没写就是 0（由调用方补默认值） */
  sec: number;
  /** 画面描述（中文原文，界面展示用） */
  pic: string;
  /** 口播提示 / 短句（可选，只做备注，不进提示词） */
  line: string;
};

const SEP_CELL = /^:?-{2,}:?$/;
const HEADER = /镜号|序号|镜头|画面|描述|shot|no/i;
/** 第二列看起来像时长：5 / 5s / 5秒 / 5.5s */
const SEC_CELL = /^\d+(\.\d+)?\s*(s|秒)?$/i;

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

    const nRaw = cells[0] || '';
    const nMatch = nRaw.match(/\d+/);
    const rest = cells.slice(1);
    // 表头：第一列不是数字（镜号 / 序号 / 画面描述），并且第二列也不是纯时长
    if (!nMatch && (HEADER.test(nRaw) || !SEC_CELL.test(rest[0] || ''))) continue;

    let sec = 0;
    let pic = '';
    let line = '';
    if (SEC_CELL.test(rest[0] || '')) {
      // 老四列写法：|镜号|时长|画面描述|口播|
      sec = Number((rest[0] || '').replace(/[^\d.]/g, ''));
      pic = (rest[1] || '').trim();
      line = rest.slice(2).join(' ').trim();
    } else {
      // 新两列写法：|镜号|画面描述|；多写出来的列也没法分清是画面还是备注，一并算进画面
      // （中文原文只用于界面展示和抽要素，不会整段进提示词，合并不会把备注念出来）
      pic = rest.map((c) => c.trim()).filter(Boolean).join('，').trim();
      line = '';
    }
    if (!pic && !line) continue;
    rows.push({ n: nMatch ? Number(nMatch[0]) : rows.length + 1, sec, pic, line });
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
