/**
 * 🎬 故事画布 · 首尾帧引擎（storyboard）
 *
 * 用户给一句故事线索，按「歌曲时长 = 镜数 × 每镜秒数」把它改写成一条完整故事，
 * 再逐镜产出 **首帧 + 尾帧** 两张图，交给 H3 FL2VA（first_frame / last_frame）出视频。
 *
 * 和 story.ts（旧的故事扩写）的区别：
 *  - story.ts 是「碎句 + 随机背景/道具」的拼接，没有叙事弧线，也没有帧的概念；
 *  - 这里是先立 4 幕（起 / 承 / 转 / 合），把镜数按幕分配，再给每镜一条**角色动线**
 *    （从哪个站位走到哪个站位）+ 一条**运镜**（怎么跟），首帧/尾帧就从「站位 + 景别 + 姿态」
 *    反推出来 —— 两帧只差位移与占比，同一背景、同一人物，H3 才能在两个锚点之间平滑插值。
 *
 * 关键约束（都是踩过的坑）：
 *  - 提示词全英文：H3 会把中文当台词念出声；中文只留在界面里给用户看。
 *  - 动线首尾相接：上一镜的落点 = 下一镜的起点，否则拼起来人物瞬移。
 *  - 两帧背景必须相同：换背景 FL2VA 会在中段硬切（实测 5 帧抽帧：56% 处突变）。
 *  - 不写否定句（no subtitle / no watermark），不写麦克风，不写性别代词。
 *  - 景别以中景 / 中全景为主：太远脸会糊，太近没有空间与动线可看。
 */

import { motionRand, type Motion } from './motion';
import type { ShotRow } from './storytable';

export type ActId = 'setup' | 'develop' | 'turn' | 'resolve';

export type StoryPlace = { id: string; cn: string; en: string; interior: boolean; kw: RegExp };

export type StoryShot = {
  n: number;
  act: ActId;
  actCn: string;
  /** 场景：同一幕内固定，换幕才换景 */
  place: StoryPlace;
  /** 光线（英文），幕内固定 */
  light: string;
  /** 空间层次（英文），幕内固定 */
  space: string;
  /** 角色状态与情绪（英文），逐镜变化 */
  who: string;
  /** 角色动线（英文）：从哪走到哪、朝哪、手在做什么 */
  move: string;
  /** 动线的中文摘要，界面里给用户看 */
  moveCn: string;
  /** 运镜（英文） */
  camera: string;
  cameraCn: string;
  /** 本镜景别的中文名（中景 / 中全景 / 近景） */
  sizeCn: string;
  /** 首帧 / 尾帧人物水平偏移（占画幅宽度，正为右） */
  xoff: { from: number; to: number };
  /** 首帧 / 尾帧人物占画面高度比例（越大越近） */
  scale: { from: number; to: number };
  /** 首帧图提示词（英文） */
  first: string;
  /** 尾帧图提示词 */
  last: string;
  /** 本镜空背景图提示词（英文，给图片模型） */
  scene: string;
  /** 写进视频提示词 {story} 的整段（英文） */
  beat: string;
  /** 界面展示的整镜中文 */
  cn: string;
  /**
   * 表驱动镜头（用户在故事概要里贴了分镜表）才有的三档处理方式：
   *  - empty：本镜没有人（空镜）→ 只出空背景图当参考帧
   *  - pose：人物是躺/坐/跪这类姿态，定妆照是站姿，硬合成会被模型顶回去 → 人物图 + 场景图分别喂给模型
   *  - stand：站姿、走位 → 抠人合成首帧/尾帧，走 FL2VA
   */
  mode?: 'empty' | 'pose' | 'stand';
  /** 表里的画面描述原文（中文，界面展示） */
  pic?: string;
  /** 表里的动作描述原文（中文，界面展示；落成英文后会顶掉通用动线） */
  perf?: string;
  /** 动作描述是否被词表认出来（认不出的只保留原文，不会进提示词） */
  perfHit?: boolean;
  /** 这一格最后落到哪：body 身体动作进 Movement / cam 只是运镜进 Camera / none 没认出来 */
  perfKind?: 'body' | 'cam' | 'none';
  /** 表里的口播短句（中文，界面展示；不写进提示词，免得被当成台词念出来） */
  line?: string;
};

export type StoryPlan = {
  /** 整条故事（中文，按幕分段，界面里可读） */
  story: string;
  shots: StoryShot[];
  acts: { act: ActId; cn: string; placeCn: string; from: number; to: number }[];
};

const ACTS: Array<{ id: ActId; cn: string; ratio: number }> = [
  { id: 'setup', cn: '起', ratio: 0.28 },
  { id: 'develop', cn: '承', ratio: 0.32 },
  { id: 'turn', cn: '转', ratio: 0.24 },
  { id: 'resolve', cn: '合', ratio: 0.16 },
];

