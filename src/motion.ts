/**
 * 🎥 运镜系统：景别 × 机位 × 运动，按风格与幅度组合。
 *
 * 旧版是 6 条整段文案按取模轮换，第 7 镜起必然重复同一套机位，长片一眼就看出来。
 * 现在拆成三个正交维度：景别（size）决定取景、机位（angle）决定视角、运动（move）决定镜头怎么动，
 * 组合数足够多；再按「风格」偏好取景、「幅度」限制运动强度，并用打乱序列保证相邻两镜不撞机位。
 * 与 UI 无关，可以单独跑测试（scripts/motion-check.mjs）。
 */

export type MotionStyle = 'mix' | 'story' | 'emotion' | 'stage' | 'concert';
export type Piece = {
  name: string;
  text: string;
  /** 运动幅度：0 稳 / 1 中 / 2 大（仅 MOTION_MOVE 使用） */
  lv?: 0 | 1 | 2;
  /** 适合的运镜风格；空表示全风格可用 */
  tags?: MotionStyle[];
  /** 适配的景别下标区间（0 大特写 … 7 大全景），用来挡掉「面部特写 + 贴地机位」这类怪组合 */
  sizeBand?: [number, number];
  /** 低频项：整片只偶尔出现（约为其它项 1/8），用于荷兰倾斜这类「点缀型」运镜 */
  rare?: boolean;
};

export const MOTION_STYLES: { id: MotionStyle; label: string; tip: string }[] = [
  { id: 'mix', label: '🎲 混搭', tip: '景别、机位、运动全维度混排，长片最不容易看出套路' },
  { id: 'story', label: '🎞 叙事', tip: '中近景为主，每 4~5 镜夹一个全景交代环境，缓推缓移跟随人物' },
  { id: 'emotion', label: '💧 情绪', tip: '特写与浅景深为主，偶尔一个中全景交代处境，适合戏腔、抒情段落' },
  { id: 'stage', label: '🏛 舞台', tip: '近景与半身中景为主（脸占七成以上），全景只做一次交代且必须镜内推近；大全景不进池，720P 下脸会糊' },
  { id: 'concert', label: '🎤 演唱会', tip: '全景/大全景为主，摇臂横掠、台口环绕、观众视角推进，把人物、乐队与观众席串在同一画面里；另含跳切与荷兰倾斜两条' },
];

export const MOTION_ENERGY: { v: 0 | 1 | 2; label: string; tip: string }[] = [
  { v: 0, label: '🪶 稳', tip: '几乎静止或极缓移动，H3 最不容易崩，特写镜头建议用这一档' },
  { v: 1, label: '🎥 中', tip: '缓推、横移、环绕、跟随，电影常规运镜（推荐）' },
  { v: 2, label: '💥 大', tip: '手持、快推、半圈环绕，动感强但属于模型压力测试，容易崩坏' },
];

/** 景别：越靠前越近，tags 表示适合哪些风格 */
// 注意：H3 会把提示词里偏"文字性"的描述（如"入画""四十五度"）当成要画在屏幕上的字，
// 实测出现"半景以上入画""45天"这类伪字幕。景别/机位一律用取景范围的自然语言，不带数字与"入画"。
// 景别文案自带「人物占多大、环境占多少」，因为参考图构图先验很强：棚拍/半身参考图会一路把镜头拉近，
// 只有把占比和环境写死，远景才立得住。
export const MOTION_SIZE: Piece[] = [
  { name: '大特写', text: '大特写，从额头到下巴的整张脸占满画面，眼睛与嘴部都完整在画面内', tags: ['emotion'] },
  { name: '面部特写', text: '面部特写，脸部占满画面大部分区域，背景只剩柔和的光斑', tags: ['emotion'] },
  { name: '近景', text: '近景，取景从头顶到锁骨，人物上半身占满画面，身后仍能看出所处的环境', tags: ['emotion', 'story'] },
  { name: '半身中景', text: '半身中景，取景到胸口以上，人物身后露出一段清晰的环境', tags: ['story', 'emotion'] },
  { name: '中景', text: '中景，取景到腰线以上，留出手臂动作，人物身后是完整的一段街道与建筑', tags: ['story', 'stage'] },
  { name: '中全景', text: '中全景，取景到膝盖以上，人物与周边环境各占画面一半，街道、店铺与行人都清晰可见', tags: ['story', 'stage'] },
  { name: '全景', text: '全景，人物全身完整入镜，头顶与脚下都留出空间，人物高度约占画面一半，上方是成片的屋顶、街道与天空；焦点落在人物脸上，脸部与口型依然清晰可读，背景只做轻微柔化', tags: ['stage'] },
  { name: '大全景', text: '大全景，人物只占画面高度的一小截，镜头在很远处，画面绝大部分是建筑群、街道与天空', tags: ['stage'] },
];

