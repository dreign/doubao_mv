/**
 * 🧬 融合仙境：把「望月仙境」的三条线（人间古境 / 天宫仙阙 / 星河神坛）
 * 与「巨物仙境」的六条线（通天巨瀑 / 峡谷巨冰月 / 星空浮空天宫 / 白玉盘龙巨柱 / 山嵌仙宫 / 凤凰彩壁）
 * 拆成同一套「元素槽位」，同一个画面里跨世界观随机抽。
 *
 * 为什么能融：两套库本来就是同一个形状 —— 每条线都是「一条世界观锚句 + N 层元素」，
 * 层名高度重合（主结构 / 纵深 / 奇观 / 光影 / 大气 / 色板 / 细节）。
 * 只要把层名对齐成同一组槽位，就能「主结构取自 A 家、奇观取自 B 家」这种拼法。
 *
 * 一致性靠两条：① 主结构决定画面的空间骨架，其余槽位有 55% 留在本家、45% 跨家；
 *               ② 跨家时优先换成「同一物理世界能成立的层」（宫殿 → 平台地面、天神 → 天体），
 *               避免出现「云海天宫浮在无云的深空里」这种自相矛盾的拼法。
 */

import { motionRand } from './motion';
import { WANGYUE_SCENES, type WangyueScene } from './wangyue';
import { JUWU_SCENES, JUWU_DETAIL, JUWU_STYLE, JUWU_NEGATIVE, type JuwuScene } from './juwu';

/** 统一后的十个元素槽位 */
export type FusionSlot =
  | 'main' | 'ground' | 'depth' | 'wonder' | 'celestial'
  | 'air' | 'light' | 'detail' | 'flora' | 'palette';

export const FUSION_SLOT_NAMES: Record<FusionSlot, string> = {
  main: '主结构', ground: '平台地面', depth: '纵深引导', wonder: '奇幻奇观', celestial: '天体远景',
  air: '云与大气', light: '光影', detail: '材质细节', flora: '灵植浮物', palette: '色板',
};

export type FusionLine = {
  id: string;
  cn: string;
  src: 'wy' | 'jw';
  anchor: string;
  slots: Record<FusionSlot, string[]>;
};

function slotMap(layers: { key: string; opts: string[] }[]): Record<string, string[]> {
  const m: Record<string, string[]> = {};
  for (const l of layers) m[l.key] = l.opts;
  return m;
}

function fromWangyue(s: WangyueScene): FusionLine {
  const m = slotMap(s.layers);
  return {
    id: `wy_${s.id}`, cn: s.cn, src: 'wy', anchor: s.anchor,
    slots: {
      main: m.main || [], // 望月没有单独的「平台地面」：它的地面写在主结构里
      ground: [], depth: m.depth || [], wonder: m.wonder || [], celestial: [],
      air: m.air || [], light: m.light || [], detail: m.detail || [], flora: m.growth || [],
      palette: m.palette || [],
    },
  };
}

function fromJuwu(s: JuwuScene): FusionLine {
  const m = slotMap(s.layers);
  return {
    id: `jw_${s.id}`, cn: s.cn, src: 'jw', anchor: s.anchor,
    slots: {
      main: m.main || [], ground: m.ground || [], depth: m.depth || [], wonder: m.wonder || [],
      celestial: m.celestial || [], air: m.cloud || [], light: m.light || [],
      detail: m.material || [], flora: [], palette: m.palette || [],
    },
  };
}

export const FUSION_LINES: FusionLine[] = [
  ...WANGYUE_SCENES.map(fromWangyue),
  ...JUWU_SCENES.map(fromJuwu),
];

/** 跨家时最容易「物理上打起来」的槽位：默认很少跨家，混搭度拉满时才放开 */
const STICKY: FusionSlot[] = ['ground', 'celestial'];

export const DEFAULT_MIX = 0.45;

export type FusionScene = {
  mainId: string;
  mainCn: string;
  /** 混搭描述，例如「白玉盘龙巨柱 × 天宫仙阙」 */
  mixCn: string;
  /** 本镜实际跨了几层（调试/展示用） */
  crossCount: number;
  text: string;
};

function pickFrom<T>(rand: () => number, arr: T[]): T {
  return arr[Math.floor(rand() * arr.length) % arr.length];
}