/** 可走路、有纵深的空间：每个景都自带「一条路」，动线才走得起来。kw 用于从线索里认景。 */
const PLACES: StoryPlace[] = [
  { id: 'street', cn: '雨后的旧街', en: 'a narrow old street washed by rain, wet stone glowing faintly', interior: false, kw: /街|路|巷口|雨后/ },
  { id: 'alley', cn: '窄巷', en: 'a narrow alley between two old walls, one lamp at the far end', interior: false, kw: /巷|弄|胡同/ },
  { id: 'stairs', cn: '石阶', en: 'a long flight of worn stone steps climbing into the dark', interior: false, kw: /阶|楼梯|坡|台阶/ },
  { id: 'shopfront', cn: '老店门廊', en: 'the porch of an old wooden shop, a half-open door with warm light inside', interior: false, kw: /店|铺|门|馆子|酒馆/ },
  { id: 'courtyard', cn: '旧庭院', en: 'an old courtyard with a low wall, dry leaves scattered on the flagstones', interior: false, kw: /院|庭|花园/ },
  { id: 'platform', cn: '车站站台', en: 'an almost empty station platform, one hanging lamp and long shadows', interior: false, kw: /站台|车站|地铁|月台|列车/ },
  { id: 'pier', cn: '湖边栈台', en: 'a wooden pier over black water, planks worn smooth, mist low on the surface', interior: false, kw: /湖|海|江|河|水边|栈/ },
  { id: 'terrace', cn: '屋顶平台', en: 'a rooftop terrace above the city, railings and a wide dark horizon', interior: false, kw: /屋顶|天台|露台|楼顶/ },
  { id: 'avenue', cn: '长街', en: 'a long straight avenue lined with closed shops, the far end fading into haze', interior: false, kw: /长街|大道|马路|end|尽头/ },
  { id: 'forest', cn: '林间空地', en: 'a clearing among tall thin trees, trunks receding into fog', interior: false, kw: /林|树|森|松|竹/ },
  { id: 'ridge', cn: '山脊', en: 'a bare ridge line, wind moving dry grass, the valley far below', interior: false, kw: /山|脊|崖|峰/ },
  { id: 'ruins', cn: '废墟广场', en: 'a ruined square of broken pillars and fallen stone, dust hanging in the air', interior: false, kw: /废墟|古城|遗址|残/ },
  { id: 'hall', cn: '旧厅堂', en: 'a long empty hall with tall windows and a polished wooden floor', interior: true, kw: /厅|堂|大殿|礼堂/ },
  { id: 'studio', cn: '排练房', en: 'a bare rehearsal room, mirrors along one wall, one chair and a stack of crates', interior: true, kw: /排练|练|舞房|琴房/ },
  { id: 'corridor', cn: '长廊', en: 'a corridor of arches, each opening lit a little dimmer than the last', interior: true, kw: /走廊|廊|通道/ },
  { id: 'library', cn: '旧书房', en: 'an old study with shelves of worn books and a single desk lamp', interior: true, kw: /书房|书|档案|旧房|房/ },
  { id: 'diner', cn: '深夜小店', en: 'a small late-night diner, counter stools and a long window to the street', interior: true, kw: /餐厅|饭|咖啡|酒|宵夜/ },
  { id: 'backstage', cn: '后台通道', en: 'a backstage passage behind a stage, cables and crates along the wall', interior: true, kw: /后台|化妆|舞台后/ },
  { id: 'greenhouse', cn: '温室', en: 'a glass greenhouse at night, condensation on the panes, rows of plants', interior: true, kw: /温室|花房|玻璃房/ },
  { id: 'dock', cn: '旧码头', en: 'an empty cargo dock, containers stacked high, floodlights on poles', interior: false, kw: /码头|港|集装箱/ },
];

/** 每一步的光线：幕内固定，换幕才换光，让「时间在往前走」 */
const LIGHTS: Record<ActId, { tone: string; lines: string[] }> = {
  setup: {
    tone: '冷调天光',
    lines: [
      'cool pre-dawn light comes in low, the air still blue and quiet',
      'thin grey daylight, soft and flat, shadows barely there',
    ],
  },
  develop: {
    tone: '暖调斜光',
    lines: [
      'warm afternoon light rakes across the space, long shadows pointing away from the light',
      'golden hour light enters from one side, dust visible in the beam',
    ],
  },
  turn: {
    tone: '暖红光',
    lines: [
      'the light turns amber and then red, edges of everything catching a hot rim',
      'a single hard source cuts through the dark, the rest falling into deep shadow',
    ],
  },
  resolve: {
    tone: '夜色冷光',
    lines: [
      'deep blue night light with one warm practical lamp, everything settling into calm',
      'cold moonlight and a faint warm glow from off-screen, contrasts softened',
    ],
  },
};

/** 空间层次：前景 / 中景 / 远景各写一层，让图有纵深而不是一堵墙 */
const SPACES = [
  'the foreground is empty and slightly out of focus, the middle ground holds the walking path, the far ground keeps its own detail and scale',
  'the ground runs unbroken to the bottom of the frame, the middle ground opens into a clear path, the far ground recedes with visible depth',
  'near objects frame the left and right edges, the path runs through the middle of the frame, distant shapes stay readable through the haze',
];

/** 站位（横向）：x 是 xoff，en 是不带介词的方位短语（模板自己补 from / to / at） */
const STATIONS = [
  { x: -0.18, en: 'the far left of the frame' },
  { x: -0.1, en: 'the left side of the frame' },
  { x: 0, en: 'the centre of the frame' },
  { x: 0.1, en: 'the right side of the frame' },
  { x: 0.18, en: 'the far right of the frame' },
];

/** 动线：每一步都写明「脚怎么走、手在哪、身体朝哪」；kind 决定落点与景别倾向 */
type MoveDef = {
  id: string;
  cn: string;
  /** 方向：cross 会改站位，approach / retreat 只改纵深，still 不动 */
  kind: 'cross' | 'approach' | 'retreat' | 'turn' | 'still';
  dir?: 'l' | 'r' | 'any';
  en: (f: string, t: string) => string;
};

const MOVES: MoveDef[] = [
  {
    id: 'cross-right', cn: '向右穿过画面', kind: 'cross', dir: 'r' as any,
    en: (f, t) => `crosses the frame from ${f} to ${t}, shoulders square to the lens, coat hem swinging with each step`,
  },
  {
    id: 'cross-left', cn: '向左穿过画面', kind: 'cross', dir: 'l' as any,
    en: (f, t) => `walks back from ${f} toward ${t}, head turning a little to follow the path, one hand brushing the wall as it passes`,
  },
  {
    id: 'walk-in', cn: '正面走近镜头', kind: 'approach',
    en: (f, t) => `starts at ${f} and walks slowly toward camera, four unhurried steps, arms loose at the sides, weight settling heel first`,
  },
  {
    id: 'approach-stop', cn: '走近后停住', kind: 'approach',
    en: (f, t) => `steps from ${f} toward ${t}, then stops mid-step, one foot still forward, chin lifting as the body settles`,
  },
  {
    id: 'retreat', cn: '退远', kind: 'retreat',
    en: (f, t) => `backs away from camera toward ${t}, eyes staying on the lens, one hand sliding into a pocket`,
  },
  {
    id: 'turn-away', cn: '转身背向再半转回', kind: 'turn',
    en: (f, t) => `turns away from the lens and takes two steps toward ${t}, shoulders rolling, then half-turns back to face it`,
  },
  {
    id: 'rise', cn: '起身前行', kind: 'approach',
    en: (f, t) => `rises from a low stance at ${f} and walks forward to ${t}, spine straightening on the way, one hand pushing off the knee`,
  },
  {
    id: 'still-shift', cn: '原地重心流动', kind: 'still',
    en: (f, t) => `stays at ${f}, only the weight shifting from one leg to the other, shoulders and hands carrying the rhythm, head drifting a few degrees`,
  },
];

