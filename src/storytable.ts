/**
 * 🎬 故事画布 · 分镜表解析（storytable）
 *
 * 故事概要里可以直接粘一张分镜表，拆镜时按表里的镜号 / 画面描述 / 动作逐镜生成，
 * 不再走「4 幕随机」那套 —— 用户已经定好了镜头，就不该再替他决定。
 *
 * 主写法（三列）：
 *   |镜号|画面描述|动作|
 *   | ---- | ---- | ---- |
 *   |1|清晨卧室，窗帘漏进柔和晨光，床铺安静空着|镜头缓缓推进，停在床沿|
 *   |2|女孩躺在被窝里，眼闭着，神态安稳熟睡|轻轻翻身，睫毛微动|
 *
 * 列是按表头名认的，不是按位置硬切，所以这些写法都吃：
 *   |镜号|画面描述|动作|时长|、|镜号|时长|画面描述|口播提示（短句）|（老四列）、
 *   |镜号|画面|动作|、1 | 画面描述 | 动作（松写法，竖线分列，第一列是镜号）、两列 |镜号|画面描述|。
 *
 * 认法：表头含「时长/秒」→ 时长列；含「口播/台词/旁白」→ 备注列；含「动作/表演」→ 动作列；
 * 其余含「画面/描述/场景」→ 画面列。没有表头就按 镜号 | 画面描述 | 动作 排。
 * 时长写 5 / 5s / 5秒 都认（不写就用界面的每镜秒数）；镜号写 1 / S1 / 镜1 都认。
 * 少于 2 行不算表（单行更像普通文字描述，交给「4 幕随机」润色那条路）。
 */

export type ShotRow = {
  /** 镜号（表里第一列） */
  n: number;
  /** 时长（秒），没写就是 0（由调用方补默认值） */
  sec: number;
  /** 画面描述（中文原文，界面展示用；拆成要素进提示词） */
  pic: string;
  /** 动作（这一镜人物的身体动作/表演，进提示词的 movement / performance 段） */
  act: string;
  /** 口播提示 / 短句（可选，只做备注，不进提示词） */
  line: string;
};

const SEP_CELL = /^:?-{2,}:?$/;
const HEAD_N = /^(镜号|镜头号|镜次|序号|镜头|shot|no|#)/;
/** 某一格看起来像时长：5 / 5s / 5秒 / 5.5s */
const SEC_CELL = /^\d+(\.\d+)?\s*(s|秒)?$/i;

type Cols = { n: number; pic: number; act: number; sec: number; line: number };

/** 表头 → 列索引；第一格不是镜号类就不当表头 */
function headerCols(cells: string[]): Cols | null {
  if (!HEAD_N.test((cells[0] || '').trim().toLowerCase())) return null;
  const cols: Cols = { n: 0, pic: -1, act: -1, sec: -1, line: -1 };
  cells.forEach((c, i) => {
    if (i === 0) return;
    const k = (c || '').trim().toLowerCase();
    if (!k) return;
    // 判定顺序要紧：「动作描述」里也有「描述」，所以动作先判
    if (/时长|秒数|秒|duration|sec/.test(k)) cols.sec = i;
    else if (/口播|台词|旁白|配音|line|voice|subtitle|narration/.test(k)) cols.line = i;
    else if (/动作|表演|运镜|调度|action|motion|gesture|blocking/.test(k)) cols.act = i;
    else if (/画面|描述|内容|场景|scene|visual|shot|frame/.test(k)) cols.pic = i;
  });
  if (cols.pic < 0) cols.pic = cols.sec === 1 ? 2 : 1;
  return cols;
}

/** 没有表头时的默认排法：镜号 | 画面描述 | 动作 */
const DEFAULT_COLS: Cols = { n: 0, pic: 1, act: 2, sec: -1, line: -1 };

export function parseShotTable(text: string): ShotRow[] | null {
  if (!text) return null;
  const rows: ShotRow[] = [];
  let cols: Cols = DEFAULT_COLS;
  for (const raw of text.split(/\r?\n/)) {
    const t = raw.trim();
    if (!t || !t.includes('|')) continue;
    const cells = t.replace(/^\|/, '').replace(/\|$/, '').split('|').map((s) => s.trim());
    if (cells.length < 2) continue;
    // 分隔行（|---|:--:|）整行只有横线和冒号
    if (cells.every((c) => c === '' || SEP_CELL.test(c))) continue;

    const head = headerCols(cells);
    if (head) { cols = head; continue; }
    // 松写法里可能没有表头，直接就是数据行；第一列取不到数字就跳过
    const nMatch = (cells[cols.n] || cells[0] || '').match(/\d+/);
    if (!nMatch) continue;

    const at = (i: number) => (i >= 0 ? (cells[i] || '').trim() : '');
    const secRaw = at(cols.sec);
    const sec = SEC_CELL.test(secRaw) ? Number(secRaw.replace(/[^\d.]/g, '')) : 0;
    let pic = at(cols.pic);
    const act = at(cols.act);
    const line = at(cols.line);
    // 三列以外的零散列：没有动作列时并进画面（中文原文只用于展示与抽要素，不会整段进提示词）
    if (cols.act < 0) {
      const extra = cells.filter((_, i) => i !== cols.n && i !== cols.pic && i !== cols.sec && i !== cols.line);
      pic = [pic, ...extra].filter(Boolean).join('，');
    }
    if (!pic && !act && !line) continue;
    rows.push({ n: Number(nMatch[0]), sec, pic, act, line });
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
