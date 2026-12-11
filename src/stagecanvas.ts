/**
 * 🎤 舞台画布引擎（「舞台画布」专用）。
 *
 * 与「场景×动作画布」的区别：
 *  - 背景不再从 180 个模板场景里抽，而是由上游「🎨 背景参考图」节点定死（图2）；
 *  - 没有故事概要，每镜由「运镜 + 一个舞台动作 + 偶尔一件道具」组成；
 *  - 人物永远是图1的脸，站在图2那座舞台上唱，身后乐队一直在演奏。
 *
 * 道具与动作：勾上即**每镜都有**（早先「隔 2~3 镜才来一次」的节流已取消），
 * 相邻两镜不撞同一件道具 / 同一个动作，一轮内不重复。
 */

import { motionRand, shuffle, MOTION_MOVE, type Motion } from './motion';
import { actionsOf } from './scenact';
import type { ActionTemplate } from './scenact/meta';

export type StageProp = { id: string; name: string; en: string };

/** 手部与随身物件一律「继承参考图」，不做麦克风/吉他开关。
 *  原因：H3 是图像先验驱动的，文字点名道具会被像素顶回来（模板里曾写死 guitar and mic stand，
 *  结果空手素材也每镜凭空长出一把吉他和一个麦架）。所以不点名任何道具，只锁「整块轮廓和随身物件别动」——
 *  素材空手就空手，素材有手持麦、有麦架、有琴就自动保住。
 *  旧版还写了「if the hands are empty they stay empty」，模型会先判定「这人手是空的」，
 *  连带把立在旁边的支架麦当成多余物件抹掉；这一句已删除。 */
export const HANDS_LINE =
  'Keep the whole silhouette of Reference image 1 exactly as it is: the same hand position and the same gesture, '
  + 'and keep everything that comes with the figure in its original place, height and shape — '
  + 'anything held in the hands and anything standing next to or around the figure. '
  + 'Add nothing new to the frame.';

/** 把旧画布/旧模板里残留的麦克风句换掉（老节点数据里还带着 handheld mic 那句）。 */
export function lockHands(tpl: string): string {
  return tpl
    .replace(/\{hands\}/g, HANDS_LINE)
    .replace(/\{mic\}/g, HANDS_LINE)
    .replace(/The singer performs live into a handheld mic, mouth opening clearly on the lyrics, weight shifting with the beat\.?/gi, HANDS_LINE)
    .replace(/She sings live into a handheld mic, mouth opening clearly on the lyrics, weight and head moving with the beat,?/gi, HANDS_LINE);
}

/* ───────────────────────── 麦克风 / 支架麦 ───────────────────────── */

/** 麦克风档位。默认 `inherit`＝提示词里一个字都不提：H3 是图像先验驱动的，
 *  文字点名道具会被像素顶回来（空手素材也每镜长出一只麦、手持麦被改成支架麦），
 *  所以「素材里有什么就保住什么」才是默认；只有用户明确要换形态时才写进提示词。 */
export type StageMic = 'inherit' | 'handheld' | 'stand' | 'lavalier' | 'headset';

export const STAGE_MICS: { id: StageMic; label: string; note: string }[] = [
  {
    id: 'inherit',
    label: '继承参考图（默认）',
    note: '提示词不点名任何麦克风：素材手持麦、支架麦、领夹麦都原样保住，空手就不凭空长出来',
  },
  {
    id: 'handheld',
    label: '🎤 手持无线麦',
    note: '明确写「无线手持麦停在嘴高、随手动」：素材本来就手持时最稳，能防模型把它改成支架麦',
  },
  {
    id: 'stand',
    label: '🎙 立式支架麦',
    note: '写一根落地支架把电容麦送到嘴高：素材是支架麦时用；抠像把支架剔掉了也能靠提示词补回来',
  },
  {
    id: 'lavalier',
    label: '📎 领夹麦（双手空出）',
    note: '小小一枚别在衣领、线沿衣襟垂下，双手全程空着——适合要跳舞、要用手势的镜',
  },
  {
    id: 'headset',
    label: '🎧 头戴耳麦（双手空出）',
    note: '细杆绕过一侧脸颊、麦头贴嘴角，双手空着；适合高机位近景与需要大幅身段的镜',
  },
];

/** 各档位的英文句（模板是全英文，中文会被 H3 当台词念出来）。刻意不带单数人称代词，
 *  双人改写后照样成立。 */
export const MIC_LINES: Record<Exclude<StageMic, 'inherit'>, string> = {
  handheld:
    'A wireless handheld vocal mic stays at mouth height the whole shot, its capsule pointed at the lips, '
    + 'the hand and the mic moving together as one piece.',
  stand:
    'A floor-standing mic stand rises beside the singer, its boom arm bringing the condenser capsule to mouth height the whole shot, '
    + 'the base planted on the floor and the stand never drifting.',
  lavalier:
    'A small lavalier mic sits clipped to the collar with its cable running down the jacket; both hands stay free the whole shot.',
  headset:
    'A slim headset mic frames one cheek with its boom ending just beside the lips; both hands stay free the whole shot.',
};

/**
 * 麦克风档位收口：先把旧的麦克风句整段摘掉，再按档位插一句（幂等，跑两遍不会叠加）。
 * 有 `{story}` 占位符就插在它前面（保持在「人物/场地」之后、「动作」之前），
 * 没有就补在句尾。默认档位与模板原状完全一致（只做了同样的空格清理）。
 */
export function applyMic(prompt: string, mic: StageMic = 'inherit'): string {
  let t = prompt;
  for (const k of Object.keys(MIC_LINES) as (keyof typeof MIC_LINES)[]) {
    t = t.split(MIC_LINES[k]).join(' ');
  }
  if (mic === 'inherit') return t.replace(/\s{2,}/g, ' ').trim();
  const line = MIC_LINES[mic] || '';
  if (!line) return t.replace(/\s{2,}/g, ' ').trim();
  t = t.includes('{story}')
    ? t.replace('{story}', `${line} {story}`)
    : `${t.trim()} ${line}`;
  return t.replace(/\s{2,}/g, ' ').trim();
}

/* ───────────────────────── 乐器（吉他 + 支架麦） ───────────────────────── */

/** 乐器档位：`inherit` 默认（提示词不提，素材自带吉他就保住）；其余三档会把
 *  「吉他 + 落地支架麦」写进去——当年模板里写死的 `guitar and mic stand` 就是这一句，
 *  因为删不掉才改成选项：要自弹自唱才勾，勾了手就不再空着。 */
export type StageInstrument = 'inherit' | 'guitar-stand' | 'guitar' | 'eguitar-stand';