/** 运镜：和动线配合——走就跟、停就推、转身就绕；cam.en 不写景别名（景别由 sizeCn 统一给） */
const CAMERAS = [
  { id: 'follow', cn: '横移跟拍', en: 'the camera tracks with the walk, holding the same size on the body', shot: 'medium' },
  { id: 'push', cn: '缓推', en: 'the camera pushes in slowly, ending a little closer than it started', shot: 'medium' },
  { id: 'pull', cn: '缓拉', en: 'the camera pulls back slowly, letting more of the space into frame', shot: 'medium' },
  { id: 'arc', cn: '半环绕', en: 'the camera arcs a quarter circle around the figure, keeping the face toward the lens', shot: 'medium' },
  { id: 'drift', cn: '极缓漂移', en: 'the camera holds still with only a slow handheld drift', shot: 'medium' },
  { id: 'crane', cn: '微微上摇', en: 'the camera stays low and cranes up slightly, revealing more of the space above', shot: 'medium-wide' },
];

const SHOT_CN: Record<string, string> = { medium: '中景', 'medium-wide': '中全景', 'medium-close': '近景' };
const SHOT_EN: Record<string, string> = { medium: 'a medium shot', 'medium-wide': 'a medium wide shot', 'medium-close': 'a medium close shot' };

/** 逐镜的角色状态（表情 + 身体）：只做小幅变化，不做大动作 */
const WHOS = [
  'eyes lowered, jaw relaxed, breathing slow and even',
  'chin slightly up, a faint smile just forming, shoulders loose',
  'eyes closed for a beat, lips parting on the next line',
  'gaze steady into the lens, brows drawn a little, hands opening',
  'head tilted to one side, listening to the room, weight on the back foot',
  'one hand lifted near the chest, fingers curling with the phrase',
  'shoulders squared, breath taken in before the line, eyes bright',
  'a quiet exhale, eyes drifting off to the side, then back',
  'half a smile, eyes narrowing, the body turning slightly with the beat',
  'stillness in the face, only the eyes moving, the body very calm',
];

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
/** 句首大写：拼出来的句子多是小写片段，进模型前统一成正常英文 */
const cap = (s: string) => (/^[a-z]/.test(s) ? s[0].toUpperCase() + s.slice(1) : s);
/** 每个句首与冒号后的首字母都大写：模型读全小写的长句时更容易把句子连成一串 */
const capAll = (s: string) => cap(s.replace(/(\. |: )([a-z])/g, (_, p, c) => p + c.toUpperCase()));
const pad = (s: string) => s.replace(/\s+/g, ' ').replace(/\s([.,;:])/g, '$1').trim();

/** 按比例把 n 镜分给 4 幕（每幕至少 1 镜，镜头少时就压缩成 2~3 幕） */
function actRanges(n: number): { act: ActId; from: number; to: number }[] {
  const acts = n >= 4 ? ACTS : ACTS.slice(0, Math.max(1, n));
  const out: { act: ActId; from: number; to: number }[] = [];
  let cur = 0;
  acts.forEach((a, i) => {
    const left = acts.slice(i).reduce((s, x) => s + x.ratio, 0);
    let len = i === acts.length - 1 ? n - cur : Math.max(1, Math.round((a.ratio / left) * (n - cur)));
    if (cur + len > n) len = n - cur;
    out.push({ act: a.id, from: cur, to: cur + len });
    cur += len;
  });
  return out;
}

/**
 * 主入口：线索 + 镜数 + 种子 → 完整故事与逐镜首尾帧计划。
 * 同一 seed 结果完全一致（断点续跑、重跑都能对上）。
 */