/** 各风格的景别池：同一项写得越多，出现得越频繁。
 *  关键：叙事/情绪也必须能出全景——否则「交代环境」的镜头永远不会被分配出来，
 *  整片只剩中景，背景被虚化、人物顶满画面（实测 15 镜里 0 个全景就是这么来的）。 */
export const STYLE_SIZES: Record<MotionStyle, string[]> = {
  mix: ['大特写', '面部特写', '近景', '半身中景', '中景', '中全景', '全景', '大全景'],
  story: ['近景', '近景', '半身中景', '半身中景', '中景', '中景', '中全景', '全景', '大全景'],
  emotion: ['大特写', '大特写', '面部特写', '面部特写', '近景', '近景', '半身中景', '中全景'],
  // 舞台：脸是主产品。720P 下脸高≈画面内身高×0.13，全景只有 ~80px、大全景 ~33px，口型必糊，
  // 所以近景/半身/中景占绝大多数，全景只留 1/10 做交代，大全景直接不进池。
  // 注意：场景×动作画布会再叠一层「场景 sizeHint 下限」，那一层以前会把这里的近景全抬成全景，
  // 现在 stage 风格会显式忽略 sizeHint（见 scenact.ts sceneMotion 的 ignoreHint），池子才是最终的分布。
  stage: ['面部特写', '近景', '近景', '近景', '半身中景', '半身中景', '半身中景', '中景', '中全景', '全景'],
  // 演唱会：远景多于近景——舞台、乐队、观众席要同时在场，脸交给偶尔的近景
  concert: ['近景', '中景', '中全景', '中全景', '全景', '全景', '全景', '大全景', '大全景'],
};

