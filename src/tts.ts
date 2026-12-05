/** Breeze-TTS-2 口播配音：音色库 + 固定 seed 生成器
 *
 *  本地工作流 `Breeze-TTS2 声音设计.json`（节点 #2 = BreezeTTS2VoiceDesign，节点 #4 = SaveAudioMP3）。
 *  该节点没有「音色枚举 / 语速数值」这类参数——音色、性别、语速、情绪全部靠一段中文
 *  `instruction` 自然语言描述（`text` 与 `instruction` 语言必须一致），所以这里的「音色库」
 *  是一组打磨好的 instruction 片段，组合成最终 instruction 后随 seed 一起写死，保证同稿同声。
 */
import { api } from './api';
import type { Asset } from './types';

export const TTS_WORKFLOW = 'Breeze-TTS2 声音设计';

export type VoiceGender = 'female' | 'male';

export interface VoicePreset {
  id: string;
  name: string;
  gender: VoiceGender;
  /** 拼进 instruction 的音色描述 */
  desc: string;
  tag: string;
}

export const VOICES: VoicePreset[] = [
  { id: 'f_warm', name: '温柔叙事女声', gender: 'female', desc: '温暖柔和的年轻女声，气声细腻，像在耳边讲故事', tag: '治愈' },
  { id: 'f_bright', name: '清亮少女音', gender: 'female', desc: '清亮干净的少女声线，音调偏高，尾音轻快上扬', tag: '元气' },
  { id: 'f_mature', name: '知性成熟女声', gender: 'female', desc: '成熟知性的女声，中低音区厚实，咬字讲究、停顿从容', tag: '专业' },
  { id: 'f_anchor', name: '新闻播报女声', gender: 'female', desc: '标准普通话新闻播报女声，字正腔圆，节奏均匀有力', tag: '播报' },
  { id: 'f_husky', name: '慵懒沙哑女声', gender: 'female', desc: '略带沙哑的慵懒女声，气息松弛，语气随性', tag: '氛围' },
  { id: 'f_cute', name: '甜糯娃娃音', gender: 'female', desc: '甜糯的少女娃娃音，语调软，句尾带轻微撒娇感', tag: '可爱' },
  {
    id: 'f_sell', name: '活力带货女声', gender: 'female',
    desc: '二十多岁的年轻女声，明亮有穿透力，语速偏快，重音干脆、尾音上扬，带直播带货的推介感和一点催促感，情绪饱满但不油腻，吐字清楚',
    tag: '带货',
  },
  { id: 'm_deep', name: '低沉磁性男声', gender: 'male', desc: '低沉磁性的成年男声，胸腔共鸣强，语速沉稳', tag: '质感' },
  { id: 'm_young', name: '少年清朗音', gender: 'male', desc: '清朗的少年男声，音色干净明亮，语气轻快', tag: '少年' },
  { id: 'm_anchor', name: '稳重播音男声', gender: 'male', desc: '稳重厚实的播音男声，字正腔圆，权威感强', tag: '播报' },
  { id: 'm_story', name: '沙哑故事男声', gender: 'male', desc: '略带沙哑的故事讲述男声，低音柔和，尾音带气', tag: '叙事' },
  { id: 'm_lively', name: '活力口播男声', gender: 'male', desc: '活力十足的口播男声，语速偏快，重音清楚有煽动感', tag: '带货' },
  { id: 'm_elder', name: '苍老长者音', gender: 'male', desc: '苍老的长者男声，嗓音沙哑、语速缓慢，句间留白多', tag: '角色' },
];

export type VoiceSpeed = 'slow' | 'normal' | 'fast';
export const SPEEDS: { id: VoiceSpeed; name: string; desc: string; hint: string }[] = [
  { id: 'slow', name: '慢', desc: '语速偏慢，句间停顿明显', hint: '适合情绪铺垫 / 纪录片旁白' },
  { id: 'normal', name: '正常', desc: '语速适中，自然交流的节奏', hint: '默认，适合大多数口播' },
  { id: 'fast', name: '快', desc: '语速偏快，句子连读、几乎不停顿', hint: '适合抖音快节奏信息流' },
];