export function planStoryboard(clue: string, n: number, seed: number): StoryPlan {
  const count = Math.max(1, Math.floor(n) || 1);
  const rand = motionRand((seed >>> 0) + 0x5bd1);
  const src = String(clue || '').trim();

  // 场景：线索里认得出的景优先（按命中顺序），不够再从池里补；幕间不重复
  const hit = PLACES.filter((p) => p.kw.test(src));
  const rest = PLACES.filter((p) => !hit.includes(p));
  const ranges = actRanges(count);
  const placed: StoryPlace[] = [];
  for (let a = 0; a < ranges.length; a++) {
    const pool = a < hit.length ? hit : [...hit, ...rest];
    let idx = Math.floor(rand() * pool.length) % pool.length;
    // 幕间不换同一个景（换景才有推进感）；池里只有这一个景时才允许重复
    if (placed.length && pool[idx] === placed[placed.length - 1] && pool.length > 1) idx = (idx + 1) % pool.length;
    placed.push(pool[idx]);
  }
  const lightOf = (a: number) => {
    const tone = LIGHTS[ranges[a]?.act || 'setup'];
    return tone.lines[Math.floor(rand() * tone.lines.length) % tone.lines.length];
  };
  const lights = ranges.map((_, a) => lightOf(a));
  const spaces = ranges.map(() => SPACES[Math.floor(rand() * SPACES.length) % SPACES.length]);

  let station = Math.floor(rand() * STATIONS.length) % STATIONS.length;
  const shots: StoryShot[] = [];
  /** 最近抽过的动作：隔一镜重复同一条动线，拼起来像原地循环，至少要隔 3 镜 */
  const recentMoves: string[] = [];
  let approachRun = 0;
  /**
   * 抽一条动线。池子里「往前走」的动作占了一半，纯随机排出来会连着三四镜都在朝镜头走，
   * 剪起来像原地循环，所以：最近 3 镜内不复用同一条；连走两镜之后必须换 sideways / still。
   */
  const pickMove = () => {
    const pool = approachRun >= 2 ? MOVES.filter((m) => m.kind !== 'approach') : MOVES;
    let mv = pool[Math.floor(rand() * pool.length) % pool.length];
    if (recentMoves.includes(mv.id)) {
      const alt = pool.find((m) => !recentMoves.includes(m.id));
      if (alt) mv = alt;
    }
    approachRun = mv.kind === 'approach' ? approachRun + 1 : 0;
    recentMoves.push(mv.id);
    if (recentMoves.length > 3) recentMoves.shift();
    return mv;
  };

  for (let i = 0; i < count; i++) {
    const a = ranges.findIndex((r) => i >= r.from && i < r.to);
    const place = placed[a] || placed[0];
    const light = lights[a];
    const space = spaces[a];
    const isLastShot = i === count - 1;
    const seg = ranges[a];

    // 动线：最后一镜收在原地（给一点缓推，免得尾帧和首帧一模一样）；其余抽一条最近没出现过的
    const mv: MoveDef = isLastShot ? MOVES.find((m) => m.id === 'still-shift')! : pickMove();
    const from = station;
    let to = station;
    if (mv.kind === 'cross') {
      // 方向按动作本身定：cross-left 往左，cross-right 往右；到边就反向
      const want = mv.id === 'cross-left' ? -1 : 1;
      let step = want * (1 + Math.floor(rand() * 2));
      if (from + step < 0 || from + step > STATIONS.length - 1) step = -want * (1 + Math.floor(rand() * 2));
      to = clamp(from + step, 0, STATIONS.length - 1);
      if (to === from) to = clamp(from - want, 0, STATIONS.length - 1);
    }
    station = to;

    // 运镜只跟动线配对，不能反着来（「走近」配缓拉会一边靠近一边变小，画面自相矛盾）：
    // 横穿→横移跟拍（偶尔环绕）、走近→缓推、退远→缓拉、转身→半环绕、原地→漂移
    const camByMove = (): typeof CAMERAS[number] => {
      if (mv.kind === 'cross') return rand() < 0.7 ? CAMERAS[0] : CAMERAS[3];
      if (mv.kind === 'approach') return CAMERAS[1];
      if (mv.kind === 'retreat') return CAMERAS[2];
      if (mv.kind === 'turn') return CAMERAS[3];
      return rand() < 0.5 ? CAMERAS[4] : CAMERAS[1];
    };
    const cam = camByMove();

    let shotKind = cam.shot;
    // 幕的第一镜当「建立镜头」：中全景先把空间与那条路交代清楚，后面才进中景跟人
    if (seg && i === seg.from) shotKind = 'medium-wide';
    // 其余镜在中景 / 中全景之间走；首尾帧是整人合成，做不了真正的近景（人放大到 95% 会顶出画面上边）
    const inLate = seg && i >= seg.from + Math.max(1, Math.floor((seg.to - seg.from) * 0.6));
    if (inLate && shotKind === 'medium-wide' && rand() < 0.5) shotKind = 'medium';

    const who = WHOS[Math.floor(rand() * WHOS.length) % WHOS.length];

    // 首尾帧人物占比：走近变大、退远变小、横穿不变。
    // 实景背景不是棚拍灰底，人占 74% 就已经像一座巨像立在街口（实测人物与街道纵深明显不搭），
    // 所以中景给 0.56、中全景给 0.44，上限 0.68，让身位落进场景里而不是压在场景上。
    const base = shotKind === 'medium-wide' ? 0.44 : 0.56;
    const scaleFrom = clamp(base + (mv.kind === 'retreat' ? 0.06 : 0), 0.4, 0.68);
    const scaleTo = clamp(base
      + (mv.kind === 'approach' ? 0.07 : mv.kind === 'retreat' ? -0.08 : 0)
      + (mv.kind === 'still' ? 0.03 : 0), 0.4, 0.68);

    const xoffFrom = STATIONS[from].x;
    const xoffTo = STATIONS[to].x;
    const moveEn = mv.en(STATIONS[from].en, STATIONS[to].en);
    const shotEn = SHOT_EN[shotKind] || 'a medium shot';

    const sceneEn = capAll(pad(
      `empty ${place.en}. ${light}. ${space}. ${shotEn}, vertical framing, the ground meets the frame at the bottom, no people in this plate.`,
    ));
    const firstEn = capAll(pad(
      `the singer stands at ${STATIONS[from].en}, ${shotEn}, seen from slightly below eye level. ${light}. ${space}. `
      + `Face and body fully visible, ${who}, hands empty, one continuous take.`,
    ));
    // 尾帧只写「走到哪 + 动线末端的状态」，光线与空间复述一遍：同一背景、同一套光，模型才不会换景
    const lastEn = capAll(pad(
      `the singer has ended up at ${STATIONS[to].en}, ${shotEn}, same place, same light, same outfit. ${light}. ${space}. `
      + `The body shows the end of the movement: ${mv.en(STATIONS[from].en, STATIONS[to].en).split(',').slice(1, 3).join(',').trim()}. ${who}.`,
    ));

    const beat = capAll(pad(
      `setting: ${place.en}. light: ${light}. space: ${space}. `
      + `movement: the singer ${moveEn}. `
      + `camera: ${cam.en}, the singer stays large enough to read the face for the whole shot. `
      + `performance: ${who}, small gestures only, no big moves.`,
    ));

    const cn = `${SHOT_CN[shotKind] || '中景'}｜${place.cn}｜${mv.cn}｜${cam.cn}`;

    shots.push({
      n: i + 1,
      act: ranges[a]?.act || 'setup',
      actCn: ACTS.find((x) => x.id === (ranges[a]?.act || 'setup'))?.cn || '起',
      place,
      light,
      space,
      who,
      move: moveEn,
      moveCn: mv.cn,
      camera: cam.en,
      cameraCn: cam.cn,
      sizeCn: SHOT_CN[shotKind] || '中景',
      xoff: { from: xoffFrom, to: xoffTo },
      scale: { from: scaleFrom, to: scaleTo },
      first: firstEn,
      last: lastEn,
      scene: sceneEn,
      beat,
      cn,
    });
  }

  // 整条故事（中文）：线索原句 + 每幕一段（景、光、人物走完的动线），读起来是一条故事而不是标签
  const head = src ? `${src.replace(/[。！？\s]+$/, '')}。` : '一个人从画面的角落出发，走进一片还没散尽的夜色。';
  const actLines = ranges.map((r, k) => {
    const p = placed[k];
    const tone = LIGHTS[r.act].tone;
    const moves = shots.slice(r.from, r.to).map((s) => s.moveCn);
    return `${ACTS.find((x) => x.id === r.act)?.cn}｜${p.cn}（${r.to - r.from} 镜）：${p.interior ? '室内' : '室外'}的空间先立住，`
      + `${tone}沿着结构与地面铺开；人物在这一段里${moves.join('、')}，动作幅度始终很小。`;
  });
  const story = [head, ...actLines].join('\n');

  return {
    story,
    shots,
    acts: ranges.map((r, k) => ({ act: r.act, cn: ACTS.find((x) => x.id === r.act)?.cn || '', placeCn: placed[k].cn, from: r.from, to: r.to })),
  };
}