/** 机位：视角与高度，本身不产生运动。只用水平方向的平视/侧拍，不用俯仰与贴地机位 */
export const MOTION_ANGLE: Piece[] = [
  { name: '正面平视', text: '正面平视机位，镜头与眼睛同高', tags: ['story', 'emotion'] },
  { name: '三四侧', text: '略微偏侧的三四侧机位', tags: ['story', 'emotion', 'stage'] },
  { name: '正侧', text: '正侧面机位，镜头位于人物侧方', tags: ['stage'], sizeBand: [2, 6] },
  { name: '过肩', text: '过肩机位，前景是虚化的肩线与发丝', sizeBand: [2, 5] },
  // 背侧机位已移除：不管景别多大，「镜头在人物后方」都会让模型把人转过去，
  // 脸一背对镜头就等于没在唱（实测玩家最常报的问题）。要交代空旷，用「大全景 + 正面平视」。
  // 演唱会：两个只在大景别出现的机位，前景带人群或乐队轮廓，人和舞台同框
  { name: '观众席仰角', text: '机位在观众席略低处，略仰向舞台', tags: ['concert'], sizeBand: [4, 7] },
  { name: '台口侧前', text: '机位在舞台台口侧前方，略低于舞台，人物侧四分之三面朝镜头，前景带一点乐队轮廓', tags: ['concert'], sizeBand: [4, 7] },
  // 歌手机位：舞台演唱最常用的七个位置，全部在人物正面或侧前方（绝不从背后拍——脸一背对镜头口型就废）。
  // 只写「机位在哪、朝哪」，不带任何运动，运动交给 MOTION_MOVE；由舞台画布的机位池逐镜随机。
  { name: '台前正面', text: '机位在台前正中、与舞台同高，正面平视她，画面左右对称', tags: ['stage'], sizeBand: [0, 6] },
  { name: '正面近位', text: '机位正对她且比常规更近，与视线同高，肩线以上几乎占满画面', tags: ['stage'], sizeBand: [0, 3] },
  { name: '台唇低角', text: '机位压到舞台台唇下方，略微仰拍，她在画面里显得高而稳，身后的光柱向上散开', tags: ['stage'], sizeBand: [1, 5] },
  { name: '侧前三四侧', text: '机位在舞台侧前方约三四侧的位置，看到她的侧脸、下颌线与一侧肩线', tags: ['stage'], sizeBand: [0, 6] },
  { name: '侧翼斜切', text: '机位在舞台侧翼，镜头斜切向舞台中心，前景带一点桁架与纱幕边缘', tags: ['stage'], sizeBand: [2, 7] },
  { name: '摇臂高位', text: '机位在摇臂高处，略俯看舞台，她在画面下半部，头顶留出灯光桁架与烟', tags: ['stage'], sizeBand: [3, 7] },
  { name: '前排仰拍', text: '机位在前排观众的高度，略仰向台上，前景是虚化的观众头顶与荧光棒', tags: ['stage'], sizeBand: [3, 7] },
];

/** 舞台画布的「歌手机位」名单（界面机位池与逐镜随机都读这一份） */
export const STAGE_CAMERAS: string[] = [
  '台前正面', '正面近位', '台唇低角', '侧前三四侧', '侧翼斜切', '摇臂高位', '前排仰拍', '三四侧', '过肩',
];

