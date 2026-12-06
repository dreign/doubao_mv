/**
 * 🎤 舞台画布引擎（「舞台画布」专用）。
 *
 * 与「场景×动作画布」的区别：
 *  - 背景不再从 180 个模板场景里抽，而是由上游「🎨 背景参考图」节点定死（图2）；
 *  - 没有故事概要，每镜由「运镜 + 一个舞台动作 + 偶尔一件道具」组成；
 *  - 人物永远是图1的脸，站在图2那座舞台上唱，身后乐队一直在演奏。
 *
 * 道具按「隔几镜才有一个」排：默认 2~3 镜一次，绝不连续两镜都有，
 * 这样观众荧光棒、舞台烟雾、冷焰火之类的元素才会成为点缀，而不是每镜都堆满。
 */

import { motionRand, shuffle, MOTION_MOVE, type Motion } from './motion';
import { actionsOf } from './scenact';
import type { ActionTemplate } from './scenact/meta';

export type StageProp = { id: string; name: string; en: string };

/** 舞台画布默认动作类别＝歌手身段（微动作）；
 *  舞蹈律动仍在池里，想拍副歌爆点的那几镜可以在界面上切过去 */
export const STAGE_ACTION_CAT = 'vocal';

/* ───────────── 麦克风档位 ─────────────
 * 关键前提：H3 以合成后的图1 为画面先验。人物素材本身是「手持麦」抠像时，
 * 提示词写「stand mic」也压不住——模型会沿用参考图里的手与麦，结果手里一支、架上一支。
 * 所以这里的 usage 必须写清「素材也得对」，界面直接把它显示出来。 */
export type MicMode = 'none' | 'hand' | 'stand' | 'headset';

export const MIC_MODES: {
  id: MicMode;
  label: string;
  /** 界面上的用法说明（一行） */
  usage: string;
  en: string;
}[] = [
  {
    id: 'none',
    label: '🚫 无（默认）',
    usage: '不指定麦克风：提示词只写「开口唱、双手空着」，手部状态完全交给参考图。素材里手上有麦就保持手持，空手就是空手唱——姿势素材已经定死、不想被提示词改写时用这一档。',
    en: 'The singer sings live on camera, mouth opening clearly on the lyrics; both hands stay empty and open, '
      + 'doing nothing except the gesture described below',
  },
  {
    id: 'hand',
    label: '🎤 手持',
    usage: '手一直握住麦身、离嘴一拳；副歌可以把麦推开一点再拉回。手部动作受麦约束，八个档里最稳，适合快歌、特写、镜头贴脸的段落。',
    en: 'The singer performs live into a handheld mic, mouth opening clearly on the lyrics, '
      + 'one hand wrapped around the body of the mic, the cable falling out of frame, '
      + 'the hand never leaving the mic and the mouth staying close to the grille on every line',
  },
  {
    id: 'stand',
    label: '🎙 支架',
    usage: '直杆落地、麦夹与嘴齐平；人在架前后半步内小幅移动，双手可以空出来做手势。适合抒情慢歌、全景与需要交代全身的镜。素材最好换成「空手或扶架」的人物，否则会手里一支、架上一支。',
    en: 'The singer performs live into a mic locked in a floor stand, the clip holding it at mouth height, '
      + 'both hands free, she leans in to the grille on the held notes and rocks back a half step between lines, '
      + 'the stand staying planted in the same spot for the whole shot and never sliding or tipping',
  },
  {
    id: 'headset',
    label: '🎧 耳麦',
    usage: '细杆麦贴嘴角、双手完全空出来，能做手势、整衣、拨发。代价是脸侧多一根杆，特写要用三分之二侧脸避开发丝；素材必须是「耳麦」或双手下垂的人物。',
    en: 'The singer performs live into a fitted headset mic, the thin boom riding at the corner of the mouth, '
      + 'both hands completely free, the boom never crossing the eyes or the line of the lips',
  },
];

export const micLine = (mode: MicMode = 'none'): string =>
  (MIC_MODES.find((m) => m.id === mode) || MIC_MODES[0]).en;

/** 把 {mic} 占位符换成所选档位（默认「无」＝只写开口唱，手部交给参考图）。
 *  老模板里写死的是「handheld mic」那句，这里一并替掉，兼容没有占位符的旧节点数据。 */