/** 首尾帧模式的视频提示词模板：动线/运镜/表演都在 {story} 里，{motion} 只管景别与机位。
 *  顺序固定为 {motion} → {story}：视频模型对开头权重最高，景别排在一长串场景描述之后会被淹没。 */
export const DEFAULT_STORYBOARD_PROMPT =
  'The singer in the reference frame keeps the same face, hair and outfit for the whole shot. '
  + '{motion}. {story} '
  + 'One continuous take inside the shot, no cuts, no coverage change. '
  + 'The face stays sharp and evenly lit, the background keeps its own depth and detail, the ground contact reads clearly.';

/** 模板迁移：没有 {story} / {motion} 的旧模板按新顺序补 */
export function upgradeStoryboardTemplate(tpl: string): string {
  let out = String(tpl || '').trim() || DEFAULT_STORYBOARD_PROMPT;
  if (!out.includes('{story}')) out = `${out} {story}`;
  if (!out.includes('{motion}')) out = `{motion}. ${out}`;
  return out;
}

export function fillStoryboardPrompt(tpl: string, m: Motion, shot: StoryShot): string {
  const wide = /^(大)?全景/.test(m.size);
  let t = upgradeStoryboardTemplate(tpl);
  // 全景里不写「脸要清晰」，那会把人物拉大；改成整体轮廓与服装清楚
  if (wide) t = t.replace('The face stays sharp and evenly lit', 'The silhouette and outfit stay clear');
  return pad(t.replace(/\{story\}/g, shot.beat).replace(/\{motion\}/g, m.text));
}

/* ------------------------------------------------------------------------- *
 * 表驱动：用户直接贴分镜表（镜号 | 时长 | 画面描述 | 口播提示）
 *
 * 和上面 4 幕随机那条路的分工：
 *  - 随机那条：用户只给一句线索，镜怎么切由引擎决定；
 *  - 表驱动这条：镜号、时长、画面用户已经定了，引擎只负责把中文描述落成
 *    「场景句 + 光线 + 动线 + 运镜」四段英文，并决定这一镜要不要合成人物。
 *
 * 三档处理（定妆照永远是站姿，这是硬限制）：
 *  - empty：描述里没有人（"床铺安静空着"）→ 只出空背景图当参考帧，人物不参与；
 *  - pose：躺 / 坐 / 跪 / 被窝 → 站姿抠像合成到床上会跟描述打架，改成
 *          「人物图 + 场景图」两张参考分别喂模型，姿态交给模型自己生成；
 *  - stand：站 / 走 / 转身 → 抠人合成首帧、尾帧，走 FL2VA，动线最稳。
 * ------------------------------------------------------------------------- */

/** 分镜表里常见的室内小景（原 PLACES 偏 MV 外景，卧室/床边/客厅这些一个都没有） */
const TABLE_PLACES: StoryPlace[] = [
  { id: 'bedroom', cn: '清晨卧室', en: 'a quiet bedroom, curtains half drawn at the window, a made-up bed and a small side table', interior: true, kw: /卧室|床铺|床头|被窝|房间|屋内/ },
  { id: 'bedside', cn: '床边', en: 'beside the bed in a dim room, one lamp on the side table, bare floorboards', interior: true, kw: /床/ },
  { id: 'parlour', cn: '旧客厅', en: 'an old living room with a low sofa, a tall window and bare walls', interior: true, kw: /客厅|沙发|起居/ },
  { id: 'kitchen', cn: '小厨房', en: 'a small kitchen with a tiled counter and one warm hanging light', interior: true, kw: /厨房|灶台/ },
  { id: 'car', cn: '车内', en: 'inside a car, dashboard lights on and rain running down the windscreen', interior: true, kw: /车内|车里|驾驶|副驾/ },
  { id: 'liftlobby', cn: '夜间走廊', en: 'an empty hotel corridor at night, one lit lift door at the far end', interior: true, kw: /电梯|酒店|走廊/ },
  { id: 'bareflat', cn: '空房间', en: 'a bare empty room with a single window and pale walls', interior: true, kw: /空房间|空房|空地/ },
  ...PLACES,
];

/** 中文画面描述 → 英文片段（只认要素，不做逐字翻译：翻出来的长句会被模型当台词念） */
const PIC_LEX: Array<{ re: RegExp; en: string; key: string }> = [
  { re: /清晨|早晨|黎明|天刚亮/, en: 'an early morning', key: 'time' },
  { re: /深夜|夜晚|夜里|夜/, en: 'deep night', key: 'time' },
  { re: /黄昏|傍晚|夕阳|落日/, en: 'low late afternoon light', key: 'time' },
  { re: /窗帘|窗/, en: 'curtains half drawn at the window', key: 'win' },
  { re: /晨光|天光|阳光|光线|漏进|洒进/, en: 'soft light spilling across the room', key: 'light' },
  { re: /床铺|被子|棉被|被窝|床/, en: 'the bed and its quilt', key: 'bed' },
  { re: /空着|空无一人|没有人|安静空|只留下/, en: 'the place left empty and undisturbed', key: 'empty' },
  { re: /女孩|少女|女生|女人/, en: 'a young woman', key: 'who' },
  { re: /男孩|少年|男生|男人|男子/, en: 'a young man', key: 'who' },
  { re: /躺|卧/, en: 'lying down', key: 'pose' },
  { re: /闭眼|闭着|眼闭|合眼/, en: 'eyes closed', key: 'eyes' },
  { re: /熟睡|安睡|睡着|睡梦|沉睡/, en: 'sleeping peacefully', key: 'sleep' },
  { re: /抬起|举起|抬|举/, en: 'lifting both arms', key: 'arm' },
  { re: /伸懒腰|舒展|伸展|伸/, en: 'stretching slowly', key: 'stretch' },
  { re: /坐/, en: 'sitting up', key: 'sit' },
  { re: /站|立/, en: 'standing', key: 'stand' },
  { re: /穿过|走向|走去|走/, en: 'walking through the space', key: 'walk' },
  { re: /转身|回头/, en: 'turning back toward the lens', key: 'turn' },
  { re: /望向|看着|凝视|望/, en: 'looking off into the distance', key: 'look' },
  { re: /门|门口/, en: 'the doorway', key: 'door' },
  { re: /街|马路|街口/, en: 'a street beyond', key: 'street' },
  { re: /雨/, en: 'rain falling', key: 'rain' },
  { re: /灯|台灯|灯光/, en: 'a single lamp holding the only light', key: 'lamp' },
];