export const STAGE_INSTRUMENTS: { id: StageInstrument; label: string; note: string }[] = [
  {
    id: 'inherit',
    label: '继承参考图（默认）',
    note: '不写任何乐器：素材抱着琴就保住琴，空手就空手，不会凭空长出一把吉他',
  },
  {
    id: 'guitar-stand',
    label: '🎸 木吉他 + 支架麦',
    note: '原版 guitar and mic stand：木吉他挂背带、琴身贴胯，落地支架把电容麦送到嘴高，双手在琴上（自弹自唱）',
  },
  {
    id: 'guitar',
    label: '🎸 木吉他（无麦）',
    note: '只要琴：双手都在琴上，不写麦；适合纯演奏镜或后期配唱',
  },
  {
    id: 'eguitar-stand',
    label: '⚡ 电吉他 + 支架麦',
    note: '电吉他挂背带、琴身贴胯，落地支架麦送到嘴高；音色与外观按电琴走，适合摇滚段落',
  },
];

/** 乐器句（全英文，不带单数人称代词，双人改写后仍成立） */
export const INSTRUMENT_LINES: Record<Exclude<StageInstrument, 'inherit'>, string> = {
  'guitar-stand':
    'A steel-string acoustic guitar hangs from a strap across the chest, its body steady against the hip and the neck angled up, '
    + 'and a floor-standing mic stand brings its capsule to mouth height beside the fretboard.',
  guitar:
    'A steel-string acoustic guitar hangs from a strap across the chest, its body steady against the hip and the neck angled up, '
    + 'both hands working the strings.',
  'eguitar-stand':
    'A solid-body electric guitar hangs from a strap across the chest, its body steady against the hip and the neck angled up, '
    + 'and a floor-standing mic stand brings its capsule to mouth height beside the pickups.',
};

/** 抱着乐器时的手部句：不能再用「保持原来手势」——那只手要按弦，写死原手位会同时要求两件事，
 *  模型折中的结果就是多出一把琴或一只飘着的手。所以乐器档把整句换掉。 */
export const INSTRUMENT_HANDS_LINE =
  'Both hands stay on the instrument in a natural playing grip for the whole shot — the fretting hand on the neck, '
  + 'the other hand on the strings or the pick — the instrument staying against the body, never changing size or shape, never duplicated. '
  + 'Nothing else enters the frame.';

/** 双人版（两人各一把琴） */
export const INSTRUMENT_HANDS_LINE_DUET =
  'Each singer keeps her own hands on her own instrument in a natural playing grip for the whole shot — '
  + 'one hand on the neck, the other on the strings or the pick — each instrument staying with its own player, '
  + 'never swapping, never duplicated. Nothing else enters the frame.';

/**
 * 乐器档位收口：默认档只做清理；选了乐器就
 *  ① 摘掉麦克风形态句（手在琴上，麦只能是支架，由乐器句自带）；
 *  ② 把「保持原手位」的手部句换成「双手在琴上」的演奏句（填过槽的、没填过槽的都处理）。
 * 幂等：同一段提示词跑两遍不会叠加句子。
 */
export function applyInstrument(prompt: string, inst: StageInstrument = 'inherit'): string {
  let t = prompt;
  for (const k of Object.keys(INSTRUMENT_LINES) as (keyof typeof INSTRUMENT_LINES)[]) {
    t = t.split(INSTRUMENT_LINES[k]).join(' ');
  }
  if (inst === 'inherit') {
    // 清干净之后可能留下「… . . …」这种残迹
    return t.replace(/\s{2,}/g, ' ').replace(/\.\s*\./g, '.').trim();
  }
  const line = INSTRUMENT_LINES[inst] || '';
  if (!line) return t.replace(/\s{2,}/g, ' ').trim();
  // ① 麦克风形态句与乐器冲突（除非本来就是支架麦，但句子重复也不好），一律摘掉
  for (const k of Object.keys(MIC_LINES) as (keyof typeof MIC_LINES)[]) {
    t = t.split(MIC_LINES[k]).join(' ');
  }
  // ② 手部句换成演奏版：先换已填充的常量，再把尚未填槽的 {hands} 直接写成演奏句
  t = t.split(DUET_HANDS_LINE).join(INSTRUMENT_HANDS_LINE_DUET);
  t = t.split(HANDS_LINE).join(INSTRUMENT_HANDS_LINE);
  t = t.replace(/\{hands\}/g, INSTRUMENT_HANDS_LINE);
  // ③ 乐器句插在 {story} 前（没有占位符就补在句尾）
  t = t.includes('{story}') ? t.replace('{story}', `${line} {story}`) : `${t.trim()} ${line}`;
  return t.replace(/\s{2,}/g, ' ').trim();
}

/** 舞台画布默认动作类别＝歌手身段（微动作）；
 *  舞蹈律动仍在池里，想拍副歌爆点的那几镜可以在界面上切过去 */
export const STAGE_ACTION_CAT = 'vocal';

/** 表情类别：只管一张脸，与歌手身段同时选中、同镜叠用（两个池各自用时间种子随机，互不重复） */
export const FACE_ACTION_CAT = 'face';

/** 舞台画布可选的模型链：四条都支持「图1 人物 + 图2 舞台 + 音频驱动口型」，差别只在步数与耗时 */
export type StageChain = {
  id: string;
  label: string;
  short: string;
  steps: number;
  /** 同分辨率下的相对耗时系数（pi 链 2/4 步共用 4 步 DWD 适配器的开销，比 Pika6 慢） */
  factor: number;
  note: string;
};

export const STAGE_CHAINS: StageChain[] = [
  {
    id: 'Minimax+H3+bot+Pika6',
    label: 'bot+Pika6 · 6步（默认）',
    short: 'bot+Pika6',
    steps: 6,
    factor: 1.0,
    note: 'fl2va pruned 权重 + Pika Flex LoRA + 6 步 ManualSigmas，VRGDG AudioDrive 锁口型、成片音轨直通原曲。3 秒镜实测 107s，5 秒镜约 184s',
  },
  {
    id: 'Minimax+H3+bot+piH3-DWD4',
    label: 'pi-H3 4步 DWD + Sage（画质优先）',
    short: 'pi 4步',
    steps: 4,
    factor: 0.56,
    note: '4 步 pi-Flow + 4-step DWD 适配器，慢但细节最稳，适合成片；同样带 AudioDrive 口型',
  },
  {
    id: 'Minimax+H3+bot+piH3-DWD2',
    label: 'pi-H3 2步 DWD + Sage（最快，草稿）',
    short: 'pi 2步',
    steps: 2,
    factor: 0.42,
    note: '2 步 pi-Flow + 2-step DWD 适配器，约 4 步的 3/4 耗时，先看运镜和节奏',
  },
  {
    id: 'Minimax+H3+bot',
    label: 'Singularity v2 · 4步（换画风基准）',
    short: 'Singularity',
    steps: 4,
    factor: 0.5,
    note: 'UNET 换成 Minimax-h3_Singularity_ref2va_v2_int8，脸更干净偏偶像感；换脸/换装明显，只作 A/B 对照',
  },
];