function build(seed: number, mainLine: FusionLine, mixRate: number): FusionScene {
  const rand = motionRand(seed);
  const others = FUSION_LINES.filter((l) => l.id !== mainLine.id);
  const donorPool = others.filter((l) => l.src !== mainLine.src);
  const donor = donorPool.length ? pickFrom(rand, donorPool) : pickFrom(rand, others);
  // 混搭度直接就是「每一层跨家的概率」；平台地面/天体呈三次方衰减，混搭度 45% 时只有 ~9%，拉满才放开
  const p = Math.min(1, Math.max(0, mixRate));
  const crossRate = (slot: FusionSlot) => (STICKY.includes(slot) ? Math.pow(p, 3) : p);
  const donorHits: Record<string, number> = {};
  let crossCount = 0;

  const used: Partial<Record<FusionSlot, string>> = {};
  (Object.keys(FUSION_SLOT_NAMES) as FusionSlot[]).forEach((slot) => {
    const own = mainLine.slots[slot];
    const crossLine = donor.slots[slot];
    const wantCross = crossLine.length > 0 && rand() < crossRate(slot);
    const fromCross = wantCross || (own.length === 0 && crossLine.length > 0);
    const pool = fromCross ? crossLine : own;
    if (!pool.length) return;
    used[slot] = pickFrom(rand, pool);
    if (fromCross) {
      donorHits[donor.cn] = (donorHits[donor.cn] || 0) + 1;
      crossCount += 1;
    }
  });

  // 混搭名：取贡献最多的那家（没有跨家就只写本家）
  let mixCn = mainLine.cn;
  const best = Object.entries(donorHits).sort((a, b) => b[1] - a[1])[0];
  if (best) mixCn = `${mainLine.cn} × ${best[0]}`;

  const anchor = best
    ? `An impossible Chinese mythic realm where two different worlds occupy one continuous space: ${mainLine.anchor}. ${donor.anchor}. `
      + 'Both worlds share one atmosphere, one light source and one camera, everything physically continuous and to the same scale. '
      : `${mainLine.anchor}. `;

  const body = (Object.keys(FUSION_SLOT_NAMES) as FusionSlot[])
    .filter((s) => s !== 'palette')
    .map((s) => used[s])
    .filter(Boolean)
    .join('. ');
  const color = used.palette ? `Colour palette: ${used.palette}. ` : '';

  const text = `Vertical nine-by-sixteen establishing view of an empty stage, no people anywhere in frame. `
    + anchor + `${body}. ` + color + `${JUWU_DETAIL} ${JUWU_STYLE}. ${FUSION_GRADE}`;

  return { mainId: mainLine.id, mainCn: mainLine.cn, mixCn, crossCount, text };
}

/** 单镜：随机一个主结构 → 其余槽位按「混搭度」跨家抽 */
export function buildFusionScene(seed: number, mixRate = DEFAULT_MIX): FusionScene {
  const rand = motionRand(seed);
  // 两家先各占一半，再在家族内抽线：望月只有 3 条线、巨物 6 条，
  // 直接在全池里抽会让望月只占 1/3，融合就退化成「巨物加个屋顶」。
  const wy = FUSION_LINES.filter((l) => l.src === 'wy');
  const jw = FUSION_LINES.filter((l) => l.src === 'jw');
  const fam = rand() < 0.5 ? wy : jw;
  return build(seed + 1, pickFrom(rand, fam.length ? fam : FUSION_LINES), mixRate);
}

/** 避开上一镜的主结构，保证整片主结构不连着撞；也尽量让两家轮流当骨架 */
export function buildFusionSceneAvoid(seed: number, avoidMainId?: string, mixRate = DEFAULT_MIX): FusionScene {
  const rand = motionRand(seed);
  const prev = FUSION_LINES.find((l) => l.id === avoidMainId);
  let pool = FUSION_LINES.filter((l) => l.id !== avoidMainId);
  if (prev) {
    // 上一镜是 A 家骨架，这一镜优先换 B 家，让「望月 / 巨物」在整片里交替当主结构
    const other = pool.filter((l) => l.src !== prev.src);
    if (other.length) pool = other;
  }
  return build(seed + 1, pickFrom(rand, pool.length ? pool : FUSION_LINES), mixRate);
}

/** 融合专属影调：两家底子都偏「仙气淡雾」，混起来容易一片灰。
 *  这段只作用于影调/色彩/清晰度，不改空间结构。 */
export const FUSION_GRADE =
  'Saturated cinematic colour grading: jewel-tone jade green, vermilion red, lapis blue and burnished gold separated cleanly, '
  + 'no desaturated grey cast. High clarity and micro-contrast: crisp edge definition on every beam, tile, stone and metal '
  + 'surface, sharp specular highlights, deep clean blacks in shadow, fine grain-free surface detail legible at full size. '
  + 'Atmosphere is confined to the far background only — mid ground and foreground are completely clear, no milky veil, '
  + 'no haze layer over the subject, no fog wash across the frame. Ultra sharp focus front to back, 8k detail.';

export const FUSION_NEGATIVE = `${JUWU_NEGATIVE}, desaturated, grey cast, milky haze, hazy veil, fog wash over foreground, `
  + 'low contrast, flat lighting, washed out colours, muddy midtones, blurred edges, soft focus, blurry, out of focus, '
  + 'low clarity, dull colour, pale pastel, dust veil, smoke screen';