/** 把一句中文画面描述压成一句英文（景 → 光 → 人 → 姿态 → 动作，取前 6 个要素） */
export function picToEnglish(pic: string): string {
  const used = new Set<string>();
  const parts: string[] = [];
  for (const item of PIC_LEX) {
    if (used.has(item.key)) continue;
    if (!item.re.test(pic)) continue;
    used.add(item.key);
    parts.push(item.en);
    if (parts.length >= 6) break;
  }
  if (!parts.length) return '';
  return `${cap(parts[0])}${parts.length > 1 ? ', ' + parts.slice(1).join(', ') : ''}.`;
}

/** 从中文描述里认出光线；认不出就按幕的时间走 */
function lightFromPic(act: ActId, pic: string): string {
  if (/清晨|早晨|黎明|天刚亮/.test(pic)) return 'thin morning light, soft and low, the room still half asleep';
  if (/黄昏|傍晚|夕阳|落日/.test(pic)) return 'warm low sun raking across the frame, long shadows';
  if (/深夜|夜晚|夜里|夜/.test(pic)) return 'cold night light from one source, deep shadows around it';
  if (/雨/.test(pic)) return 'grey rainy daylight, flat and diffuse, wet surfaces catching it';
  const tone = LIGHTS[act];
  return tone.lines[0];
}

/** 分镜表用的空间层次：原来的 SPACES 都写了「walking path」，卧室、床边这些静态小景用不了 */
const TABLE_SPACES = [
  'the foreground stays soft and out of focus, the middle ground holds the room, the far wall keeps its own detail',
  'the frame reads in layers, near objects at both edges, the room open in the middle, the far wall receding behind it',
  'the floor runs unbroken from the bottom edge into the room, furniture stacked in receding layers',
  'one plane of light crosses the middle ground, the near surface stays quiet and the far wall holds its texture',
];

/** 中文描述里的时间 → 光线；整张表同一个时间就全片用同一个光（三镜都在清晨，不该一镜暖、一镜红） */
function timeOf(pic: string): 'morning' | 'evening' | 'night' | 'rain' | '' {
  if (/清晨|早晨|黎明|天刚亮/.test(pic)) return 'morning';
  if (/黄昏|傍晚|夕阳|落日/.test(pic)) return 'evening';
  if (/深夜|夜晚|夜里/.test(pic)) return 'night';
  if (/雨/.test(pic)) return 'rain';
  return '';
}
const LIGHT_OF_TIME: Record<string, string> = {
  morning: 'thin morning light, soft and low, the room still half asleep',
  evening: 'warm low sun raking across the frame, long shadows',
  night: 'cold night light from one source, deep shadows around it',
  rain: 'grey rainy daylight, flat and diffuse, wet surfaces catching it',
};

/** 中文描述里的人物状态 → 表演句；认不出就给一句中性的，别让随机情绪跟动作打架（躺着却「正要唱」） */
function whoFromPic(pic: string): string {
  if (/熟睡|安睡|睡着|睡梦|沉睡/.test(pic)) return 'eyes closed, breath slow and even, the face completely at rest';
  if (/闭眼|闭着|眼闭/.test(pic)) return 'eyes closed, jaw loose, the face quiet';
  if (/笑|微笑|欢喜/.test(pic)) return 'a faint smile, eyes soft, the mouth relaxed';
  if (/哭|泪|悲/.test(pic)) return 'eyes wet, brows drawn together, the mouth holding still';
  if (/望|看|凝视/.test(pic)) return 'eyes fixed on something out of frame, brows a little raised';
  return 'calm face, lips closed, eyes steady, the body quiet';
}

/** 分镜表「动作」列：中文身体动作 → 英文表演/动线片段（接在 the figure 后面，第三人称单数）
 *  词表覆盖 MV 里最常见的身体动作；认不出不等于丢弃 —— 由 movement 兜底句接住（见 planTableStory） */