export function stageChain(id: string): StageChain {
  return STAGE_CHAINS.find((c) => c.id === id) || STAGE_CHAINS[0]; // 默认链＝bot+Pika6
}

/** 任意工作流 id → 界面上显示的链名（舞台画布读 STAGE_CHAINS，其余画布走这张表） */
export function chainShort(id: string): string {
  const c = STAGE_CHAINS.find((x) => x.id === id);
  if (c) return c.short;
  if (/fl2va_pika6/i.test(id)) return 'fl2va+Pika6';
  if (/FLF\+Pika6/i.test(id)) return 'FLF+Pika6';
  if (/flf_video/i.test(id)) return '首尾帧';
  if (/ref2va/i.test(id)) return 'ref2va';
  return id;
}

/** 单镜预估秒数（与节点内标定同一套公式，px 以 0.6MP 为基准）：
 *  720P（0.92MP）8 秒镜 ≈ pi4 7分12、pi2 5分11、Pika6 5分02、H3 4分58 */
export function stageShotSec(mp: number, chainId: string): number {
  const c = stageChain(chainId);
  const px = Math.max(0.3, Number(mp) || 0.92) / 0.92;
  // 实测基准（本机，1280×720＝0.92MP，单镜约 10 秒）：
  //   Pika6 6 步 513s / pi-H3 4 步 DWD 285s，其余按同比例折算；
  //   像素越多越慢，按 1.2 次方放大。
  return Math.round(513 * Math.pow(px, 1.2) * c.factor);
}

/** 秒 → 「3分57秒」 */
export function fmtSec(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return s >= 60 ? `${Math.floor(s / 60)}分${String(s % 60).padStart(2, '0')}秒` : `${s}秒`;
}

/** 舞台道具池：全部写成「看得见、在动」的现场细节，英文直接进提示词 */
export const STAGE_PROPS: StageProp[] = [
  { id: 'light-sticks', name: '观众荧光棒', en: 'a packed audience behind the front barrier, hundreds of light sticks swaying in time with the beat' },
  { id: 'phone-lights', name: '手机灯海', en: 'a row of phone flashlights lifted in the dark behind the barrier, swinging slowly side to side' },
  { id: 'hands-up', name: '观众举手', en: 'the front rows reaching up with both hands, their arms silhouetted against the stage glow' },
  { id: 'smoke', name: '舞台烟雾', en: 'stage smoke drifting across the deck, thick enough to hold the beams' },
  { id: 'dry-ice', name: '干冰贴地', en: 'dry ice spilling over the stage lip and crawling down the steps into the pit' },
  { id: 'confetti', name: '彩纸雨', en: 'a burst of confetti falling through the light above the stage, turning as it drops' },
  { id: 'streamers', name: '银色飘带', en: 'silver streamers unspooling from the rig and drifting down across the frame' },
  { id: 'pyro', name: '冷焰火', en: 'two pyro fountains firing up from the stage edge, sparks arcing back down' },
  { id: 'laser-fan', name: '激光扇', en: 'a fan of laser lines cutting through the haze above the crowd' },
  { id: 'follow-spots', name: '双追光', en: 'twin follow spots sweeping across the stage, their beams visible in the haze' },
  { id: 'led-wall', name: 'LED 大屏', en: 'the LED wall behind the band pulsing in blocks of colour, its light washing the deck' },
  { id: 'mirror-ball', name: '镜面球', en: 'a mirror ball overhead scattering small points of light across the whole stage' },
  { id: 'drum-riser', name: '鼓台', en: 'the drum riser lit from below, the kit shaking on its stands' },
  { id: 'amp-stack', name: '音箱墙', en: 'a stack of amps glowing at the backline, grilles flexing with the low end' },
  { id: 'cables', name: '线缆', en: 'coils of cable and gaffer tape on the deck, one cable looping across the front' },
  { id: 'setlist', name: '歌单纸', en: 'a setlist taped to the stage floor, one corner lifting in the draft from the monitors' },
  { id: 'monitors', name: '返送音箱', en: 'two monitor wedges at the stage lip, their cones flexing on the low notes' },
  { id: 'glitter', name: '金粉', en: 'glitter drifting slowly in the light above the audience' },
  { id: 'barrier', name: '前排护栏', en: 'the front barrier bowed slightly by the weight of the crowd, hands wrapped over the rail' },
  { id: 'flag', name: '应援旗', en: 'a hand-held banner waving above the crowd, its fabric snapping in the draft' },
];

/** 勾选的元素在每一镜都出现（早先的间隔节流已取消） */
function everyFlag(n: number): boolean[] {
  return Array.from({ length: n }, () => true);
}

/** 道具排布：每镜一件，池内洗牌轮转，相邻两镜不撞同一件 */
export function planStageProps(n: number, seed: number): (StageProp | null)[] {
  const count = Math.max(1, Math.floor(n) || 1);
  const rand = motionRand(seed + 9137);
  const out: (StageProp | null)[] = [];
  let deck: StageProp[] = [];
  let prev = '';
  for (let i = 0; i < count; i++) {
    if (!deck.length) {
      deck = shuffle(STAGE_PROPS, rand);
      if (deck.length > 1 && deck[0].id === prev) [deck[0], deck[1]] = [deck[1], deck[0]];
    }
    const p = deck.shift() as StageProp;
    out.push(p);
    prev = p.id;
  }
  return out;
}

/**
 * 舞台整片节拍：勾上的元素**每镜都有**，两者都可以关掉（复选框不选＝这类元素全程不入镜）。
 * 动作与道具各自走自己的池，一轮内不重复、相邻两镜不撞；关掉任一，就只留另一类。
 */
export function planStageBeats(
  n: number,
  seed: number,
  actionCat = STAGE_ACTION_CAT,
  useActs = true,
  useProps = true,
  mic: StageMic = 'inherit',
): { act: ActionTemplate | null; prop: StageProp | null }[] {
  const count = Math.max(1, Math.floor(n) || 1);
  const actFlags = useActs ? everyFlag(count) : Array.from({ length: count }, () => false);
  const propFlags = useProps ? everyFlag(count) : Array.from({ length: count }, () => false);
  const actPool = useActs ? planStageActions(actFlags.filter(Boolean).length, seed, actionCat, mic) : [];
  const props = useProps ? planStageProps(count, seed) : Array.from({ length: count }, () => null);
  let ai = 0;
  return Array.from({ length: count }, (_, i) => ({
    act: actFlags[i] ? (actPool[ai++] || null) : null,
    prop: props[i] || null,
  }));
}