/** 运动：镜头本身的动作，lv 决定需要多大幅度（0 稳 / 1 中 / 2 大）。不用上下垂直运动 */
export const MOTION_MOVE: Piece[] = [
  { name: '静止微浮', text: '镜头几乎不动，只有极轻微的呼吸式浮动', lv: 0 },
  // 推近类运动只配中近景：大全景里再推近，景别会被拉回中景，等于白写「大全景」
  { name: '缓推', text: '镜头极缓慢地向前推近，取景逐渐收紧', lv: 0, sizeBand: [0, 6] },
  { name: '缓拉', text: '镜头缓慢向后拉远，逐渐带出更多环境', lv: 0 },
  { name: '缓横移', text: '镜头以很慢的速度水平横移', lv: 0 },
  { name: '缓左移', text: '镜头极缓慢向左平移，人物逐渐偏到画面右侧', lv: 0 },
  { name: '焦点呼吸', text: '机位固定不动，只有焦点在人物与背景之间极轻微地呼吸', lv: 0, sizeBand: [0, 6] },
  { name: '极缓变焦', text: '镜头极缓慢地变焦拉远，环境比重逐渐增加', lv: 0 },
  { name: '缓摇', text: '镜头缓慢摇过一段环境后停在人物身上', lv: 1, tags: ['story', 'stage'] },
  { name: '弧线环绕', text: '镜头沿弧线缓缓绕人物移动，背景产生视差', lv: 1, tags: ['story', 'stage', 'emotion'] },
  { name: '跟随', text: '镜头跟随人物的重心起落轻微起伏，始终锁住面部', lv: 1, tags: ['story', 'emotion'], sizeBand: [0, 5] },
  { name: '变焦压缩', text: '镜头缓慢变焦推近，背景被压缩得更紧', lv: 1, tags: ['emotion', 'story'], sizeBand: [0, 5] },
  { name: '手持轻晃', text: '手持拍摄，画面带自然的轻微晃动与呼吸感', lv: 2, tags: ['emotion', 'stage'] },
  { name: '快推', text: '镜头快速推近到面部，情绪骤然收紧', lv: 2, tags: ['emotion'], sizeBand: [0, 4] },
  { name: '半圈环绕', text: '镜头围绕人物走半圈，光影从脸的一侧滑到另一侧', lv: 2, tags: ['stage', 'emotion'], sizeBand: [1, 7] },
  { name: '快速横移', text: '镜头横向快速跟拍，背景拉出运动模糊', lv: 2, tags: ['stage', 'emotion'], sizeBand: [3, 7] },
  // 演唱会专用：摇臂、环绕、追光、观众视角——都是为了让人、乐队、观众出现在同一画面里
  { name: '摇臂横掠', text: '摇臂从舞台一侧横掠到另一侧，划过乐队再落到人物身上', lv: 1, tags: ['concert'], sizeBand: [4, 7] },
  { name: '台口环绕', text: '镜头沿台口弧线绕行，人物、乐队与观众席串在同一画面里', lv: 1, tags: ['concert'] },
  { name: '追光跟随', text: '追光跟着人物走，镜头同步缓慢跟随，人物始终在光柱里', lv: 1, tags: ['concert'], sizeBand: [2, 7] },
  { name: '观众推进', text: '镜头从观众席高度缓慢向舞台推进，人群的头肩在前景掠过', lv: 1, tags: ['concert'], sizeBand: [4, 7] },
  { name: '甩镜落拍', text: '镜头快速甩向人物，落定在拍点上', lv: 2, tags: ['concert'], sizeBand: [2, 6] },
  // 跳切已从池里摘掉：整片本来就是每镜一硬切，镜内再切一次等于 4 秒一刀，
  // 而且视频模型没有「切点」概念，实测多数会做成快速推近。想要那个落差用「同轴急推」或拍同一场的两个景别。
  // 演唱主力四镜：运动只服务「她在唱」和「背景被看见」，幅度全在中档以内
  { name: '缓拉揭示', text: '镜头从半身近景极缓慢向后拉，逐渐把整座舞台与身后空间放出来，人物始终居中偏下', lv: 1, tags: ['concert', 'stage'], sizeBand: [1, 5] },
  { name: '半弧环绕', text: '镜头沿三十度左右的弧线缓缓绕到人物侧前，人物几乎不转身，背景产生明显视差', lv: 1, tags: ['concert', 'stage'], sizeBand: [1, 7] },
  { name: '平行横移', text: '镜头与人物保持同一距离水平横移，人物稳稳停在画面黄金分割位，背景像卷轴一样横向展开', lv: 1, tags: ['concert', 'stage'], sizeBand: [2, 7] },
  { name: '摇臂上升', text: '机位从人物腰线高度缓慢升起并略微上仰，人物由占满画面变成站在巨大空间里', lv: 1, tags: ['concert', 'stage'], sizeBand: [2, 7] },
  { name: '后拉带升', text: '镜头同时后拉并向上升，人物在画面里逐渐变小，四周空间与顶光一起进来，收在段落最后一拍', lv: 1, tags: ['concert'], sizeBand: [3, 7] },
  { name: '静止凝视', text: '机位完全锁死不动，只有人物的呼吸、眨眼与发丝在动，背景粒子缓慢飘落', lv: 0, tags: ['concert', 'stage'] },
  { name: '前景掠过', text: '镜头几乎不动，前景的栏杆、纱幔或观众头肩极缓慢地划过画面，制造纵深与现场感', lv: 1, tags: ['concert'], sizeBand: [3, 7] },
  { name: '环绕缓推', text: '镜头一边缓慢推近一边小幅绕行，人物始终在画面中心，脸部比例逐渐加大', lv: 1, tags: ['concert', 'stage'], sizeBand: [0, 5] },
  // 荷兰式：画面整体倾斜的机位（不动镜头，只是斜着端）。倾斜量不写数字——H3 会把「四十五度」画成伪字幕。
  // 低频项：整片 1~2 次出现在高能段，末段回正，不做整镜斜着端（连斜 8 秒观众会晕）。
  { name: '荷兰倾斜', text: '荷兰式倾斜机位，前半段画面整体明显倾斜、地平线斜穿画框，人物仍站在画面中央正面对镜头，最后一个拍点缓缓回正到水平', lv: 1, tags: ['concert'], rare: true },
];