const ACT_LEX: Array<{ kw: RegExp; en: string }> = [
  { kw: /伸懒腰|伸展|舒展|撑开/, en: 'lifts both arms overhead, the spine lengthening slowly' },
  { kw: /抬臂|举起双臂|举手|抬手|抬手遮/, en: 'raises both arms, elbows soft' },
  { kw: /翻身|侧身|转向一侧|翻过身/, en: 'rolls from the back onto one side, the quilt following' },
  { kw: /坐起|坐起来|起身坐|靠坐/, en: 'pushes up to sitting, the back finding the headboard' },
  { kw: /躺下|躺回|倒回|躺|卧/, en: 'settles back down onto the pillow, the quilt drawn up' },
  { kw: /坐下|落座|坐着/, en: 'sits down, the hands coming to rest on the knees' },
  { kw: /睁眼|醒来|苏醒|睁开|睁/, en: 'opens the eyes slowly, focus coming back' },
  { kw: /闭眼|合眼|闭/, en: 'closes the eyes, lashes settling' },
  { kw: /望向|看向|凝视|望窗|望着|眺望/, en: 'turns the head so the eyes find the window' },
  { kw: /低头|垂头|垂眼|垂眸|垂下头/, en: 'drops the chin, the gaze following down' },
  { kw: /抬头|仰头|仰起/, en: 'lifts the chin, the eyes going up' },
  { kw: /微笑|笑了|笑|抿嘴|嘴角/, en: 'lets a faint smile arrive at the mouth, the eyes softening' },
  { kw: /皱眉|蹙眉|眉/, en: 'draws the brows together, the mouth holding still' },
  { kw: /披|盖被|拉被|掀被|掖被|裹/, en: 'draws the quilt up to the shoulder' },
  { kw: /下床|站起|起身走|落地下/, en: 'swings the legs over the edge and stands' },
  { kw: /走|踱|移动|步入|走进|穿过/, en: 'takes a few slow steps, weight rolling heel to toe' },
  { kw: /回头|转身|扭头|转过头|侧过脸/, en: 'turns the shoulders and head back over one shoulder' },
  { kw: /呼吸|起伏|轻声|吸气|呼气/, en: 'the chest rising and falling, breath slow' },
  { kw: /垂下|放手|松手|落手/, en: 'lets the hands fall back to the sides' },
  { kw: /停下|站定|驻足|静止|静立|站着/, en: 'comes to a stop, the weight settling, shoulders down' },
  { kw: /倚|靠墙|靠着|扶/, en: 'leans the shoulder against the frame, one hand taking the weight' },
  { kw: /推门|开门|进门|进门/, en: 'pushes the door open and steps through' },
  { kw: /关门|带上门/, en: 'pulls the door shut behind' },
  { kw: /抱起|拿起|提起|端起|捧/, en: 'lifts it with both hands, elbows close to the body' },
  { kw: /放下|搁下|摆回/, en: 'sets it down, the hands leaving it slowly' },
  { kw: /抚摸|拂|擦|拭/, en: 'runs one hand lightly across the surface' },
  { kw: /眨眼|眯眼|眯/, en: 'blinks once, the eyes narrowing a little' },
  { kw: /后退|退后|退开/, en: 'steps back, the weight shifting onto the rear foot' },
  { kw: /前进|向前|走近|靠近/, en: 'steps forward, the body leading with the chest' },
];

function actToEnglish(t: string): string {
  // 「镜头缓推」这类运镜词属于 camera，不是身体动作，先剔掉再匹配
  const s = (t || '').replace(/镜头[^，,；;。]*/g, '').trim();
  if (!s) return '';
  const hits = ACT_LEX.filter((x) => x.kw.test(s));
  // 一格里写了两个动作（「抬眼望窗，手臂舒展」）就按先后接起来，别拼成一句语法打架的并列
  return hits.length ? hits.slice(0, 2).map((x) => x.en).join(', then ') : '';
}

/** 动作列的原文里有没有认得出的身体动作（界面据此判断「拆出来了没有」） */
export function actRecognized(t: string): boolean {
  return actToEnglish(t) !== '';
}

/** 动作列里的运镜词：认得出就按字面给定机位动作，认不出就用动线配对的那一个 */
function actCam(t: string): string {
  const s = t || '';
  if (/缓推|慢慢推|推近|推进/.test(s)) return CAMERAS[1].en;
  if (/缓拉|拉远|后退/.test(s)) return CAMERAS[2].en;
  if (/环绕|绕/.test(s)) return CAMERAS[3].en;
  if (/摇|横移|移镜/.test(s)) return CAMERAS[0].en;
  if (/固定|锁死|不动/.test(s)) return CAMERAS[4].en;
  return '';
}