/** 排 n 镜的动作：一轮内每个动作用一次，相邻两镜不撞招（与场景×动作画布同一套规则） */
export function planStageActions(n: number, seed: number, actionCat = STAGE_ACTION_CAT, mic: StageMic = 'inherit'): ActionTemplate[] {
  const count = Math.max(1, Math.floor(n) || 1);
  const pool = actionsForStage(actionCat, mic);
  if (!pool.length) return [];
  if (pool.length === 1) return Array.from({ length: count }, () => pool[0]);
  const rand = motionRand(seed + 5813);
  const out: ActionTemplate[] = [];
  let prev = '';
  let guard = 0;
  while (out.length < count && guard < count * 4 + 40) {
    guard += 1;
    const deck = shuffle(pool, rand);
    for (const a of deck) {
      if (out.length >= count) break;
      if (a.id === prev) continue;
      out.push(a);
      prev = a.id;
    }
  }
  return out;
}

/** 舞台池：按麦克风档位剔掉演不出来的动作（麦克风不是「手持」时「举麦」动作凭空举一只手）。 */
export function actionsForStage(actionCat = STAGE_ACTION_CAT, mic: StageMic = 'inherit'): ActionTemplate[] {
  const pool = actionsOf(actionCat || STAGE_ACTION_CAT);
  if (mic === 'inherit' || mic === 'handheld') return pool;
  // 支架 / 领夹 / 头戴：手里没有麦可举，含 mic 的动作整条剔掉（schema 里只有「举手举麦」一条）
  return pool.filter((a) => !/\bmic\b|举麦|拿麦|握麦/i.test(`${a.id} ${a.name} ${a.en}`));
}

/** 单镜重抽动作：避开本镜原动作，也尽量避开同片已用过的 */
export function rerollStageAction(
  seed: number,
  usedIds: string[],
  avoidId: string,
  actionCat = STAGE_ACTION_CAT,
  mic: StageMic = 'inherit',
): ActionTemplate | null {
  const pool = actionsForStage(actionCat, mic);
  if (!pool.length) return null;
  const rand = motionRand(seed);
  const fresh = pool.filter((a) => a.id !== avoidId && !usedIds.includes(a.id));
  const cand = fresh.length ? fresh : pool.filter((a) => a.id !== avoidId);
  const use = cand.length ? cand : pool;
  return use[Math.floor(rand() * use.length) % use.length];
}

/** 表情排布：与「歌手身段」用各自独立的时间种子随机（一轮内不重复、相邻两镜不撞），
 *  两个池互不重复，所以同一镜可以同时挂一个身段 + 一个表情。 */
export const planStageFaces = (n: number, seed: number): ActionTemplate[] =>
  planStageActions(n, seed, FACE_ACTION_CAT);

/** 单镜重抽表情：避开本镜原表情与同片已用过的 */
export const rerollStageFace = (seed: number, usedIds: string[], avoidId: string): ActionTemplate | null =>
  rerollStageAction(seed, usedIds, avoidId, FACE_ACTION_CAT);

/** 本镜舞台段落（英文）：一个动作 + 可选表情 + 可选的现场道具；全空就返回空（只靠模板的主唱句） */
export function stageBeatEn(
  act: ActionTemplate | undefined | null,
  prop: StageProp | null,
  face?: ActionTemplate | null,
): string {
  const a = act ? `Action on stage: ${act.en}.` : '';
  const f = face ? `Face on stage: ${face.en}.` : '';
  const p = prop ? `Live detail: ${prop.en}.` : '';
  return `${a}${f}${p}`.trim();
}

/** 舞台收尾的脸部锁定。
 *  H3 对「机位在后方」「回望」这类词极敏感，一句「镜头位于人物后方」就能让她整个转过去——
 *  脸一背对镜头，口型再好也等于没在唱。所以拼完提示词统一在末尾再压一句硬约束，
 *  顺手把旧画布里存的背侧机位文案改成正面/三四侧（老节点数据里的 motion 字符串还带着它）。 */
export function lockFace(tpl: string): string {
  const t = tpl
    .replace(/背后侧方机位/g, '三四侧机位')
    .replace(/机位在台口侧后方/g, '机位在台口侧前方')
    .replace(/framed from behind and slightly to the side/gi, 'framed from a three-quarter angle')
    .replace(/framed from behind the stage lip/gi, 'framed from the front side of the stage lip');
  if (/never the back of her head/i.test(t)) return t;
  return `${t} The camera always stays on the front side of the singer: her face is fully visible to the lens — front, three-quarter or a clean profile at most — never the back of her head, never a full turn away from camera.`;
}

/** 巨物 / 望月 / 融合的舞台里没有观众、没有乐队、没有台口：
 *  这几条依赖人群与乐队的运动会让模型硬画一堵人墙，换成同义的「空场版」。 */
const EMPTY_STAGE_MOVE: Record<string, string> = {
  摇臂横掠: '摇臂从人物一侧缓慢升起并横移到另一侧，扫过整片空场后落到人物身上',
  台口环绕: '镜头沿人物前方的弧线缓缓绕行，把人物与身后的巨构空间串在同一画面里',
  观众推进: '镜头从略低处缓慢向人物推进，前景的空气与浮尘掠过画面',
  前景掠过: '镜头几乎不动，前景的石栏、纱幔或薄雾极缓慢地划过画面',
};

export function emptyStageMotion(m: Motion): Motion {
  const mv = m.label.split(' · ')[1] || '';
  const piece = MOTION_MOVE.find((p) => p.name === mv);
  const swap = EMPTY_STAGE_MOVE[mv];
  if (!piece || !swap) return m;
  return { ...m, text: m.text.replace(piece.text, swap), move: swap };
}

/** 「图2 场地」版的乐队句：单独成常量，方便关掉乐队时整段摘掉（不留半截单数尾巴）。 */
export const BAND_LINE_PLATE =
  'Behind the singer the live band is clearly playing on the same stage: the drummer striking the kit with both arms, '
  + 'the guitarist strumming, bass and keys moving with the tempo, their bodies working while their faces stay soft and angled away from the lens so only the singer reads sharp. ';

/** 「语词造景」版的乐队句：措辞与 PLATE 版不同（站位描述在场景句里），单独一份便于整段摘除。 */
export const BAND_LINE_SCENE =
  'Behind her, further back and slightly darker, the live band is clearly playing on the same stage: '
  + 'the drummer striking the kit with both arms, the guitarist strumming, bass and keys moving with the tempo, '
  + 'their bodies working while their faces stay angled away from the lens so only the singer reads sharp. ';

/** 舞台画布默认提示词（全英文，按 02 §0：中文会被 H3 当台词念出来）。
 *  人物句写死脸，图2 句写死场地；乐队的演奏写进每一镜，避免背景变成静止的布景板。
 *  乐队与大屏可由 applyStageSet 整段摘掉（界面两个复选框）。 */
export const DEFAULT_STAGE_PROMPT =
  'Reference image 1 is the only lead singer here: keep the same face shape, brows, eyes, nose and lips, '
  + 'the face fully visible and turned toward the camera the whole time, never turning its back. '
  + 'Reference image 2 defines the whole venue and is the only environment of this shot: copy its architecture, ceiling, '
  + 'backdrop and LED wall, truss and lighting rig, stage floor, barrier and the audience exactly as they appear, '
  + 'place the singer inside that venue at its own scale and perspective, and never reuse the background, room or setting of Reference image 1. '
  + '{hands} '
  + BAND_LINE_PLATE
  + '{story} '
  + '{motion} '
  + 'One continuous take, a single shot with no cut, the whole action staying inside this frame. '
  + 'Photoreal concert film, hard stage key light with a cool back rim, deep clean blacks, no overlay graphics and no extra elements.';