export function applyMic(tpl: string, mode: MicMode = 'none'): string {
  const line = micLine(mode);
  if (tpl.includes('{mic}')) return tpl.replace(/\{mic\}/g, line);
  return tpl
    .replace(/The singer performs live into a handheld mic, mouth opening clearly on the lyrics, weight shifting with the beat\.?/gi, line)
    .replace(/She sings live into a handheld mic, mouth opening clearly on the lyrics, weight and head moving with the beat,?/gi, line);
}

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
    label: 'Pika6 Flex 6步（默认，口型最准）',
    short: 'Pika6',
    steps: 6,
    factor: 1.0,
    note: 'Pika Flex + 6 步 ManualSigmas，写实与口型最稳，6 步是这个 LoRA 的训练调度，不要再加步数',
  },
  {
    id: 'Minimax+H3+bot+piH3-DWD4',
    label: 'pi-H3 4步 DWD + Sage（画质优先）',
    short: 'pi 4步',
    steps: 4,
    factor: 0.56,
    note: '4 步 pi-Flow + 4-step DWD 适配器，慢但细节最稳，适合成片',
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
    label: 'H3 原生 bot 4步（通用）',
    short: 'H3 4步',
    steps: 4,
    factor: 0.5,
    note: '原生 H3 ReferenceToVideo + beta 4 步调度，最快，风格偏原模型',
  },
];