export function planTableStory(rows: ShotRow[], seed: number): StoryPlan {
  const count = Math.max(1, rows.length);
  const rand = motionRand((seed >>> 0) + 0x7f3a);
  const ranges = actRanges(count);
  const spaces = ranges.map(() => TABLE_SPACES[Math.floor(rand() * TABLE_SPACES.length) % TABLE_SPACES.length]);
  // 整张表的时间先定下来：有一镜写了「清晨」就全表按清晨走，除非某镜自己写了别的时段
  const globalTime = rows.map((r) => timeOf(String(r.pic || ''))).find(Boolean) || '';
  const shots: StoryShot[] = [];
  let station = 2; // 默认站中间，站姿镜从这里开始走
  let prevPlace: StoryPlace | null = null;

  for (let i = 0; i < count; i++) {
    const row = rows[i];
    const ri = Math.max(0, ranges.findIndex((r) => i >= r.from && i < r.to));
    const seg = ranges[ri] || ranges[0];
    const act = seg.act;
    const pic = String(row.pic || '').trim();

    // 场所：先认表里写得最具体的那个景；这一镜没写景就接上一镜的景（同一场戏别突然换屋子）
    const hit = TABLE_PLACES.filter((p) => p.kw.test(pic));
    const place: StoryPlace = hit[0] || prevPlace || TABLE_PLACES.find((p) => p.id === 'bareflat')!;
    prevPlace = place;
    const rowTime = timeOf(pic);
    const light = rowTime ? LIGHT_OF_TIME[rowTime] : globalTime ? LIGHT_OF_TIME[globalTime] : lightFromPic(act, pic);
    const space = spaces[ri];

    // 三档：先判有没有人，再判是不是躺/坐/抬臂这类站姿定妆照做不出来的姿态
    // （动作列也参与判定：「翻身」「抬起双臂」本身就是姿态，不该拿站姿去合成）
    const bodyAct = String(row.act || '').trim();
    const bodyText = `${pic}，${bodyAct}`;
    const hasPersonWord = /女孩|男孩|少女|少年|女生|男生|女人|男人|女子|男子|她|他|人站|站着|走来/.test(bodyText)
      || (/躺|卧|睡|被窝|坐|蹲|跪|趴|抬臂|举起|伸懒腰|舒展|睁眼|闭眼/.test(bodyAct) && bodyAct !== '');
    const empty = !hasPersonWord && /空着|空无一人|没有人|空无|无人|只留下|安静空/.test(bodyText);
    const pose = !empty && /躺|卧|睡|被窝|坐|蹲|跪|趴|抬臂|举起|伸懒腰|舒展|翻身|睁眼|闭眼/.test(bodyText);
    const mode: 'empty' | 'pose' | 'stand' = empty ? 'empty' : pose ? 'pose' : 'stand';

    // 动线：站姿镜按描述里的走向给位移；姿态镜和空镜都钉住不动（动一下就散了）
    let mv: MoveDef = MOVES.find((m) => m.id === 'still-shift')!;
    if (mode === 'stand') {
      if (/穿过|横穿|走过|走远/.test(pic)) mv = /\u5411\u5de6|往左|左边/.test(pic) ? MOVES.find((m) => m.id === 'cross-left')! : MOVES.find((m) => m.id === 'cross-right')!;
      else if (/走近|靠近|迎来|向前/.test(pic)) mv = MOVES.find((m) => m.id === 'walk-in')!;
      else if (/退|后退|撤离/.test(pic)) mv = MOVES.find((m) => m.id === 'retreat')!;
      else if (/转身|回头/.test(pic)) mv = MOVES.find((m) => m.id === 'turn-away')!;
    }
    const from = station;
    let to = station;
    if (mv.kind === 'cross') {
      const step = /left/.test(mv.id) ? -2 : 2;
      to = clamp(from + step, 0, STATIONS.length - 1);
      if (to === from) to = clamp(from - step, 0, STATIONS.length - 1);
    }
    if (mode === 'stand') station = to;

    // 运镜：动作列里写了「缓推/摇/环绕」就按字面来，否则跟动线配对；姿态镜/空镜只用缓推、缓拉、漂移这类不搅局的小动作
    const camAct = actCam(bodyAct);
    const cam = camAct
      ? (CAMERAS.find((c) => c.en === camAct) || CAMERAS[1])
      : mv.kind === 'cross' ? CAMERAS[0]
        : mv.kind === 'approach' ? CAMERAS[1]
          : mv.kind === 'retreat' ? CAMERAS[2]
            : mv.kind === 'turn' ? CAMERAS[3]
              : (mode === 'stand' ? CAMERAS[1] : (rand() < 0.5 ? CAMERAS[4] : CAMERAS[1]));

    const shotKind = mode === 'stand' ? 'medium' : 'medium';
    const shotEn = SHOT_EN[shotKind];
    const base = 0.56;
    const scaleFrom = clamp(base + (mv.kind === 'retreat' ? 0.06 : 0), 0.4, 0.68);
    const scaleTo = clamp(base + (mv.kind === 'approach' ? 0.07 : mv.kind === 'retreat' ? -0.08 : mode === 'stand' ? 0.03 : 0), 0.4, 0.68);

    const bodyActEn = actToEnglish(bodyAct);
    // 动作列写了具体身体动作就用它顶掉通用句；没写才分档兜底：
    // 站姿镜用走位（重心换腿这类），姿态镜/空镜坐着躺着还写「重心换腿」很荒谬，改成「保持住这个姿势」
    const moveEn = bodyActEn
      || (mode === 'stand'
        ? mv.en(STATIONS[from].en, STATIONS[to].en)
        : 'holds the position it started in, only breath and a few degrees of weight shifting inside it');
    const picEn = picToEnglish(pic);
    const who = whoFromPic(pic);

    const sceneEn = capAll(pad(
      `empty ${place.en}. ${light}. ${space}. ${shotEn}, vertical framing, the ground meets the frame at the bottom, no people in this plate.`,
    ));
    const firstEn = mode === 'empty'
      ? sceneEn
      : capAll(pad(
        `the same person as the reference, ${shotEn}, at ${STATIONS[from].en}, seen from slightly below eye level. ${light}. ${space}. `
        + `${picEn} Face and body fully visible, hands empty, one continuous take.`,
      ));
    const lastEn = mode === 'empty'
      ? sceneEn
      : capAll(pad(
        `the same person as the reference, ${shotEn}, at ${STATIONS[to].en}, same place, same light, same outfit. ${light}. ${space}. `
        + (bodyActEn
          ? `The body has finished the action: ${bodyActEn}. ${picEn}`
          : mode === 'stand'
            ? `The body shows the end of the movement: ${mv.en(STATIONS[from].en, STATIONS[to].en).split(',').slice(1, 3).join(',').trim()}. ${picEn}`
            : `The body stays where it is, nothing displaced, only the breath moving. ${picEn}`),
      ));

    const beat = mode === 'empty'
      ? capAll(pad(
        `setting: ${place.en}. light: ${light}. space: ${space}. `
        + `the frame holds only the place and its light, no people anywhere. `
        + `camera: ${cam.en}. The surface keeps its texture, nothing moves except what the light and air do.`,
      ))
      : capAll(pad(
        `setting: ${place.en}. light: ${light}. space: ${space}. `
        + `frame: ${picEn} `
        + `movement: the figure ${moveEn}. `
        + `camera: ${cam.en}, the figure stays large enough to read the face for the whole shot. `
        + `performance: ${who}, small gestures only, no big moves.`,
      ));

    const cn = `${SHOT_CN[shotKind]}｜${place.cn}｜${mode === 'empty' ? '空镜' : mode === 'pose' ? '姿态（模型自由生成）' : '站姿·首尾帧'}`
      + `${row.sec ? `｜${row.sec}s` : ''}`
      + `${pic ? `｜${pic}` : ''}${bodyAct ? `｜动作：${bodyAct}` : ''}${row.line ? `｜口播：${row.line}` : ''}`;

    shots.push({
      n: i + 1,
      act,
      actCn: ACTS.find((x) => x.id === act)?.cn || '起',
      place, light, space, who,
      move: moveEn,
      moveCn: mv.cn,
      camera: cam.en,
      cameraCn: cam.cn,
      sizeCn: SHOT_CN[shotKind] || '中景',
      xoff: { from: STATIONS[from].x, to: STATIONS[to].x },
      scale: { from: scaleFrom, to: scaleTo },
      first: firstEn,
      last: lastEn,
      scene: sceneEn,
      beat,
      cn,
      mode,
      pic,
      perf: bodyAct,
      perfHit: !!(bodyActEn || camAct),
      perfKind: bodyActEn ? 'body' : camAct ? 'cam' : 'none',
      line: row.line,
    });
  }

  const story = rows
    .map((r) => `${r.n}. ${r.sec ? `${r.sec}s｜` : ''}${r.pic}${r.act ? `｜动作：${r.act}` : ''}${r.line ? `｜口播：${r.line}` : ''}`)
    .join('\n');
  return {
    story,
    shots,
    acts: ranges.map((r, k) => ({
      act: r.act, cn: ACTS.find((x) => x.id === r.act)?.cn || '', placeCn: shots[r.from]?.place.cn || '', from: r.from, to: r.to,
    })),
  };
}