/** 背景合成模式用的提示词：此时图1 已经是「人物站在用户背景舞台」的合成图，
 *  场地不再靠 ref_image_2（H3 ref2v 不会照抄场景），而是要求模型守住这张合成图里的场地。
 *  ⚠ 这里曾经写死「guitar and mic stand」和「sings live into the mic and plays the guitar」，
 *  背景合成是默认路径，等于每一镜都在给人物塞一把吉他和一个麦架——人物素材本来空手，也会凭空长出来。
 *  现在改成只锁人 + 锁场地，不写任何麦（麦克风交给参考图，提示词里越少提越好）。 */
export const DEFAULT_STAGE_PROMPT_COMP =
  'Reference image 1 is this shot: keep the same singer — the same face, hair, outfit and silhouette — '
  // 场地只锁「这张图里的场地」，不再点名 arena / audience ring / truss：写死具体设施后，
  // 用户传书房、山野、任意舞台时，模型会照文字重画成竞技场，背景图等于白合成（实测）。
  + 'and keep the venue exactly as it is in that image: its architecture, its backdrop, its floor and depth, '
  + 'its light direction and its colour palette all unchanged. '
  + 'Do not replace, redesign or relocate the venue; never turn it into a black studio or an empty backdrop. '
  + BAND_LINE_PLATE
  + '{hands} '
  + 'Weight and head moving with the beat. '
  + '{story} '
  + '{motion} '
  + 'One continuous take, a single shot with no cut, the whole action staying inside this frame. '
  + 'Photoreal concert film, same lighting direction and palette as the reference, deep clean blacks, no overlay graphics and no extra elements.';

/* ───────────────────────── 双人对唱 / 合唱 ───────────────────────── */

/** 双人景别池：两个人并排时不能再进近景（近景必然裁掉一个人），
 *  所以整池压到中全景为主，留两次中景换气、两次全景交代舞台。 */
export const STAGE_DUET_SIZES = ['中景', '中全景', '中全景', '中全景', '中全景', '全景', '全景', '中景'];

/** 双人版手部句：两个人各有一双手，不能再用单数口径（"keep both hands"会被读成一个人两只手）。 */
export const DUET_HANDS_LINE =
  'Each singer keeps her own hands exactly as they are in Reference image 1: the same position, the same gesture, '
  + 'and everything she already holds or stands beside stays in its place. Add nothing to either pair of hands, and nothing new to the frame.';

/** 双人版收尾硬约束：并排关系、不许合体/克隆/第三人。 */
export const DUET_FRAME_LINE =
  'The two singers share this frame for the whole shot: the one on the left and the one on the right, side by side, '
  + 'both facing the lens. Never merge them into one body, never clone, mirror or duplicate either of them, '
  + 'never let one step in front of or replace the other, and never add a third person.';

/** 双人开场句：替换各模板里的「唯一主唱」口径。 */
const DUET_OPEN =
  'Reference image 1 contains the two singers of this shot, standing side by side on the stage: '
  + 'the one on the left and the one on the right, in that left-right order and that spacing. '
  + 'Keep both of them exactly as they appear — each face, hairstyle, outfit and silhouette unchanged — '
  + 'both faces fully visible, clearly lit and turned toward the camera the whole time, neither turning its back. ';

/** 场景×动作画布的双人开场句：图1 是一张两人并排的合影，两人已经站在模板场景里。 */
const DUET_OPEN_SCENE =
  'Reference image 1 contains the two singers of this shot, standing side by side in the setting, '
  + 'the one on the left and the one on the right, in that left-right order and that spacing. '
  + 'Keep both of them exactly as they appear — each face, hairstyle, outfit and silhouette unchanged — '
  + 'both faces fully visible and turned toward the camera the whole time, neither turning its back. ';

/** 场景×动作画布的双人本镜段落：场景照旧一句，动作拆成左右各一条。
 *  ActionTemplate.en 都是无主语的动词流（"starts standing with…"），前面挂主语正好接上。 */
export function sceneBeatDuet(
  settingEn: string, leftEn: string, rightEn: string,
): string {
  return `Setting: ${settingEn}. Action: the singer on the left ${leftEn}; `
    + `at the same time the singer on the right ${rightEn}.`;
}

/** 把任意一版舞台提示词改写成双人版（确定性字符串替换，不猜模型意图）。
 *  覆盖四条现有开场句：默认舞台、背景合成、望月、巨物、场景×动作。没匹配到就只在句尾补一段双人约束。 */