export type VoiceEmotion = 'calm' | 'warm' | 'excited' | 'suspense' | 'sad' | 'happy';
export const EMOTIONS: { id: VoiceEmotion; name: string; desc: string }[] = [
  { id: 'calm', name: '平静', desc: '情绪克制，平铺直叙' },
  { id: 'warm', name: '亲切', desc: '像跟朋友聊天，带笑意' },
  { id: 'excited', name: '激动', desc: '情绪外放，重音明显、带推高' },
  { id: 'suspense', name: '悬疑', desc: '压低声音，气声多，句中留悬念' },
  { id: 'sad', name: '悲伤', desc: '语气低沉，句尾下沉' },
  { id: 'happy', name: '欢快', desc: '语调上扬，轻快雀跃' },
];

export const DEFAULT_VO_TEXT = `（在这里粘贴你的口播稿，一行一句更自然）
大家好，今天想跟你聊一个很多人忽略的细节。
它不花钱，却能让你的片子质感直接上一个档。
看完这条，你就可以马上试一次。

支持行内发声标记：[笑] [叹气] (laugh) (sigh)`;

/** 组合成一段中文 instruction：音色 + 情绪 + 语速 + 口播约束 */
export function buildInstruction(voiceId: string, emotion: VoiceEmotion, speed: VoiceSpeed) {
  const v = VOICES.find((x) => x.id === voiceId) || VOICES[0];
  const e = EMOTIONS.find((x) => x.id === emotion) || EMOTIONS[0];
  const s = SPEEDS.find((x) => x.id === speed) || SPEEDS[1];
  return `${v.desc}，情绪${e.name}，${s.desc}，吐字清晰自然，适合中文口播讲解。`;
}

/** 时间戳种子（同一秒内多次调用也不会撞） */
export function freshVoiceSeed() {
  return Number(String(Date.now()).slice(-9)) + Math.floor(Math.random() * 999);
}

export interface SpeakResult {
  asset: Asset;
  duration: number;
  elapsed: number;
  runId: string;
  instruction: string;
}

/** 跑一次 Breeze-TTS-2：提交 → 轮询 → 探测时长 → 返回可直接当 audio 素材用的 asset */
export async function speak(opts: {
  text: string;
  instruction: string;
  seed: number;
  maxNewTokens?: number;
  cfgScale?: number;
  tag?: string;
  onStage?: (stage: string, progress: number, elapsed: number) => void;
}): Promise<SpeakResult> {
  const text = String(opts.text || '').trim();
  if (!text) throw new Error('口播稿是空的');
  const tag = (opts.tag || 'vo').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16) || 'vo';
  const outputName = `vo_${tag}`;
  const startedAt = Date.now();
  const elapsed = () => Math.round((Date.now() - startedAt) / 1000);

  const { runId } = await api.runWorkflow({
    workflowId: TTS_WORKFLOW,
    outputName,
    patch: {
      // #2 BreezeTTS2VoiceDesign：文本 / 音色描述 / 采样参数 / 固定 seed
      '2': {
        text,
        instruction: opts.instruction,
        cfg_scale: Number(opts.cfgScale) || 4.0,
        // 口播稿越长越吃 token，按字数兜底（1 个汉字约 3~4 token）
        max_new_tokens: Math.min(3000, Math.max(1200, Math.round(text.length * 4.5) + 400)),
        temperature: 0.9,
        top_k: 50,
        top_p: 1.0,
        repetition_penalty: 1.1,
        seed: Math.floor(opts.seed) || 42,
      },
      // #4 SaveAudioMP3：产物前缀决定落盘目录，文件名仍由本项目统一改名
      '4': { filename_prefix: `breeze2/${outputName}` },
    },
  });

  opts.onStage?.('已提交，排队/加载模型…', 0.05, 0);
  const deadline = Date.now() + 20 * 60 * 1000;
  let run: Awaited<ReturnType<typeof api.workflowRun>> | null = null;
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  while (Date.now() < deadline) {
    await sleep(2000);
    try { run = await api.workflowRun(runId); } catch { continue; }
    if (run.status === 'done') break;
    if (run.status === 'error') throw new Error(run.error || 'TTS 生成失败');
    opts.onStage?.(run.stage || '生成中…', Number(run.progress) || 0.3, elapsed());
  }
  if (!run || run.status !== 'done') throw new Error('配音生成超时（20 分钟）');

  const file = run.result?.primary;
  if (!file) throw new Error('配音完成但没有输出文件');
  opts.onStage?.('读取音频时长…', 0.95, elapsed());
  const probe = await api.probe(file.url);
  return {
    asset: { name: file.name, path: probe.file, url: file.url },
    duration: probe.duration || 0,
    elapsed: elapsed(),
    runId,
    instruction: opts.instruction,
  };
}