export function stageChain(id: string): StageChain {
  return STAGE_CHAINS.find((c) => c.id === id) || STAGE_CHAINS[0]; // 默认链＝Pika6 6步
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

/** 哪些镜「有」这类元素：每隔 2~3 镜落一个，其余镜留空（first 是第一次落点的下标） */
function spacedFlags(n: number, rand: () => number, first: number): boolean[] {
  const flags = Array.from({ length: n }, () => false);
  let i = first;
  while (i < n && i >= 0) {
    flags[i] = true;
    i += 2 + Math.floor(rand() * 2);
  }
  return flags;
}

/** 道具间隔：2~3 镜一次，且第一件不会出现在镜1（开场先干净地立住人物） */
export function planStageProps(n: number, seed: number): (StageProp | null)[] {
  const count = Math.max(1, Math.floor(n) || 1);
  const rand = motionRand(seed + 9137);
  const flags = spacedFlags(count, rand, 1 + Math.floor(rand() * 2));
  const out: (StageProp | null)[] = Array.from({ length: count }, () => null);
  let deck: StageProp[] = [];
  let di = 0;
  for (let i = 0; i < count; i++) {
    if (!flags[i]) continue;
    if (!deck.length || di >= deck.length) { deck = shuffle(STAGE_PROPS, rand); di = 0; }
    out[i] = deck[di++];
  }
  return out;
}

/**
 * 舞台整片节拍：动作和道具各自「隔 2~3 镜才来一次」，两者都可以关掉（复选框不选＝这类元素全程不入镜）。
 * 两条间隔用不同盐、不同相位，所以会出现「只有动作」「只有道具」「两样都有」「都很干净」四种镜头，
 * 不会每镜都堆满元素。动作仍走舞蹈律动池，一轮内不重复、相邻两镜不撞招。
 */
export function planStageBeats(
  n: number,
  seed: number,
  actionCat = STAGE_ACTION_CAT,
  useActs = true,
  useProps = true,
  micMode: MicMode = 'none',
): { act: ActionTemplate | null; prop: StageProp | null }[] {
  const count = Math.max(1, Math.floor(n) || 1);
  const actRand = motionRand(seed + 4409);
  const propRand = motionRand(seed + 9137);
  const actFlags = useActs ? spacedFlags(count, actRand, 0) : Array.from({ length: count }, () => false);
  const propFlags = useProps ? spacedFlags(count, propRand, 1 + Math.floor(propRand() * 2)) : Array.from({ length: count }, () => false);
  const actPool = useActs ? planStageActions(actFlags.filter(Boolean).length, seed, actionCat, micMode) : [];
  const props = useProps ? planStageProps(count, seed) : Array.from({ length: count }, () => null);
  let ai = 0;
  return Array.from({ length: count }, (_, i) => ({
    act: actFlags[i] ? (actPool[ai++] || null) : null,
    prop: props[i] || null,
  }));
}

/** 排 n 镜的动作：一轮内每个动作用一次，相邻两镜不撞招（与场景×动作画布同一套规则） */
export function planStageActions(n: number, seed: number, actionCat = STAGE_ACTION_CAT, micMode: MicMode = 'none'): ActionTemplate[] {
  const count = Math.max(1, Math.floor(n) || 1);
  const pool = actionsForStage(actionCat, micMode);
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

/** 舞台池：把依赖麦架的动作按档位剔掉（麦克风不是「支架」时「扶麦架」根本演不出来） */
export function actionsForStage(actionCat = STAGE_ACTION_CAT, micMode: MicMode = 'none'): ActionTemplate[] {
  const pool = actionsOf(actionCat || STAGE_ACTION_CAT);
  return micMode === 'stand' ? pool : pool.filter((a) => !a.needsMic);
}

/** 单镜重抽动作：避开本镜原动作，也尽量避开同片已用过的 */
export function rerollStageAction(
  seed: number,
  usedIds: string[],
  avoidId: string,
  actionCat = STAGE_ACTION_CAT,
  micMode: MicMode = 'none',
): ActionTemplate | null {
  const pool = actionsForStage(actionCat, micMode);
  if (!pool.length) return null;
  const rand = motionRand(seed);
  const fresh = pool.filter((a) => a.id !== avoidId && !usedIds.includes(a.id));
  const cand = fresh.length ? fresh : pool.filter((a) => a.id !== avoidId);
  const use = cand.length ? cand : pool;
  return use[Math.floor(rand() * use.length) % use.length];
}

/** 本镜舞台段落（英文）：一个动作 + 可选的现场道具；两样都没有就返回空（提示词里只靠模板的主唱句） */
export function stageBeatEn(act: ActionTemplate | undefined | null, prop: StageProp | null): string {
  const a = act ? `Action on stage: ${act.en}.` : '';
  const p = prop ? `Live detail: ${prop.en}.` : '';
  return `${a}${p}`.trim();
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

/** 舞台画布默认提示词（全英文，按 02 §0：中文会被 H3 当台词念出来）。
 *  人物句写死脸，图2 句写死场地；乐队的演奏写进每一镜，避免背景变成静止的布景板。 */
export const DEFAULT_STAGE_PROMPT =
  'Reference image 1 is the only lead singer here: keep the same face shape, brows, eyes, nose and lips, '
  + 'the face fully visible and turned toward the camera the whole time, never turning its back. '
  + 'Reference image 2 defines the whole venue and is the only environment of this shot: copy its architecture, ceiling, '
  + 'backdrop and LED wall, truss and lighting rig, stage floor, barrier and the audience exactly as they appear, '
  + 'place the singer inside that venue at its own scale and perspective, and never reuse the background, room or setting of Reference image 1. '
  + '{mic}. '
  + 'Behind the singer the live band is clearly playing on the same stage: the drummer striking the kit with both arms, '
  + 'the guitarist strumming, bass and keys moving with the tempo, their bodies working while their faces stay soft and angled away from the lens so only the singer reads sharp. '
  + '{story} '
  + '{motion} '
  + 'One continuous take, a single shot with no cut, the whole action staying inside this frame. '
  + 'Photoreal concert film, hard stage key light with a cool back rim, deep clean blacks, no overlay graphics and no extra elements.';

/** 背景合成模式用的提示词：此时图1 已经是「人物站在用户背景舞台」的合成图，
 *  场地不再靠 ref_image_2（H3 ref2v 不会照抄场景），而是要求模型守住这张合成图里的场地。
 *  ⚠ 这里曾经写死「guitar and mic stand」和「sings live into the mic and plays the guitar」，
 *  背景合成是默认路径，等于每一镜都在给人物塞一把吉他和一个麦架——人物素材本来空手，也会凭空长出来。
 *  现在改成只锁人 + 锁场地，麦由 {mic} 档位决定。 */
export const DEFAULT_STAGE_PROMPT_COMP =
  'Reference image 1 is this shot: keep the same singer — the same face, hair, outfit and silhouette — '
  + 'and keep the venue exactly as it is: the arena architecture, the audience ring with light sticks, '
  + 'the truss and the row of stage lights behind her, and the glossy stage floor. '
  + 'Do not replace, redesign or relocate the venue; never turn it into a black studio or an empty backdrop. '
  + 'Add nothing to the frame that is not already in Reference image 1. '
  + '{mic}. '
  + 'Weight and head moving with the beat, stage haze drifting, the crowd lights twinkling. '
  + '{story} '
  + '{motion} '
  + 'One continuous take, a single shot with no cut, the whole action staying inside this frame. '
  + 'Photoreal concert film, same lighting direction and palette as the reference, deep clean blacks, no overlay graphics and no extra elements.';