export function applyDuet(prompt: string): string {
  const repAll = (src: string, find: string, to: string) => src.split(find).join(to);
  let t = prompt;
  // 0) 场景×动作画布（DEFAULT_SCENEACT_PROMPT 及同类自定义模板）：
  //    开场句是「图1 里只有一个 person」，人物句是「The person is singing」——这两处不改，
  //    模型会把合影里的两个人当成「一个主体 + 一个多余元素」，直接只画一个人。
  t = t.replace(
    /Reference image 1 is the only (?:person|singer|lead singer)[^.]*\./i,
    DUET_OPEN_SCENE,
  );
  t = t.replace(
    /The person is singing on camera, mouth opening clearly on the lyrics\./gi,
    'Both of them are singing on camera, each mouth opening clearly on the lyrics.',
  );
  t = t.replace(
    /The singer is singing on camera, mouth opening clearly on the lyrics\./gi,
    'Both of them are singing on camera, each mouth opening clearly on the lyrics.',
  );
  // 1) 默认舞台（图2 当场地）
  t = t.replace(
    /Reference image 1 is the only lead singer here: keep the same face shape, brows, eyes, nose and lips, /gi,
    `${DUET_OPEN}`,
  );
  // 2) 背景合成（图1 就是整张成片）
  t = t.replace(
    /Reference image 1 is this shot: keep the same singer — the same face, hair, outfit and silhouette — /gi,
    `${DUET_OPEN}`,
  );
  // 3) 望月 / 巨物（人物已经合进场景图）
  t = t.replace(
    /Reference image 1 is the only singer in this shot, already standing inside the environment shown in it: /gi,
    `${DUET_OPEN}They are already standing inside the environment shown in Reference image 1. `,
  );
  t = t.replace(
    /Reference image 1 is the only singer in this shot: keep the same face shape, brows, eyes, nose and lips, /gi,
    `${DUET_OPEN}`,
  );
  // 4) 单数手部句换成双人版（不管它来自模板还是 lockHands 注入；同一句可能出现两次）
  t = repAll(t, HANDS_LINE, DUET_HANDS_LINE);
  // 4a) 乐器档的演奏手部句同样要换成双人版（两人各一把琴，不能共用手位）
  t = repAll(t, INSTRUMENT_HANDS_LINE, INSTRUMENT_HANDS_LINE_DUET);
  // 4b) 模板里 {hands} 后面直接跟逗号（"{hands}, hair and hem lifting..."），替换后会出现「. ,」
  t = repAll(t, `${DUET_HANDS_LINE},`, DUET_HANDS_LINE);

  // 5) 开场句切走之后，原句还留着半截单数尾巴（"the face fully visible...never turning its back."），
  //    以及巨物那句重复的脸部描述。这几段在双人版里必须整段删掉，否则提示词自相矛盾。
  t = t.replace(/\s*keep the same face shape, brows, eyes, nose and lips,\s*/gi, ' ');
  t = t.replace(/\s*the face fully visible(?: and)?,?\s*(?:clearly lit and )?turned toward the camera the whole time, never turning its back\.\s*/gi, ' ');

  // 6) 其余单数指代统一改成复数（只改会直接导致「一个人」的措辞，不动服装/材质那类中性句）
  const plural: [RegExp, string][] = [
    [/place the singer inside that venue/g, 'place both singers inside that venue'],
    [/Behind the singer the live band/g, 'Behind the singers the live band'],
    [/so only the singer reads sharp/g, 'so only the two singers read sharp'],
    [/the row of stage lights behind her/g, 'the row of stage lights behind them'],
    [/Place her inside that setting as the nearest subject, sharp in the foreground, small against its scale,/g,
      'Place both of them inside that setting as the nearest subjects, sharp in the foreground and small against its scale,'],
    [/her platform and her body in the middle plane/g, 'their platform and their bodies in the middle plane'],
    [/tower far above her head/g, 'tower far above their heads'],
    [/so she reads as small inside a very large space/g, 'so they read as small inside a very large space'],
    [/a bright rim along her shoulders and hair/g, 'a bright rim along each of their shoulders and hair'],
    [/only the camera moves, never redesign her clothes, hair or body/g, 'only the camera moves, never redesign their clothes, hair or bodies'],
    [/correct contact shadow where she meets the ground/g, 'correct contact shadow where each of them meets the ground'],
    [/the environment reading huge behind her/g, 'the environment reading huge behind them'],
    [/Keep her hairstyle, her outfit and her overall silhouette/g, 'Keep their hairstyles, outfits and overall silhouettes'],
    [/never redesign her clothes or hair/g, 'never redesign their clothes or hair'],
    [/the setting rising away behind her through several receding planes/g, 'the setting rising away behind them through several receding planes'],
    [/Her clothing, its colour, its pattern and her jewellery stay exactly as in Reference image 1/g,
      'Their clothing, its colour and pattern, and their jewellery stay exactly as in Reference image 1'],
    // 语词造景模板里的单数站位/乐队句
    [/Place her on that stage as the nearest subject/g, 'Place both of them on that stage as the nearest subjects'],
    [/Behind her, further back and slightly darker, the live band/g, 'Behind both of them, further back and slightly darker, the live band'],
    [/a soft contact shadow under her feet/g, 'a soft contact shadow under each of them'],
    [/with a cool back rim along her shoulders and hair/g, 'with a cool back rim along each of their shoulders and hair'],
  ];
  for (const [re, to] of plural) t = t.replace(re, to);
  // 6b) 背景合成：开场句换成双人后，模板接着的小写 "and keep the venue..." 要抬成新句子
  t = t.replace(/neither turning its back\.\s+and keep the venue/gi, 'neither turning its back. Keep the venue');
  // 6c) 模板里 {hands} 后接小写续写（"…pair of hands. hair, sleeves and hem lifting…"），并成一句
  t = t.replace(/Add nothing to either pair of hands(?:, and nothing new to the frame)?\.\s*(?=[a-z])/g, 'Add nothing to either pair of hands; ');
  t = t.replace(/\s{2,}/g, ' ').trim();
  // 7) lockFace 追加的单数机位句也要改成双人（否则「她的脸」和「两个人」在提示词里打架）
  t = t.replace(
    /The camera always stays on the front side of the singer:[^.]*never a full turn away from camera\./gi,
    'The camera always stays on the front side of both singers: both faces fully visible to the lens — front or three-quarter at most — never the back of either head, never a full turn away from camera.',
  );
  // 8) 巨物模板结尾的「no extra people, no crowd」会把第二个人当多余元素抹掉，改成「只这两位」
  t = t.replace(/no extra people, no crowd, no modern objects\./gi, 'no other people in frame besides these two singers, no crowd, no modern objects.');
  t = t.replace(/no extra people, no crowd\./gi, 'no other people in frame besides these two singers, no crowd.');
  // 8b) 场景×动作模板结尾的「no extra elements」会把第二个人当多余元素抹掉
  t = t.replace(
    /clean frame with no overlay graphics and no extra elements\./gi,
    'clean frame with no overlay graphics, no other people in frame besides these two singers, no extra objects.',
  );
  // 9) 收尾压一句并排约束（放最后，权重最高）。已经收过尾就直接返回，保证本函数可重复调用（幂等）
  if (t.includes('The two singers share this frame for the whole shot')) return t.replace(/\s{2,}/g, ' ').trim();
  return `${t} ${DUET_FRAME_LINE}`;
}

/** 双人本镜段落：左右各分配一个动作，一轮内不撞招；两人共用同一句歌词（对唱也走同一句口型）。 */
export function stageBeatEnDuet(
  left: ActionTemplate | undefined | null,
  right: ActionTemplate | undefined | null,
  prop: StageProp | null,
  face?: ActionTemplate | null,
): string {
  const l = left ? `The singer on the left ${left.en}.` : 'The singer on the left keeps her eyes on the lens and sings the line, shoulders loose.';
  const r = right ? `The singer on the right ${right.en}.` : 'The singer on the right sings the same line a half beat behind her, head easing with the beat.';
  const f = face ? `The face of the singer on the left ${face.en}; the singer on the right holds exactly the same expression on the same beat.` : '';
  const p = prop ? `Live detail: ${prop.en}.` : '';
  return `Both singers open their mouths on the same syllable. ${l} ${r} ${f} ${p}`.trim();
}

/* ───────────────────────── 像素锁景 / 语词造景 ───────────────────────── */

/** 舞台画布「语词造景」时的默认舞台句：不出背景图、不合成，只把舞台写进提示词。 */
export const STAGE_PLAIN_SCENE =
  'a wide live concert stage at night, a long LED wall behind the singer showing abstract bars of light, '
  + 'a steel truss rig overhead carrying a row of moving beam lights, stage haze drifting through the beams, '
  + 'a dark arena audience ring holding light sticks, a glossy black stage floor with a clean reflection';