export type Motion = {
  label: string; text: string; size: string; angle: string; move: string;
  /** 机位 / 运动的短名（界面上显示与逐镜重抽时定位用） */
  angleName?: string;
  moveName?: string;
};

/** 可复现的伪随机（LCG）：同一个基准种子拆出来的分镜，运镜每次都一样 */
export function motionRand(seed: number) {
  let s = Math.abs(Math.floor(seed)) % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

export function shuffle<T>(arr: T[], rand: () => number): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** 洗牌成一条长度 n 的序列，且相邻两项不重名（避免连续两镜同一机位）。
 *  池子里带权重重复（同一个景别写两次）时，袋内也可能出现相邻同名，这里一并换开。 */
export function seqNoRepeat<T extends { name: string }>(pool: T[], n: number, rand: () => number): T[] {
  if (!pool.length) throw new Error('运镜池为空');
  const out: T[] = [];
  while (out.length < n) {
    const bag = shuffle(pool, rand);
    for (let i = 0; i < bag.length; i++) {
      const prev = i === 0 ? out[out.length - 1]?.name : bag[i - 1].name;
      if (prev && bag[i].name === prev) {
        const j = bag.findIndex((x, k) => k > i && x.name !== prev);
        if (j > i) [bag[i], bag[j]] = [bag[j], bag[i]];
      }
    }
    out.push(...bag);
  }
  return out.slice(0, n);
}

export const motionAllowed = (p: Piece, style: MotionStyle, energy: number) => {
  if (p.lv !== undefined && p.lv > energy) return false;
  if (style !== 'mix' && p.tags && p.tags.length && !p.tags.includes(style)) return false;
  return true;
};

/** 按风格 + 幅度给 n 个镜头分配运镜；同一批内景别/机位/运动三项都尽量不重复 */
export function buildMotions(
  n: number,
  opt: { style: MotionStyle; energy: 0 | 1 | 2; seed: number; sizes?: string[]; angles?: string[] },
): Motion[] {
  // 三个维度用不同派生种子，否则同一次洗牌会让景别/机位/运动同步轮转，长片节奏会变呆板；
  // 再把风格掺进盐值，避免切换风格后每个节点的第一镜都抽到同一个机位
  const styleSalt = { mix: 0, story: 7717, emotion: 15413, stage: 23131, concert: 30977 }[opt.style];
  const base = opt.seed + styleSalt;
  const randS = motionRand(base);
  const randA = motionRand(base + 9973);
  const randM = motionRand(base + 19937);
  // 景别是风格的核心：按风格的景别池（带权重）洗牌，而不是「风格过滤后的全池等概率」。
  // 老做法里叙事/情绪风格的池子没有全景，导致整片 0 个环境镜，全是中近景。
  const names = (opt.sizes && opt.sizes.length ? opt.sizes : STYLE_SIZES[opt.style]) || MOTION_SIZE.map((p) => p.name);
  const bag = names.map((nm) => MOTION_SIZE.find((p) => p.name === nm)).filter(Boolean) as Piece[];
  const sizes = seqNoRepeat(bag.length ? bag : MOTION_SIZE, n, randS);
  // 机位与运动只在「风格过滤后还剩得够多」时收窄；否则宁可放宽到全池，
  // 也不要在 38 镜的长片里三四个机位来回撞（长片最容易被看出来的就是机位循环）
  const pool = (all: Piece[]) => {
    const strict = all.filter((p) => motionAllowed(p, opt.style, opt.energy));
    const byEnergy = all.filter((p) => p.lv === undefined || p.lv <= opt.energy);
    return strict.length >= 5 ? strict : (byEnergy.length >= 3 ? byEnergy : all);
  };
  // 机位与运动要跟着景别走：逐镜在「适配当前景别」的子集里抽，并避开上一镜用过的，
  // 这样「面部特写 + 背后侧机位」这种明显不搭的组合不会出现
  const pickFor = (all: Piece[], sizeIdx: number, rand: () => number, avoid: string[], allowRare = false, raw = false) => {
    const base = raw ? all : pool(all);
    const fitAll = base.filter((p) => !p.sizeBand || (sizeIdx >= p.sizeBand[0] && sizeIdx <= p.sizeBand[1]));
    // 低频项（荷兰倾斜）：只有约 1/8 的镜头才放开，其余镜头看不见它
    const fit = fitAll.filter((p) => allowRare || !p.rare);
    // 除了上一镜，还避开最近三镜用过的，长片里同一套运镜不会连着来回撞
    const spread = (arr: Piece[]) => {
      const near = arr.filter((p) => !avoid.slice(-3).includes(p.name));
      return near.length ? near : arr.filter((p) => p.name !== avoid[avoid.length - 1]);
    };
    const a1 = spread(fit);
    const a2 = a1.length ? a1 : spread(fitAll);
    const use = a2.length ? a2 : (fit.length ? fit : base);
    return use[Math.floor(rand() * use.length) % use.length];
  };
  const usedAngles: string[] = [];
  const usedMoves: string[] = [];
  const angles: Piece[] = [];
  const moves: Piece[] = [];
  // 机位名单：舞台画布传进来的「勾选的歌手机位」直接当池子用（不再走风格过滤，名单本身就是筛选结果）
  const angleBag = opt.angles && opt.angles.length
    ? (opt.angles.map((nm) => MOTION_ANGLE.find((p) => p.name === nm)).filter(Boolean) as Piece[])
    : [];
  for (let i = 0; i < n; i++) {
    const sizeIdx = Math.max(0, MOTION_SIZE.indexOf(sizes[i]));
    const a = pickFor(angleBag.length ? angleBag : MOTION_ANGLE, sizeIdx, randA, usedAngles, false, angleBag.length > 0);
    const allowRare = randM() < 0.13;
    const picked = pickFor(MOTION_MOVE, sizeIdx, randM, usedMoves, allowRare);
    // 全景/大全景里脸只剩几十像素，静止晾满 8 秒必然糊：这类景别一律配镜内缓推，
    // 让人物在镜内由小变大，收尾落回半身，脸才有可读的口型
    const push = MOTION_MOVE.find((p) => p.name === '缓推') || picked;
    // 反过来，面部特写/大特写不能配「拉远」类运动：取景一松，脸就从满屏缩成半身，
    // 等于把这一镜的表演白扔。这两档只留推近、锁死、绕行这几种「脸不缩水」的运动。
    const FACE_KEEP = ['缓推', '静止凝视', '环绕缓推', '半弧环绕'];
    const keepFace = MOTION_MOVE.filter((p) => FACE_KEEP.includes(p.name));
    const kept = keepFace.find((p) => p.name === picked.name) || keepFace[i % keepFace.length];
    const m = sizeIdx >= 6 ? push : (sizeIdx <= 1 || sizeIdx === 5) ? (FACE_KEEP.includes(picked.name) ? picked : kept) : picked;
    angles.push(a);
    moves.push(m);
    usedAngles.push(a.name);
    usedMoves.push(m.name);
  }
  return Array.from({ length: n }, (_, i) => {
    const s = sizes[i];
    const a = angles[i];
    const m = moves[i];
    return {
      label: `${s.name} · ${m.name}`,
      text: `${s.text}，${a.text}，${m.text}`,
      size: s.text,
      angle: a.text,
      move: m.text,
      angleName: a.name,
      moveName: m.name,
    };
  });
}

/** 模板占位符：{motion} 整体 / {size} 景别 / {angle} 机位 / {move} 运动 */
export function fillTemplate(tpl: string, m: Motion, scene = ''): string {
  let t = tpl;
  // 大幅度运动时，模板里写死的「稳定运镜」会和手持/快推打架，直接去掉
  if (m.move.includes('手持') || m.move.includes('快速') || m.move.includes('快推')) {
    t = t.replace(/[，,]?\s*稳定运镜/g, '');
  }
  // 场景：新模板有 {scene} 占位符就替换掉；已保存的旧模板没有占位符，就插到 {motion} 前，兼容旧画布
  t = scene
    ? (t.includes('{scene}') ? t.replace(/\{scene\}/g, scene)
      : t.includes('{motion}') ? t.replace(/\{motion\}/g, `${scene}，{motion}`)
      : `${scene}，${t}`)
    : t.replace(/\{scene\}[，,]?\s*/g, '');
  if (!/\{(motion|size|angle|move)\}/.test(t)) return `${t}，${m.text}`;
  return t
    .replace(/\{motion\}/g, m.text)
    .replace(/\{size\}/g, m.size)
    .replace(/\{angle\}/g, m.angle)
    .replace(/\{move\}/g, m.move);
}

/**
 * 导演台默认提示词。
 * 避免两类实测会把文字"画"到画面上的写法：
 *  1) "口型与音频严格同步"这类强指令会让 H3 试图把歌词渲染成伪字幕 → 改成"随音乐自然开口演唱，口型贴合唱词"；
 *  2) "无字幕无水印"里的"字幕/水印"token 反而激活文字生成 → 用"画面纯净、无多余元素"这类不含文字词的正向约束。
 */
/** 演唱指令核心句。必须紧跟人物描述、排在场景与景别之前——实测把「开口演唱」放在句尾时，
 *  模型会让人物全程闭嘴（音频驱动本身正常，是这句被后面的长描述淹没了）。 */
export const SING_CORE = '正在张嘴唱歌，嘴巴随歌词明显开合，';

/** 把演唱指令搬到人物描述后面。extra 可追加本画布特有的约束（如「画面主体始终是图1中的人物」）。
 *  旧模板里这句话是「随音乐自然开口演唱，口型贴合唱词」，位置在末尾，这里一并清掉重排。 */
export function upgradeSingClause(tpl: string, extra = ''): string {
  if (tpl.includes('正在张嘴唱歌')) return tpl;
  const t = tpl.replace(/随音乐自然开口演唱，口型贴合唱词，?/g, '');
  const clause = extra ? `${SING_CORE}${extra}，` : SING_CORE;
  const anchor = '图1中的人物';
  const i = t.indexOf(anchor);
  if (i < 0) return `${clause}${t}`;
  const close = t.indexOf('）', i);
  const at = close >= 0 ? close + 1 : i + anchor.length;
  const tail = t.slice(at).replace(/^，+/, '');
  return `${t.slice(0, at)}，${clause}${tail}`;
}

export const DEFAULT_BOT_PROMPT =
  '图1中的人物（严格保持参考图的脸型、眉形、眼睛、鼻梁与唇形不变），'
  + SING_CORE
  + '{scene}，{motion}，电影级柔光，浅景深，镜内一个连续长镜头不切换，画面纯净无多余元素';

/** 组合总数，用于界面提示 */
export const MOTION_COMBOS = MOTION_SIZE.length * MOTION_ANGLE.length * MOTION_MOVE.length;