/** 语词造景模式下「场景句」取哪一句：ref 没有文字可写，落到默认舞台句 */
export const stageSceneTextOf = (mode: string, fallback: string): string =>
  (mode === 'ref' ? STAGE_PLAIN_SCENE : (fallback || STAGE_PLAIN_SCENE));

/* ───────────────────────── 合唱（与对唱区分） ───────────────────────── */

/** 合唱收尾句：并肩同向、同时开口，而不是对唱那样一左一右交替。 */
export const CHORUS_FRAME_LINE =
  'The two singers stand shoulder to shoulder in this frame for the whole shot, both facing front, '
  + 'their shoulders level with each other, both mouths opening at the same time on the same syllable, '
  + 'singing the line together in unison with the same phrasing and the same timing. '
  + 'Never merge them into one body, never clone, mirror or duplicate either of them, '
  + 'never let one turn to face the other, and never add a third person.';

/** 把双人（对唱）提示词再改一版成合唱：句尾的并排约束换成同向同步版。幂等。 */
export function applyChorus(prompt: string): string {
  // 先把可能已存在的两种句尾都剥掉：applyDuet 遇到「已收过尾」会直接返回，
  // 若只剩合唱句尾它会认不出来、再追加一遍对唱句尾，第二次调用就不幂等了。
  const src = prompt.split(CHORUS_FRAME_LINE).join(' ').split(DUET_FRAME_LINE).join(' ');
  let t = applyDuet(src);
  t = t.split(DUET_FRAME_LINE).join(CHORUS_FRAME_LINE);
  t = t.split(CHORUS_FRAME_LINE).join(CHORUS_FRAME_LINE);
  t = t.replace(/Both singers open their mouths on the same syllable\.\s*/gi, '');
  t = t.replace(/\s{2,}/g, ' ').trim();
  if (t.includes('The two singers stand shoulder to shoulder')) return t;
  return (t + ' ' + CHORUS_FRAME_LINE).trim();
}

/** 合唱本镜段落：两人同一套动作、同一拍（对唱是左右各一条） */
export function stageBeatEnChorus(
  act: ActionTemplate | undefined | null,
  prop: StageProp | null,
  face?: ActionTemplate | null,
): string {
  // ActionTemplate.en 是第三人称单数动词流（"closes her eyes…"），所以主语只能挂单数「the singer on the left」；
  // 「两人都做同一套」用后半句「the other does exactly the same thing on the same beat」表达，语法才成立。
  const a = act
    ? `The singer on the left ${act.en}; the singer on the right does exactly the same thing on the same beat.`
    : 'Both singers keep their eyes on the lens and sing the same line together, shoulders loose, bodies moving in the same rhythm.';
  const f = face
    ? `The face of the singer on the left ${face.en}; the singer on the right wears exactly the same expression on the same beat.`
    : '';
  const p = prop ? (`Live detail: ${prop.en}.`) : '';
  return ('Both mouths open on exactly the same syllable at exactly the same moment. ' + a + ' ' + f + ' ' + p).trim();
}


/** 舞台画布·语词造景模板：场地只从 {scene} 来（没有图2），人是近景主体，乐队在身后同一舞台。
 *  和 DEFAULT_STAGE_PROMPT 的差别：把「图2 定义场地」换成「文字定义场地」，其余锁脸/乐队/单镜约束保留；
 *  开场句刻意沿用 「Reference image 1 is the only singer in this shot: …」，
 *  这样 applyDuet 的双人改写规则能直接命中（否则双人版会留下单数尾巴）。 */
export const DEFAULT_STAGE_PROMPT_SCENE =
  'Reference image 1 is the only singer in this shot: keep the same face shape, brows, eyes, nose and lips, '
  + 'the face fully visible and turned toward the camera the whole time, never turning its back. '
  + 'Keep her hairstyle, her outfit and her overall silhouette exactly as in Reference image 1 — '
  + 'only the venue, the light and the camera are new, never redesign her clothes or hair. '
  + 'Reference image 1 was shot against a plain backdrop, so do not copy its background, room or setting. '
  + 'The venue is built from this description and nothing else: {scene} '
  + 'Place her on that stage as the nearest subject, her body filling the lower two thirds of the frame, '
  + 'standing on the stage floor with correct perspective and a soft contact shadow under her feet. '
  + BAND_LINE_SCENE
  + 'The truss rig, the LED wall and the cabinets recede behind her in three clear planes, '
  + 'beams and haze cutting through them, so the stage reads deep instead of a flat painted backdrop. '
  + '{hands} '
  + 'Lighting: one dominant stage key from the front side with a cool back rim along her shoulders and hair, '
  + 'hard shadow edges, deep clean blacks, glints on the glossy floor. '
  + '{story} '
  + '{motion} '
  + 'One continuous take, a single shot with no cut, the whole action staying inside this frame. '
  + 'Photoreal concert film, cinematic grading, no overlay graphics and no extra elements.';

/** 场景×动作画布·像素锁景模板：图1 已经是「人物站在场景空景里」的合成图，
 *  场地不再靠文字，而是要求模型守住这张合成图里的地面、墙体、景深与光。 */
export const DEFAULT_SCENEACT_PROMPT_COMP =
  'Reference image 1 is the only person in this shot, already standing inside the location it shows: '
  + 'keep the same face, hair, outfit and silhouette, '
  + 'and keep the location exactly as it is, its ground, its walls, its depth and its light all unchanged. '
  + 'Do not relocate or redesign the location, never turn it into a plain studio backdrop. '
  + 'Add nothing to the frame that is not already there: no new props, no new people. '
  + 'Keep the hands and everything they already hold exactly as in Reference image 1, no new gestures. '
  + '{story} '
  + '{motion} '
  + 'One continuous take, a single shot with no cut, the whole action staying inside this frame. '
  + 'Photoreal, cinematic grading, same lighting direction and palette as Reference image 1, '
  + 'no zoom, no overlay graphics.';


/* ───────────────────────── 背景乐队 / 大屏 开关 ───────────────────────── */

/** 关掉乐队时替换进去的句子：正向描述空舞台，不写「no band / 无人」这类名词否定（会被模型反向强化）。
 *  刻意不带人称代词，双人版照样成立。 */
export const BARE_STAGE_LINE =
  'The back of the stage stands open and bare: the rig, the floor and the drifting haze. ';

/** 舞台天空/地屏之外的「大屏」各种写法 → 素背景。 */
const MATTE_BACKDROP = 'a matte fabric backdrop behind the stage';

/**
 * 舞台画布的「背景乐队 / 背景大屏」开关：在提示词层面整体摘句，不做否定堆叠。
 * - band=false：三版乐队句（语词造景 / 图2 场地 / 双人改写版）整段换成空舞台句，不留半截单数尾巴；
 * - screen=false：LED 大屏的各种提法（场景句里的长句、"backdrop and LED wall"、"the LED wall"）换成哑光布景。
 * 幂等：已经摘过的提示词再跑一遍只会再换一次同样的词，不会叠加。
 * 注意在 vocalize（双人改写）之前调用，才能命中模板里的原始单数句。
 */
export function applyStageSet(prompt: string, band: boolean, screen: boolean): string {
  let t = prompt;
  if (!band) {
    const variants = [
      BAND_LINE_SCENE,
      BAND_LINE_SCENE.replace('Behind her,', 'Behind both of them,').replace('so only the singer reads sharp', 'so only the two singers read sharp'),
      BAND_LINE_PLATE,
      BAND_LINE_PLATE.replace('Behind the singer', 'Behind the singers').replace('so only the singer reads sharp', 'so only the two singers read sharp'),
    ];
    for (const v of variants) t = t.split(v).join(BARE_STAGE_LINE);
    // 兜底：手改过模板、句子有微小差异的，按「Behind … live band … sharp.」整段摘掉
    t = t.replace(/Behind [^.]*live band[^]*?reads? sharp\.\s*/gi, BARE_STAGE_LINE);
  }
  if (!screen) {
    t = t.replace(
      'a long LED wall behind the singer showing abstract bars of light',
      MATTE_BACKDROP,
    );
    t = t.replace('backdrop and LED wall, truss and lighting rig', 'backdrop, truss and lighting rig');
    t = t.replace(/the LED wall/gi, 'the matte backdrop');
    t = t.replace(/\bLED wall\b/gi, 'matte backdrop');
    t = t.replace(/LED screen/gi, 'matte backdrop');
  }
  return t.replace(/\s{2,}/g, ' ').trim();
}

/* ───────────────────── Pika 导演台 · 人物姿态锁定 / 背景锁定 ───────────────────── */

/** 人物姿态锁定：不重摆身体，也不动参考图里已经拿在手上的东西（手持麦 / 支架 / 吉他）。
 *  只锁姿态与道具，脸和衣服本来就有锁脸句负责，这里不重复。全中文：Pika 导演台默认模板是中文，
 *  中英混排会让模型把英文那半句当成另一段描述。 */
export const POSE_LOCK_LINE =
  '严格保持参考图1里的身体姿态、姿势与站姿不变，包括坐下的姿势或盘腿，'
  + '腰、胯、肩、手臂与双手都停在原位，'
  + '参考图里已经在手上的东西——手持麦克风、麦克风支架、吉他——留在同一只手、同一个角度，'
  + '整镜姿态不变';

/** 背景锁定（兜底句）：模板被手改过、用不上锁景模板时，用这句把场地钉在参考图里的那张背景上。
 *  命中这条时场景句不再注入。 */
export const BG_LOCK_LINE =
  '背景严格照参考图里的那张背景：同一个房间或同一个场地，墙面、地面与台面的材质不变，'
  + '家具与陈设停在原位，光的方向与色温不变，机位不越出这个空间，场地不重建、不改风格';

/** 两个锁定的注入器：幂等（先摘掉旧句再按开关重加），两条都关时原样返回。
 *  原文以句号收尾时用空格连接，否则用逗号——不然会出现「…实拍光照。，严格保持…」这种断裂。 */
export function applyPikaLocks(prompt: string, pose: boolean, bg: boolean): string {
  let t = (prompt || '').split(POSE_LOCK_LINE).join('').split(BG_LOCK_LINE).join('');
  // 摘句会在连接处留下连续逗号（"原文，，"），压成一个再去尾，第二遍才能得到同一结果
  t = t.replace(/[，,]\s*[，,]/g, '，').replace(/\s{2,}/g, ' ').trim();
  t = t.replace(/[，,]\s*$/, '').trim();
  const add: string[] = [];
  if (pose) add.push(POSE_LOCK_LINE);
  if (bg) add.push(BG_LOCK_LINE);
  if (!add.length) return t;
  const sep = /[。.!！?？]$/.test(t) ? ' ' : '，';
  return `${t}${sep}${add.join(sep)}`.replace(/\s{2,}/g, ' ').trim();
}

/* ───────────── Pika 导演台 · 背景锁定（像素锁景模板） ───────────── */

/**
 * 背景锁定专用模板：连进来的背景图和人物已经合成成一张图，那张就是图1，
 * 所以场地只认这一张，不给模型任何「按文字重建舞台」的入口。
 *
 * 为什么不再靠追加一句「背景照参考图」：H3 的 ref2va 只把图当参考对象、没有场景权重，
 * 一句背景约束接在景别与动作的长句后面会被稀释——实测每镜搭出来的舞台材质、空间比例全不一样。
 * 换成模板级锁景（把「场地＝图1」写进开头）之后，背景才稳得住。
 */
export const PIKA_BG_COMP_TEMPLATE =
  '图1中的人物（严格保持参考图的脸型、眉形、眼睛、鼻梁与唇形不变），正在张嘴唱歌，嘴巴随歌词明显开合，'
  + '这一镜的现场就是整张图1：地面、墙体、身后的陈设与它们的材质、空间纵深，全部按图1原样保留，'
  + '光的方向、色温与调色也照图1，不换场地，不把现场改成影棚背景。'
  + '画面里只出现图1已有的东西，不新增家具、道具与人物；手和手里已有的麦克风、支架、吉他保持原样，握持方式与角度不变。'
  + '图1画框边缘之外的空间可以用同样的材质自然延续，除此之外一切照旧。'
  + '{motion}，'
  + '机位始终停在这个空间里，不后拉超出图1的构图范围。'
  + '镜内一个连续长镜头不切换，画面纯净无多余元素，电影级质感，实拍光照。';

/** 锁景时只保留「取景范围」：景别句里那些「身后是完整的街道与建筑」「背景只剩柔和的光斑」
 *  会和背景图打架，模型只能二选一，最后把背景整块重画一遍。全景/大全景一律压到中全景。 */
const SIZE_FRAME: Record<string, string> = {
  大特写: '大特写，额头到下巴占满画面',
  面部特写: '面部特写，脸部占满画面大部分',
  近景: '近景，取景从头顶到锁骨',
  半身中景: '半身中景，取景到胸口以上',
  中景: '中景，取景到腰线以上',
  中全景: '中全景，取景到膝盖以上',
  全景: '中全景，取景到膝盖以上',
  大全景: '中全景，取景到膝盖以上',
};

/** 锁景时的景别池：不放全景/大全景——人物只占画面一小截时，模型必须自己扩背景，锁不住。 */
export const PIKA_BG_LOCK_SIZES = ['近景', '近景', '半身中景', '半身中景', '中景', '半身中景', '面部特写', '中景'];

/** 把一条运镜压成「纯构图 + 机位 + 运动」：环境、材质、光线的描述整段丢掉，场地交给背景图。 */
export function bgLockMotion(m: Motion): Motion {
  const frame = SIZE_FRAME[m.size] || SIZE_FRAME['中景'];
  const rest = [m.angle, m.move].filter(Boolean).join('，');
  return { ...m, text: rest ? `${frame}，${rest}` : frame };
}
