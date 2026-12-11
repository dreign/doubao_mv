import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Handle, Position, useNodeId, useReactFlow } from '@xyflow/react';
import { api, pollJob } from '../api';
import { useCanvas, missingAssets, songTitleFromAsset, type WfNodeConfig } from '../store';
import type { Shot, WorkflowNodeInfo, WorkflowParam, WorkflowRun } from '../types';
import { SCENE_PRESETS, matchScenePreset, pickRandomScene, scenePromptText } from '../scenes';
import {
  buildMotions, fillTemplate, DEFAULT_BOT_PROMPT, upgradeSingClause,
  MOTION_STYLES, MOTION_ENERGY, MOTION_COMBOS, STYLE_SIZES,
  MOTION_ANGLE, STAGE_CAMERAS,
  type Motion, type MotionStyle,
} from '../motion';
import {
  expandStory, fillStoryTemplate, DEFAULT_STORY_PROMPT, upgradeStoryTemplate,
} from '../story';
import {
  planStoryboard, planTableStory, fillStoryboardPrompt, upgradeStoryboardTemplate, DEFAULT_STORYBOARD_PROMPT,
} from '../storyboard';
import { parseShotTable } from '../storytable';
import {
  planSceneActions, rerollPair, pairEnText, DEFAULT_SCENEACT_PROMPT, sceneMotion, fillSceneActPrompt, freshSeed,
  fitMotionConstraints, duetRightFor,
  SCENE_TEMPLATES, ACTION_TEMPLATES, SCENE_ACTION_COMBOS, SCENE_CATEGORIES, ACTION_CATEGORIES,
  scenesOf, actionsOf, countScenes, countActions,
  type SceneActionPair, type ActionTemplate,
} from '../scenact';
import { runShotWithRetry } from '../retry';
import {
  VIDEO_STYLES, planVideoStyles, styleById, applyStyle, stripStyle,
} from '../videostyle';
import {
  DEFAULT_STAGE_PROMPT_WANGYUE, buildWangyueBackdrop, buildWangyueSceneAvoid, WANGYUE_SCENES,
} from '../wangyue';
import {
  DEFAULT_STAGE_PROMPT_JUWU, buildJuwuSceneAvoid, JUWU_SCENES, JUWU_NEGATIVE,
} from '../juwu';
import { buildFusionSceneAvoid, FUSION_LINES, FUSION_NEGATIVE } from '../fusion';
import {
  speak, VOICES, SPEEDS, EMOTIONS, DEFAULT_VO_TEXT, buildInstruction, freshVoiceSeed,
  type VoiceGender, type VoiceSpeed, type VoiceEmotion,
} from '../tts';
import {
  planVoiceShots, voiceMotionFor, DEFAULT_VOICE_PROMPT, DEFAULT_VOICE_PROMPT_PRODUCT, DEFAULT_VOICE_PROMPT_SCENE,
  planVoiceScenes, voSceneEn, VOICE_PRODUCT_BEAT, VOICE_SCENE_WANGYUE, WANGYUE_LINE_COUNT,
  VO_KIND_CN, type VoKind, type VoKindMode, type VoScene,
} from '../voiceover';
import {
  DEFAULT_STAGE_PROMPT, DEFAULT_STAGE_PROMPT_COMP, STAGE_PROPS, STAGE_ACTION_CAT, STAGE_CHAINS, stageChain, chainShort, stageShotSec, fmtSec,
  STAGE_MICS, applyMic, type StageMic, STAGE_INSTRUMENTS, applyInstrument, type StageInstrument,
  planStageActions, planStageBeats, rerollStageAction, stageBeatEn, emptyStageMotion,
  STAGE_DUET_SIZES, stageBeatEnDuet, applyDuet, sceneBeatDuet,
  stageBeatEnChorus, applyChorus, STAGE_PLAIN_SCENE, stageSceneTextOf,
  DEFAULT_STAGE_PROMPT_SCENE, DEFAULT_SCENEACT_PROMPT_COMP, applyStageSet,
  planStageFaces, rerollStageFace, FACE_ACTION_CAT,
  lockFace, lockHands, type StageProp,
  applyPikaLocks, POSE_LOCK_LINE, BG_LOCK_LINE,
  PIKA_BG_COMP_TEMPLATE, PIKA_BG_LOCK_SIZES, bgLockMotion,
} from '../stagecanvas';

/** 关掉背景大屏时，「LED 大屏」这件现场道具会把屏幕又塞回画面：
 *  这一镜改抽池里另一件，而不是把道具留空（每镜都有道具的规则才成立）。 */
const STAGE_PROPS_NO_SCREEN = STAGE_PROPS.filter((p) => p.id !== 'led-wall');
function swapNoScreen<T extends { prop?: StageProp | null }>(b: T, i: number, screen: boolean): T {
  if (screen || b.prop?.id !== 'led-wall') return b;
  const pool = STAGE_PROPS_NO_SCREEN;
  return { ...b, prop: pool.length ? pool[(i * 7 + 3) % pool.length] : null };
}

const SECTION_COLOR: Record<string, string> = {
  intro: '#94a3b8', verse: '#60a5fa', prechorus: '#a78bfa',
  chorus: '#f472b6', bridge: '#fbbf24', outro: '#34d399',
};

const RES_PRESETS = [
  { label: '横 864×480', w: 864, h: 480 },
  { label: '横 736×416', w: 736, h: 416 },
  { label: '横 608×352', w: 608, h: 352 },
  { label: '竖 480×864', w: 480, h: 864 },
  { label: '竖 544×960', w: 544, h: 960 },
  { label: '竖 608×1080', w: 608, h: 1080 },
];

/**
 * 片名跟随 MP3：默认空；上传/切换歌曲后自动填成文件名（去扩展名）。
 * 用户一旦手填就不再覆盖；把手填内容清空则恢复自动跟随。
 * 两个「片名」入口（导演台 / 拼接成片）共用，避免各写一套规则。
 */
function useAutoTitle(nodeId: string | null, saved: unknown, savedEdited: unknown) {
  const song = songTitleFromAsset(useCanvas((s) => s.assets.audio));
  const [title, setTitle] = useState(String(saved ?? ''));
  const [edited, setEdited] = useState(savedEdited === true);

  useEffect(() => {
    if (edited || title === song) return;
    setTitle(song);
    if (nodeId) useCanvas.getState().setNodeData(nodeId, { title: song, titleEdited: false });
  }, [song, edited, title, nodeId]);

  const onChange = (v: string) => {
    const nextEdited = v.trim() !== '';
    setTitle(v);
    setEdited(nextEdited);
    if (nodeId) useCanvas.getState().setNodeData(nodeId, { title: v, titleEdited: nextEdited });
  };

  return { title, onChange };
}

/** 宽高收敛到 256–2048 并对齐到 32 的倍数（ComfyUI H3 节点 width/height 步长=32）。 */
function clampDim(n: number, fallback: number): number {
  const base = Number.isFinite(n) && n > 0 ? n : fallback;
  const aligned = Math.round(Math.max(256, Math.min(2048, base)) / 32) * 32;
  return Math.max(256, Math.min(2048, aligned));
}

/** 把任务结果里的相对路径（如 outputs/xxx.mp4）转成可播放的 /media URL；
 *  兼容历史数据里可能残留的相对路径。 */
export function mediaUrl(p?: string): string {
  if (!p) return '';
  if (/^https?:\/\//i.test(p) || p.startsWith('/')) return p;
  const rel = p.replace(/\\/g, '/').replace(/^\/+/, '');
  return rel.startsWith('media/') ? '/' + rel : '/media/' + rel;
}

/**
 * 横竖 / 分辨率选择器。首帧图与镜头共用同一组尺寸（params.width/height），
 * 因为首帧图就是 i2v 的第一帧，尺寸必须和视频一致。
 * 非紧凑模式额外提供自由宽高输入，不再局限于预设下拉。
 */
export function OrientationPicker({ compact = false }: { compact?: boolean }) {
  const params = useCanvas((s) => s.params);
  const setSize = useCanvas((s) => s.setSize);
  const [notice, setNotice] = useState('');
  const [wText, setWText] = useState(String(params.width));
  const [hText, setHText] = useState(String(params.height));
  const isPortrait = params.height > params.width;
  const value = `${params.width}x${params.height}`;
  const isPreset = RES_PRESETS.some((p) => `${p.w}x${p.h}` === value);

  useEffect(() => {
    setWText(String(params.width));
    setHText(String(params.height));
  }, [params.width, params.height]);

  const apply = (w: number, h: number) => {
    const invalidated = setSize(w, h);
    setNotice(invalidated ? '尺寸已切换：旧首帧图已作废，请重新生成' : '');
  };

  const commitCustom = () => {
    const w = clampDim(Number(wText), params.width);
    const h = clampDim(Number(hText), params.height);
    if (w !== params.width || h !== params.height) apply(w, h);
    setWText(String(w));
    setHText(String(h));
  };

  const dimInputProps = {
    className: 'dim-input nodrag', type: 'number' as const, min: 256, max: 2048,
    onBlur: commitCustom,
    onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === 'Enter') e.currentTarget.blur();
    },
  };

  return (
    <div className="orient-picker">
      <div className="orient-row">
        <button type="button"
          className={`orient-btn ${!isPortrait ? 'active' : ''}`}
          onClick={() => apply(864, 480)}>▭ 横屏 16:9</button>
        <button type="button"
          className={`orient-btn ${isPortrait ? 'active' : ''}`}
          onClick={() => apply(480, 864)}>▯ 竖屏 9:16</button>
      </div>
      {!compact && (
        <>
          <div className="row gap8 mt8">
            <select value={isPreset ? value : 'custom'} onChange={(e) => {
              if (e.target.value === 'custom') return;
              const p = RES_PRESETS.find((x) => `${x.w}x${x.h}` === e.target.value);
              if (p) apply(p.w, p.h);
            }}>
              {RES_PRESETS.map((p) => <option key={p.label} value={`${p.w}x${p.h}`}>{p.label}</option>)}
              {!isPreset && <option value="custom">自定义 {params.width}×{params.height}</option>}
            </select>
            <span className="muted tiny-text">{params.width}×{params.height}</span>
          </div>
          <div className="row gap8 mt8 dim-input-row"
            title="自定义视频宽高，输入值自动对齐到 32 的倍数（H3 节点步长）">
            <span className="muted tiny-text" style={{ whiteSpace: 'nowrap' }}>视频宽高</span>
            <input {...dimInputProps} value={wText} aria-label="视频宽度"
              onChange={(e) => setWText(e.target.value)} />
            <span className="muted tiny-text">×</span>
            <input {...dimInputProps} value={hText} aria-label="视频高度"
              onChange={(e) => setHText(e.target.value)} />
            <button className="btn tiny ghost" onClick={commitCustom}>应用</button>
          </div>
        </>
      )}
      {notice && <div className="mode-hint mt8">{notice}</div>}
    </div>
  );
}

function NodeShell({ label, icon, children, accent = '#60a5fa', width }: {
  label: string; icon: string; children: React.ReactNode; accent?: string; width?: number;
}) {
  const id = useNodeId();
  const removeNodes = useCanvas((s) => s.removeNodes);
  return (
    <div className="node-card" style={{ borderTopColor: accent, ...(width ? { width } : null) }}>
      <div className="node-head">
        <span className="node-icon">{icon}</span>
        <span className="node-title">{label}</span>
        {id && (
          <button type="button" className="node-del nodrag nopan" title="删除此节点（选中后按 Delete 也可删除）"
            aria-label="删除节点"
            onClick={(e) => { e.stopPropagation(); removeNodes([id]); }}>✕</button>
        )}
      </div>
      <div className="node-body">{children}</div>
    </div>
  );
}

/** 鼠标悬停看大图：预览用 portal 挂到 body，
 *  绕开 React Flow 节点的缩放 transform 与 overflow 裁剪，怎么缩放画布都不会被切掉。 */
function HoverZoom({ src, alt, caption, children }: {
  src?: string; alt?: string; caption?: string; children: React.ReactNode;
}) {
  const [pos, setPos] = useState<{ x: number; y: number; flip: boolean; up: boolean } | null>(null);
  if (!src) return <>{children}</>;
  const MAXW = 620, MAXH = 560, GAP = 24;
  const track = (e: React.MouseEvent) => setPos({
    x: e.clientX,
    y: e.clientY,
    flip: e.clientX + GAP + MAXW > window.innerWidth,
    up: e.clientY + GAP + MAXH > window.innerHeight,
  });
  return (
    <span className="hz-wrap"
      onMouseEnter={track} onMouseMove={track} onMouseLeave={() => setPos(null)}>
      {children}
      {pos && createPortal(
        <div className="hz-card" style={{
          left: pos.flip ? undefined : pos.x + GAP,
          right: pos.flip ? window.innerWidth - pos.x + GAP : undefined,
          top: pos.up ? undefined : pos.y + 12,
          bottom: pos.up ? window.innerHeight - pos.y + 12 : undefined,
        }}>
          <img src={src} alt={alt || ''} />
          {caption ? <div className="hz-cap" title={caption}>{caption}</div> : null}
        </div>, document.body)}
    </span>
  );
}

function useUpload(kind: 'image' | 'audio' | 'lyrics') {
  const setAsset = useCanvas((s) => s.setAsset);
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const accept = kind === 'image' ? 'image/*' : kind === 'audio' ? 'audio/*' : '.lrc,.txt,text/plain';

  const onFile = async (file?: File) => {
    if (!file) return;
    setBusy(true); setError('');
    try {
      const asset = await api.upload(kind, file);
      setAsset(kind, asset);
    } catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  };

  return { inputRef, onFile, busy, error, accept };
}

export function ImageNode() {
  const asset = useCanvas((s) => s.assets.image);
  const previewSize = useCanvas((s) => s.params.imagePreviewSize);
  const setParam = useCanvas((s) => s.setParam);
  const { inputRef, onFile, busy, error, accept } = useUpload('image');
  return (
    <NodeShell label="人物参考图" icon="🖼" accent="#60a5fa">
      <Handle type="source" position={Position.Right} id="out" />
      <input ref={inputRef} type="file" accept={accept} hidden onChange={(e) => onFile(e.target.files?.[0])} />
      {asset ? (
        <>
          {/* object-fit: contain：默认完整显示整张图，不裁切；滑块只改变显示区域大小 */}
          <div className="asset-preview" style={{ height: previewSize }} title="点击滑块可调节显示大小；悬停看大图">
            <HoverZoom src={asset.url} alt="参考图" caption={asset.name}>
              <img src={asset.url} alt="参考图" />
            </HoverZoom>
          </div>
          <div className="row gap8 mt8 nodrag">
            <span className="muted tiny-text" style={{ whiteSpace: 'nowrap' }}>大小</span>
            <input className="size-slider nodrag" type="range" min={96} max={360} step={4}
              value={previewSize} title={`预览高度 ${previewSize}px`}
              onChange={(e) => setParam('imagePreviewSize', Number(e.target.value))} />
            <button className="btn tiny ghost" title="恢复默认大小（完整显示全图）"
              onClick={() => setParam('imagePreviewSize', 180)}>重置</button>
          </div>
          <div className="row gap8 mt8">
            <div className="asset-name" style={{ flex: 1 }} title={asset.name}>{asset.name}</div>
            <button className="btn tiny" onClick={() => inputRef.current?.click()}>更换</button>
          </div>
        </>
      ) : (
        <button className={`dropzone ${busy ? 'busy' : ''}`} onClick={() => inputRef.current?.click()}>
          <span className="drop-icon">＋</span>
          <span>{busy ? '上传中…' : '点击上传参考图'}</span>
          <small>清晰正脸 / 半身照</small>
        </button>
      )}
      {!asset && <div className="asset-hint mt8">未就绪 · 点击上传参考图</div>}
      {error && <div className="err">{error}</div>}
    </NodeShell>
  );
}

/** 双人导演台专用的人物参考图节点：一张图一个节点，连线进双人导演台后
 *  按连线顺序自动编号为图1 / 图2（先连的算图1），分镜时按编号交替取用。 */
export function RefImageNode() {
  const nodeId = useNodeId();
  const nodeData = useCanvas((s) => (nodeId ? s.nodes.find((n: any) => n.id === nodeId)?.data : undefined));
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const image = String(nodeData?.image || '');
  const imageName = String(nodeData?.imageName || '');

  const onFile = async (file?: File) => {
    if (!file || !nodeId) return;
    setBusy(true); setError('');
    try {
      const a = await api.upload('image', file);
      useCanvas.getState().setNodeData(nodeId, { image: a.path, imageName: file.name });
    } catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  };
  const clear = () => {
    if (nodeId) useCanvas.getState().setNodeData(nodeId, { image: '', imageName: '' });
  };

  return (
    <NodeShell label={String(nodeData?.label || '👤 人物参考图')} icon="👤" accent="#f9a8d4" width={252}>
      <Handle type="source" position={Position.Right} id="out" />
      <input ref={inputRef} type="file" accept="image/*" hidden
        onChange={(e) => { onFile(e.target.files?.[0]); e.currentTarget.value = ''; }} />
      {image ? (
        <>
          <div className="asset-preview" style={{ height: 170 }} title="悬停看大图">
            <HoverZoom src={mediaUrl(image)} alt="人物参考图" caption={imageName}>
              <img src={mediaUrl(image)} alt="人物参考图" />
            </HoverZoom>
          </div>
          <div className="row gap8 mt8">
            <div className="asset-name" style={{ flex: 1 }} title={imageName}>{imageName}</div>
            <button className="btn tiny" onClick={() => inputRef.current?.click()}>更换</button>
            <button className="btn tiny ghost" onClick={clear}>清除</button>
          </div>
        </>
      ) : (
        <button className={`dropzone ${busy ? 'busy' : ''}`} onClick={() => inputRef.current?.click()}>
          <span className="drop-icon">＋</span>
          <span>{busy ? '上传中…' : '点击上传人物图'}</span>
          <small>清晰正脸 / 半身照</small>
        </button>
      )}
      <div className="muted tiny-text mt8">连到「👥 双人bot导演台」：先连的算图1，后连的算图2</div>
      {error && <div className="err">{error}</div>}
    </NodeShell>
  );
}

/** 动作参考视频节点：动作迁移画布专用。只迁移动作，不取用它的人物/背景。 */
export function VideoRefNode() {
  const nodeId = useNodeId();
  const nodeData = useCanvas((s) => (nodeId ? s.nodes.find((n: any) => n.id === nodeId)?.data : undefined));
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const video = String(nodeData?.video || '');
  const videoName = String(nodeData?.videoName || '');

  const onFile = async (file?: File) => {
    if (!file || !nodeId) return;
    setBusy(true); setError('');
    try {
      const a = await api.upload('video', file);
      useCanvas.getState().setNodeData(nodeId, { video: a.path, videoName: file.name });
    } catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  };
  const clear = () => {
    if (nodeId) useCanvas.getState().setNodeData(nodeId, { video: '', videoName: '' });
  };

  return (
    <NodeShell label={String(nodeData?.label || '🎞 动作参考视频')} icon="🎞" accent="#38bdf8" width={268}>
      <Handle type="source" position={Position.Right} id="out" />
      <input ref={inputRef} type="file" accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm" hidden
        onChange={(e) => { onFile(e.target.files?.[0]); e.currentTarget.value = ''; }} />
      {video ? (
        <>
          <video src={mediaUrl(video)} controls playsInline preload="metadata"
            style={{ width: '100%', maxHeight: 180, background: '#000', borderRadius: 8 }} />
          <div className="row gap8 mt8">
            <div className="asset-name" style={{ flex: 1 }} title={videoName}>{videoName}</div>
            <button className="btn tiny" onClick={() => inputRef.current?.click()}>更换</button>
            <button className="btn tiny ghost" onClick={clear}>清除</button>
          </div>
        </>
      ) : (
        <button className={`dropzone ${busy ? 'busy' : ''}`} onClick={() => inputRef.current?.click()}>
          <span className="drop-icon">＋</span>
          <span>{busy ? '上传中…' : '点击上传动作参考视频'}</span>
          <small>mp4 / mov / webm，只取动作</small>
        </button>
      )}
      <div className="muted tiny-text mt8">连到「🧩 动作迁移画布」；人物身份与背景仍取「👤 人物参考图」</div>
      {error && <div className="err">{error}</div>}
    </NodeShell>
  );
}

export function AudioNode() {
  const asset = useCanvas((s) => s.assets.audio);
  const analysis = useCanvas((s) => s.analysis);
  const { inputRef, onFile, busy, error, accept } = useUpload('audio');
  return (
    <NodeShell label="歌曲 MP3" icon="🎵" accent="#34d399">
      <Handle type="source" position={Position.Right} id="out" />
      <input ref={inputRef} type="file" accept={accept} hidden onChange={(e) => onFile(e.target.files?.[0])} />
      {asset ? (
        <>
          <div className="asset-row">
            <div className="file-icon">♪</div>
            <div className="asset-meta">
              <div className="asset-name" title={asset.name}>{asset.name}</div>
              <div className="muted">{analysis ? `时长 ${analysis.duration.toFixed(1)}s` : '等待分析'}</div>
            </div>
            <button className="btn tiny" onClick={() => inputRef.current?.click()}>换</button>
          </div>
          <audio className="audio-player nodrag nowheel" controls preload="metadata" src={asset.url} />
          <div className="muted tiny-text mt8">可直接试听；成片会用这首原曲的完整音轨替换生成音频。</div>
        </>
      ) : (
        <button className={`dropzone ${busy ? 'busy' : ''}`} onClick={() => inputRef.current?.click()}>
          <span className="drop-icon">＋</span>
          <span>{busy ? '上传中…' : '点击上传歌曲'}</span>
          <small>MP3 / WAV</small>
        </button>
      )}
      {!asset && <div className="asset-hint mt8">未就绪 · 点击上传歌曲文件</div>}
      {error && <div className="err">{error}</div>}
    </NodeShell>
  );
}

/** 口播稿节点：多行文本 → Breeze-TTS-2 音色库 + 固定 seed → 可预览 MP3 → 当成画布音频喂给场景画布 */
export function VoiceoverNode() {
  const nodeId = useNodeId();
  const nodeData = useCanvas((s) => (nodeId ? s.nodes.find((n: any) => n.id === nodeId)?.data : undefined)) as any;
  const asset = useCanvas((s) => s.assets.audio);
  const setAsset = useCanvas((s) => s.setAsset);

  const [text, setText] = useState(String(nodeData?.voiceText ?? DEFAULT_VO_TEXT));
  const [voiceId, setVoiceId] = useState(String(nodeData?.voiceId ?? 'f_warm'));
  const [speed, setSpeed] = useState<VoiceSpeed>((['slow', 'normal', 'fast'] as VoiceSpeed[]).includes(nodeData?.voiceSpeed) ? nodeData.voiceSpeed : 'normal');
  const [emotion, setEmotion] = useState<VoiceEmotion>(EMOTIONS.some((e) => e.id === nodeData?.voiceEmotion) ? nodeData.voiceEmotion : 'calm');
  const [seed, setSeed] = useState(Number(nodeData?.voiceSeed) || freshVoiceSeed());
  const [lockSeed, setLockSeed] = useState(nodeData?.voiceSeedLock !== false);
  const [gender, setGender] = useState<'all' | VoiceGender>('all');
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState('');
  const [err, setErr] = useState('');
  const [dur, setDur] = useState(0);
  const [instruction, setInstruction] = useState(String(nodeData?.voiceInstruction ?? ''));

  const persist = (patch: Record<string, unknown>) => {
    if (nodeId) useCanvas.getState().setNodeData(nodeId, patch);
  };
  const voice = VOICES.find((v) => v.id === voiceId) || VOICES[0];
  const ins = buildInstruction(voiceId, emotion, speed);
  const chars = text.replace(/\s/g, '').length;

  // 画布上已有音频（比如上一次生成的）→ 读一次时长
  useEffect(() => {
    const p = asset?.path;
    if (!p) { setDur(0); return; }
    let alive = true;
    api.probe(p).then((d) => { if (alive) setDur(d.duration || 0); }).catch(() => {});
    return () => { alive = false; };
  }, [asset?.path]);

  const onSpeak = async () => {
    setBusy(true); setErr(''); setStage('提交中…');
    try {
      const finalSeed = lockSeed ? seed : freshVoiceSeed();
      if (!lockSeed) { setSeed(finalSeed); persist({ voiceSeed: finalSeed }); }
      const r = await speak({
        text, instruction: ins, seed: finalSeed, tag: voice.id,
        onStage: (s, p, el) => setStage(`${s}${el ? ` · ${el}s` : ''}`),
      });
      setAsset('audio', r.asset);
      setDur(r.duration);
      setInstruction(ins);
      persist({
        voiceText: text, voiceId, voiceSpeed: speed, voiceEmotion: emotion,
        voiceSeed: finalSeed, voiceSeedLock: lockSeed, voiceInstruction: ins,
        voiceFile: r.asset.path, voiceSeconds: r.duration, voiceElapsed: r.elapsed,
      });
      setStage(`完成 · 用时 ${r.elapsed}s`);
    } catch (e: any) {
      setErr(e.message || String(e));
      setStage('');
    } finally { setBusy(false); }
  };

  const list = VOICES.filter((v) => gender === 'all' || v.gender === gender);
  const est = Math.max(25, Math.round(chars * 0.6 + 20));

  return (
    <NodeShell label="🎙 口播稿（Breeze-TTS-2）" icon="🎙" accent="#a78bfa" width={420}>
      <Handle type="source" position={Position.Right} id="out" />
      <div className="muted tiny-text">多行口播稿 · 一行一句更自然</div>
      <textarea className="nodrag nowheel vo-text" rows={7} value={text} spellCheck={false}
        placeholder="在这里写口播稿…"
        onChange={(e) => { setText(e.target.value); persist({ voiceText: e.target.value }); }} />
      <div className="row gap8" style={{ justifyContent: 'space-between' }}>
        <span className="muted tiny-text">{chars} 字 · 预计 {Math.round(chars / 5)}s 音长 · 生成约 {est}s</span>
        <button className="btn tiny ghost" onClick={() => {
          const t = DEFAULT_VO_TEXT; setText(t); persist({ voiceText: t });
        }}>重置稿</button>
      </div>

      <div className="row gap8 mt8">
        <select className="bot-select nodrag" value={gender} title="按性别筛选音色"
          onChange={(e) => setGender(e.target.value as any)}>
          <option value="all">全部音色</option>
          <option value="female">女声</option>
          <option value="male">男声</option>
        </select>
        <select className="bot-select nodrag" value={voiceId} title="Breeze-TTS-2 音色（靠 instruction 描述，无枚举）"
          onChange={(e) => { setVoiceId(e.target.value); persist({ voiceId: e.target.value }); }}>
          {list.map((v) => <option key={v.id} value={v.id}>{v.gender === 'female' ? '♀' : '♂'} {v.name} · {v.tag}</option>)}
        </select>
      </div>

      <div className="row gap8 mt8">
        <select className="bot-select nodrag" value={speed} title="语速（映射成 instruction 描述）"
          onChange={(e) => { setSpeed(e.target.value as VoiceSpeed); persist({ voiceSpeed: e.target.value }); }}>
          {SPEEDS.map((s) => <option key={s.id} value={s.id}>语速 {s.name} · {s.hint}</option>)}
        </select>
        <select className="bot-select nodrag" value={emotion} title="情绪"
          onChange={(e) => { setEmotion(e.target.value as VoiceEmotion); persist({ voiceEmotion: e.target.value }); }}>
          {EMOTIONS.map((s) => <option key={s.id} value={s.id}>情绪 {s.name}</option>)}
        </select>
      </div>

      <div className="row gap8 mt8 nodrag">
        <span className="muted tiny-text" style={{ whiteSpace: 'nowrap' }}>seed</span>
        <input className="nodrag" type="number" value={seed} style={{ width: 118 }}
          onChange={(e) => { const v = Number(e.target.value) || 0; setSeed(v); persist({ voiceSeed: v }); }} />
        <button className="btn tiny" title="换一个时间戳种子（音色会重掷）"
          onClick={() => { const v = freshVoiceSeed(); setSeed(v); persist({ voiceSeed: v }); }}>🎲</button>
        <label className="bot-check" style={{ marginTop: 0 }} title="勾选＝固定 seed，同一稿同音色可复现">
          <input type="checkbox" checked={lockSeed} onChange={(e) => { setLockSeed(e.target.checked); persist({ voiceSeedLock: e.target.checked }); }} />
          固定 seed
        </label>
        <button className="btn tiny primary" onClick={onSpeak} disabled={busy || !chars}>
          {busy ? '生成中…' : '🔊 生成配音'}
        </button>
      </div>

      <div className="muted tiny-text mt8" title={ins}>instruction：{ins}</div>
      {stage && <div className={`muted tiny-text ${busy ? 'blink' : ''}`}>{stage}</div>}
      {err && <div className="err">{err}</div>}

      {asset ? (
        <>
          <div className="asset-row">
            <div className="file-icon">🎙</div>
            <div className="asset-meta">
              <div className="asset-name" title={asset.path}>{asset.name}</div>
              <div className="muted">{dur ? `口播 ${dur.toFixed(2)}s · ${(voice.gender === 'female' ? '女' : '男')}声 ${voice.name}` : '读取时长中…'}</div>
            </div>
            <button className="btn tiny" onClick={() => setAsset('audio', null)} title="清掉画布音频">✕</button>
          </div>
          <audio className="audio-player nodrag nowheel" controls preload="metadata" src={asset.url} />
          <div className="muted tiny-text mt8">这条 MP3 已挂到画布音频：口播镜头按它的时长拆分镜，人物的口型跟着这段配音走。</div>
        </>
      ) : (
        <div className="asset-hint mt8">未生成 · 写完稿点「生成配音」</div>
      )}
      {instruction && instruction !== ins && <div className="muted tiny-text mt4">上次生效：{instruction}</div>}
    </NodeShell>
  );
}

export function LyricsNode() {
  const asset = useCanvas((s) => s.assets.lyrics);
  const setAsset = useCanvas((s) => s.setAsset);
  const useLyrics = useCanvas((s) => s.params.useLyrics);
  const setParam = useCanvas((s) => s.setParam);
  const hasAnalysis = useCanvas((s) => !!s.analysis);
  const { inputRef, onFile, busy, error, accept } = useUpload('lyrics');
  const [pasteMode, setPasteMode] = useState(false);
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false); // 粘贴内容改动后尚未落盘
  const lastSavedRef = useRef('');
  const timerRef = useRef<number | null>(null);

  // 输入即自动保存（防抖 700ms），避免"歌词看着填好了、却没点保存按钮"
  const scheduleSave = (value: string) => {
    setText(value);
    if (!value.trim()) return;
    setDirty(true);
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(async () => {
      if (value === lastSavedRef.current) { setDirty(false); return; }
      setSaving(true);
      try {
        const saved = await api.saveText('lyrics', value);
        setAsset('lyrics', saved);
        lastSavedRef.current = value;
      } catch { /* 保留 dirty，继续显示未保存 */ }
      finally { setSaving(false); setDirty(false); }
    }, 700);
  };

  const savePaste = async () => {
    if (!text.trim()) return;
    if (timerRef.current) window.clearTimeout(timerRef.current);
    setSaving(true);
    try {
      const saved = await api.saveText('lyrics', text);
      setAsset('lyrics', saved);
      lastSavedRef.current = text;
      setDirty(false);
    } catch (e: any) { alert(e.message); }
    finally { setSaving(false); }
  };

  return (
    <NodeShell label="歌词 LRC / TXT" icon="📝" accent="#fbbf24">
      <Handle type="source" position={Position.Right} id="out" />
      <label className="lyrics-toggle" title="关闭后不解析歌词、分镜不带台词、成片不烧字幕">
        <input type="checkbox" checked={useLyrics}
          onChange={(e) => setParam('useLyrics', e.target.checked)} />
        <span className="switch-track"><span className="switch-thumb" /></span>
        <span className="switch-label">使用歌词 <small>{useLyrics ? '已开启' : '已关闭'}</small></span>
      </label>
      <div className="row gap8 mt8">
        <button className="btn tiny" onClick={() => inputRef.current?.click()}>上传文件</button>
        <button className="btn tiny ghost" onClick={() => setPasteMode((v) => !v)}>粘贴歌词</button>
      </div>
      <input ref={inputRef} type="file" accept={accept} hidden onChange={(e) => onFile(e.target.files?.[0])} />
      {!useLyrics && (
        <div className="mode-hint mt8">
          歌词已关闭：即使已上传也不会用于分镜和字幕。{hasAnalysis ? '已有分镜仍带歌词，请重新分析。' : ''}
        </div>
      )}
      {pasteMode && (
        <div className="paste-box">
          <textarea value={text} onChange={(e) => scheduleSave(e.target.value)}
            placeholder={'[00:05.20]第一句歌词\n[00:10.80]第二句歌词'} rows={5} />
          <div className="muted tiny-text mt8">
            {saving ? '正在保存…' : dirty ? '即将自动保存…' : text ? '已自动保存' : '输入后自动保存；带时间戳会自动按行配时'}
          </div>
          <button className="btn tiny" onClick={savePaste} disabled={saving || !text.trim()}>立即保存</button>
        </div>
      )}
      {asset ? (
        <div className="asset-row mt8">
          <div className="file-icon">文</div>
          <div className="asset-meta"><div className="asset-name">{asset.name}</div><div className="muted">已就绪</div></div>
          <span className="badge ok">✓</span>
        </div>
      ) : (
        <div className="asset-hint mt8">歌词为可选项 · 不填也能出 MV（按节拍 + 主题场景生成画面，无字幕）</div>
      )}
      {busy && <div className="muted mt8">上传中…</div>}
      {error && <div className="err">{error}</div>}
    </NodeShell>
  );
}

export function AnalyzeNode() {
  const assets = useCanvas((s) => s.assets);
  const params = useCanvas((s) => s.params);
  const setParam = useCanvas((s) => s.setParam);
  const setAnalysis = useCanvas((s) => s.setAnalysis);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const analysis = useCanvas((s) => s.analysis);
  /** 场景默认随机：首次进入且场景为空时抽一个预设。ref 防 StrictMode 二次执行；用户清空后不再自动填。 */
  const sceneInitRef = useRef(false);
  useEffect(() => {
    if (sceneInitRef.current) return;
    sceneInitRef.current = true;
    if (!params.scene) setParam('scene', pickRandomScene());
  }, []);

  const run = async () => {
    // 歌词可选：只要有歌曲就能分析；无歌词时按节拍 + 主题场景生成分镜
    const missing = missingAssets(assets, ['audio']);
    if (missing) { setError(missing); return; }
    setBusy(true); setError('');
    try {
      const result = await api.analyze({
        image: assets.image?.path || null,
        audio: assets.audio!.path,
        lyrics: params.useLyrics ? (assets.lyrics?.path || null) : null,
        duration: 0, // 强制整首歌曲时长
        maxShots: params.maxShots,
        shotSeconds: 5,
        scene: params.scene,
        useLyrics: params.useLyrics,
        seed: params.seed,
      });
      setAnalysis(result);
      setParam('duration', result.songDuration || result.duration); // 时长自动 = 歌曲时长
    } catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  };

  const counts = React.useMemo(() => {
    const c: Record<string, number> = {};
    analysis?.shots.forEach((s) => { c[s.section] = (c[s.section] || 0) + 1; });
    return c;
  }, [analysis]);

  return (
    <NodeShell label="节拍与歌词分析" icon="🎛" accent="#a78bfa">
      <Handle type="target" position={Position.Left} id="image" style={{ top: 28 }} />
      <Handle type="target" position={Position.Left} id="audio" style={{ top: 58 }} />
      <Handle type="target" position={Position.Left} id="lyrics" style={{ top: 88 }} />
      <Handle type="source" position={Position.Right} id="out" />
      <div className="scene-presets">
        <span className="muted tiny-text">场景预设</span>
        <button className="bot-chip" title="每次随机抽一个场景" onClick={() => setParam('scene', pickRandomScene())}>🎲 随机</button>
        {SCENE_PRESETS.map((p) => (
          <button key={p.id} className={`bot-chip${matchScenePreset(params.scene)?.id === p.id ? ' on' : ''}`}
            title={p.desc} onClick={() => setParam('scene', p.desc)}>{p.name}</button>
        ))}
      </div>
      <label className="scene-field">
        <span>主题场景 <small>（可选，每行一个场景）</small></span>
        <textarea rows={3} value={params.scene}
          placeholder={'点上方预设一键填入，或自己写（每行一个场景）\n例：现代舞台，聚光灯，乐队背景\n雨夜天桥，霓虹，孤独'}
          onChange={(e) => setParam('scene', e.target.value)} />
        <small>每行可写环境、人物、镜头氛围；多场景时一组连续镜头共用一个场景。</small>
      </label>
      <div className="asset-status mt8">
        <span className={`astat ${assets.image ? 'ok' : 'no'}`}>{assets.image ? '✓' : '✕'} 参考图</span>
        <span className={`astat ${assets.audio ? 'ok' : 'no'}`}>{assets.audio ? '✓' : '✕'} 歌曲</span>
        <span className={`astat ${!params.useLyrics ? 'no' : assets.lyrics ? 'ok' : 'opt'}`}>
          {!params.useLyrics ? '⊘' : assets.lyrics ? '✓' : '○'} 歌词{!params.useLyrics ? '（已关闭）' : assets.lyrics ? '' : '（选填）'}
        </span>
      </div>
      <button className="btn primary wide mt8" onClick={run} disabled={busy}>
        {busy ? '分析中…' : params.useLyrics ? '分析节拍 / 自动配时' : '分析节拍（不含歌词）'}
      </button>
      {analysis ? (
        <div className="analysis-summary">
          <div className="stat"><b>{analysis.duration.toFixed(1)}s</b><span>时长</span></div>
          <div className="stat"><b>{analysis.shots.length}</b><span>镜头</span></div>
          <div className="stat"><b>{analysis.onsets}</b><span>节拍点</span></div>
          <div className="section-bars">
            {Object.entries(counts).map(([k, v]) => (
              <span key={k} className="section-pill" style={{ background: SECTION_COLOR[k] || '#94a3b8' }}>
                {k} ×{v}
              </span>
            ))}
          </div>
          {analysis.sceneEn && (
            <div className="muted tiny-text">场景英文：<b>{analysis.sceneEn}</b>（已写入每镜提示词）</div>
          )}
          {!!analysis.sceneGroups?.length && (
            <div className="scene-groups">
              {analysis.sceneGroups.map((g) => (
                <div key={g.group} className="scene-group-row">
                  <b>场景 {g.group}</b>
                  <span>{g.scene} → {g.sceneEn}</span>
                  <span className="muted">镜头 {g.shots.length ? `#${g.shots[0]}–#${g.shots[g.shots.length - 1]}` : '—'}</span>
                </div>
              ))}
            </div>
          )}
          <div className="muted tiny-text">分镜已生成（成片时长 = 歌曲 {analysis.duration.toFixed(1)}s），去「分镜台」逐镜改提示词。</div>
        </div>
      ) : <div className="muted mt8">上传素材后点击分析，自动完成卡点分镜。</div>}
      {error && <div className="err">{error}</div>}
    </NodeShell>
  );
}

/** 视频提示词里变化句的固定标记：重排变化时只替换这一段，不动场景/音景 */
const VIDEO_VARIATION_RE = /Variation for this shot in the same scene:[\s\S]*?(?=overall_soundscape:)/;
/** 首帧图提示词里变化句的标记：到场景描述或静态摄影描述之前 */
const FRAME_VARIATION_RE = /Variation for this shot in the same scene:[\s\S]*?(?=Setting and environment:|Still frame)/;

function replaceVariation(prompt: string, variation: string, re: RegExp): string {
  if (!variation) return prompt;
  if (re.test(prompt)) return prompt.replace(re, variation + ' ');
  return prompt.trimEnd() + ' ' + variation; // 手动改过提示词、标记丢失时追加
}

export function StoryboardNode() {
  const shots = useCanvas((s) => s.shots);
  const setShots = useCanvas((s) => s.setShots);
  const updateShot = useCanvas((s) => s.updateShot);
  const selectedShot = useCanvas((s) => s.selectedShot);
  const setSelectedShot = useCanvas((s) => s.setSelectedShot);

  const addShot = () => {
    const last = shots[shots.length - 1];
    const start = last ? last.end : 0;
    const shot: Shot = {
      id: `manual-${Date.now()}`, index: shots.length + 1,
      start, end: start + 5.17, frames: 124, section: 'verse', lyric: '',
      prompt: '<Picture 1> is the performer. Cinematic close-up, natural continuous motion.',
      framePrompt: '<Picture 1> is the performer. Cinematic close-up, still frame, sharp focus.',
    };
    setShots([...shots, shot]);
  };

  const removeShot = (index: number) => {
    setShots(shots.filter((s) => s.index !== index).map((s, i) => ({ ...s, index: i + 1 })));
  };

  /** 在同一场景组内把每镜的变化整体右移一位，重新分配机位/光线/运镜/动作。
   *  场景与人物身份不变；视频提示词与首帧图提示词各自替换对应的变化句。 */
  const reRollVariations = () => {
    const groups = new Map<number, number[]>();
    shots.forEach((s, i) => {
      const g = s.sceneGroup || 0;
      groups.set(g, [...(groups.get(g) || []), i]);
    });
    const next = [...shots];
    groups.forEach((idxs) => {
      if (idxs.length < 2) return;
      const vals = idxs.map((i) => ({
        variation: shots[i].variation,
        frameVariation: shots[i].frameVariation,
        variationLabel: shots[i].variationLabel,
      }));
      if (vals.some((v) => !v.variation)) return;
      const shifted = [vals[vals.length - 1], ...vals.slice(0, -1)];
      idxs.forEach((i, k) => {
        const v = shifted[k];
        next[i] = {
          ...next[i],
          variation: v.variation,
          frameVariation: v.frameVariation,
          variationLabel: v.variationLabel,
          prompt: replaceVariation(next[i].prompt, v.variation || '', VIDEO_VARIATION_RE),
          ...(next[i].framePrompt
            ? { framePrompt: replaceVariation(next[i].framePrompt!, v.frameVariation || '', FRAME_VARIATION_RE) }
            : {}),
        };
      });
    });
    setShots(next);
  };

  return (
    <NodeShell label="分镜台 · 可编辑" icon="🎬" accent="#f472b6">
      <Handle type="target" position={Position.Left} id="in" />
      <Handle type="source" position={Position.Right} id="out" />
      {shots.length === 0 ? (
        <div className="muted">等待分析结果。每镜 5 秒左右，提示词可直接改。</div>
      ) : (
        <>
          <div className="row gap8 mt8" style={{ flexWrap: 'wrap' }}>
            <button className="btn tiny ghost" disabled={!shots.some((s) => s.variation)}
              title="在同一场景组内重新分配每镜的景别/光线/运镜/动作，场景和人物身份不变"
              onClick={reRollVariations}>🎲 重排镜头变化</button>
            <span className="muted tiny-text">首帧图/视频提示词分开写 · 镜内不切镜头</span>
          </div>
          <div className="shot-list">
            {shots.map((s) => (
              <div key={s.id} className={`shot-card ${selectedShot === s.index ? 'active' : ''}`}
                onClick={() => setSelectedShot(s.index)}>
                <div className="shot-head">
                  <span className="shot-no">#{String(s.index).padStart(2, '0')}</span>
                  <span className="badge" style={{ background: SECTION_COLOR[s.section] || '#94a3b8' }}>{s.section}</span>
                  <span className="muted tiny-text">{s.start.toFixed(1)}–{s.end.toFixed(1)}s</span>
                  <button className="icon-btn" title="删除" onClick={(e) => { e.stopPropagation(); removeShot(s.index); }}>×</button>
                </div>
                {s.scene && (
                  <div className="shot-scene" title={s.sceneEn || s.scene}>
                    场景 {s.sceneGroup}：{s.scene} → {s.sceneEn}
                  </div>
                )}
                {s.variationLabel && (
                  <div className="shot-variation" title={s.variation || ''}>
                    变化：{s.variationLabel}
                  </div>
                )}
                <div className="shot-lyric">{s.lyric || '（无歌词）'}</div>
                <label className="prompt-label" title="只用于 H3 Image 生成的首帧图：静态定格，无运镜、无音景">
                  🖼 首帧图提示词
                </label>
                <textarea rows={3} value={s.framePrompt ?? s.prompt}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => updateShot(s.index, { framePrompt: e.target.value })} />
                <label className="prompt-label" title="只用于 H3 视频生成：含机位运镜、音景与镜内不切镜头约束">
                  🎞 视频提示词
                </label>
                <textarea rows={3} value={s.prompt}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => updateShot(s.index, { prompt: e.target.value })} />
                <div className="shot-foot">
                  <label>帧数</label>
                  <input type="number" step={17} value={s.frames}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => updateShot(s.index, { frames: Number(e.target.value) })} />
                  <span className="muted tiny-text">≈{(s.frames / 24).toFixed(1)}s</span>
                </div>
              </div>
            ))}
          </div>
          <button className="btn tiny wide mt8" onClick={addShot}>＋ 手动加一镜</button>
        </>
      )}
    </NodeShell>
  );
}

export function KeyframeNode() {
  const nodeId = useNodeId();
  const nodeData = useCanvas((s) => (nodeId ? s.nodes.find((n: any) => n.id === nodeId)?.data : undefined));
  const assets = useCanvas((s) => s.assets);
  const params = useCanvas((s) => s.params);
  const shots = useCanvas((s) => s.shots);
  const keyframes = useCanvas((s) => s.keyframes);
  const keyframeSize = useCanvas((s) => s.keyframeSize);
  const kfJobId = useCanvas((s) => s.keyframeJobId);
  const kfJob = useCanvas((s) => (s.keyframeJobId ? s.jobs[s.keyframeJobId] : undefined));
  const setKeyframeJob = useCanvas((s) => s.setKeyframeJob);
  const setKeyframes = useCanvas((s) => s.setKeyframes);
  const setJob = useCanvas((s) => s.setJob);
  const setParam = useCanvas((s) => s.setParam);
  const setKeyframeSizeMode = useCanvas((s) => s.setKeyframeSizeMode);
  const setKeyframeSize = useCanvas((s) => s.setKeyframeSize);
  const [error, setError] = useState('');
  const [kfWText, setKfWText] = useState(String(params.keyframeWidth));
  const [kfHText, setKfHText] = useState(String(params.keyframeHeight));

  useEffect(() => {
    setKfWText(String(params.keyframeWidth));
    setKfHText(String(params.keyframeHeight));
  }, [params.keyframeWidth, params.keyframeHeight]);

  const commitKfSize = () => {
    const w = clampDim(Number(kfWText), params.width);
    const h = clampDim(Number(kfHText), params.height);
    setKeyframeSize(w, h);
    setKfWText(String(w));
    setKfHText(String(h));
  };

  const sizeMatched = !keyframeSize
    || (keyframeSize.width === params.width && keyframeSize.height === params.height);
  const ready = keyframes.length >= shots.length && shots.length > 0 && sizeMatched;
  /** 上次的首帧图任务（节点数据里持久化）：断点续跑用它找回已生成的图 */
  const savedKfJob = String(nodeData?.kfJobId || kfJobId || '');
  const kfBusy = kfJob?.status === 'running' || kfJob?.status === 'pending';

  const run = async (resume = false) => {
    const missing = missingAssets(assets, ['image']);
    if (missing) { setError(missing); return; }
    if (!shots.length) { setError('请先分析生成分镜'); return; }
    setError('');
    try {
      const { jobId } = await api.keyframes({
        jobId: resume && savedKfJob ? savedKfJob : undefined,
        resume,
        image: assets.image!.path, shots,
        params: {
          width: params.width, height: params.height, steps: params.steps,
          seed: params.seed, fps: params.fps,
          keyframeSizeMode: params.keyframeSizeMode,
          keyframeWidth: params.keyframeWidth, keyframeHeight: params.keyframeHeight,
        },
      });
      if (nodeId) useCanvas.getState().setNodeData(nodeId, { kfJobId: jobId });
      setKeyframeJob(jobId);
      setJob(jobId, { id: jobId, status: 'pending', stage: resume ? '首帧图续跑排队中' : '首帧图排队中', progress: 0, logs: [] });
      const done = await pollJob(jobId, (j) => setJob(jobId, j));
      if (!done || done.status !== 'done') {
        setError(done?.error || '首帧图生成失败'); return;
      }
      const data = await api.keyframesResult(jobId);
      setKeyframes(data.keyframes, {
        width: data.width || params.width,
        height: data.height || params.height,
      });
    } catch (e: any) { setError(e.message); }
  };

  return (
    <NodeShell label="分镜首帧图" icon="🖼" accent="#fb923c">
      <Handle type="target" position={Position.Left} id="in" />
      <Handle type="source" position={Position.Right} id="out" />
      <div className="muted tiny-text">
        H3 Image 按每镜提示词 + 参考人物生成首帧，镜头生成时作为视频第一帧（i2v）。
      </div>
      <div className="mt8"><OrientationPicker compact /></div>
      <div className="kf-size-config mt8">
        <label className="check" title="默认跟随视频尺寸；自定义可用更大画布出图，再自动缩放到视频尺寸">
          <input type="checkbox" checked={params.keyframeSizeMode === 'custom'}
            onChange={(e) => setKeyframeSizeMode(e.target.checked ? 'custom' : 'follow')} />
          自定义 H3 Image 出图宽高
        </label>
        <div className="muted tiny-text mt8">
          {params.keyframeSizeMode === 'follow'
            ? `出图尺寸跟随视频：${params.width}×${params.height}`
            : `H3 Image 以 ${params.keyframeWidth}×${params.keyframeHeight} 出图，保存时自动缩放到 ${params.width}×${params.height}`}
        </div>
        {params.keyframeSizeMode === 'custom' && (
          <>
            <div className="row gap8 mt8 dim-input-row"
              title="自定义 H3 Image 出图宽高，输入值自动对齐到 32 的倍数（H3 节点步长）">
              <span className="muted tiny-text" style={{ whiteSpace: 'nowrap' }}>出图宽高</span>
              <input className="dim-input nodrag" type="number" min={256} max={2048}
                aria-label="H3 Image 出图宽度" value={kfWText}
                onChange={(e) => setKfWText(e.target.value)} onBlur={commitKfSize}
                onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
              <span className="muted tiny-text">×</span>
              <input className="dim-input nodrag" type="number" min={256} max={2048}
                aria-label="H3 Image 出图高度" value={kfHText}
                onChange={(e) => setKfHText(e.target.value)} onBlur={commitKfSize}
                onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
              <button className="btn tiny ghost" title="按视频尺寸 2 倍超采样出图"
                onClick={() => setKeyframeSize(clampDim(params.width * 2, params.width), clampDim(params.height * 2, params.height))}>×2</button>
              <button className="btn tiny ghost" title="恢复为视频尺寸"
                onClick={() => setKeyframeSize(clampDim(params.width, 864), clampDim(params.height, 480))}>同视频</button>
            </div>
            <div className="muted tiny-text">
              输入值自动对齐到 32 的倍数（H3 节点要求）；建议与视频保持相同宽高比（否则中心裁切）。尺寸越大细节越好，但更慢、更占显存。改动后需重新生成首帧图。
            </div>
          </>
        )}
      </div>
      {keyframeSize && !sizeMatched && (
        <div className="err mt8">首帧图尺寸为 {keyframeSize.width}×{keyframeSize.height}，与当前 {params.width}×{params.height} 不一致，请重新生成。</div>
      )}
      <button className="btn primary wide mt8" onClick={() => run(false)} disabled={kfBusy}>
        {kfBusy
          ? `生成中 ${Math.round((kfJob?.progress || 0) * 100)}%`
          : ready ? `重新生成首帧（${keyframes.length} 张）` : `生成 ${shots.length} 张首帧图`}
      </button>
      {savedKfJob && !kfBusy && !ready && (
        <>
          <button className="btn wide mt8" onClick={() => run(true)}
            title="回到上次的首帧图任务，跳过已生成的图，只补做中断/失败的那些">
            ⏵ 继续生成首帧图（跳过已完成的）
          </button>
          <div className="muted tiny-text mt8">断点续跑：任务 {savedKfJob.slice(-8)} · 已生成的首帧直接复用</div>
        </>
      )}
      {kfJob && (kfJob.status === 'running' || kfJob.status === 'pending') && (
        <div className="job-progress">
          <div className="progress-track"><div className="progress-fill" style={{ width: `${Math.round(kfJob.progress * 100)}%` }} /></div>
          <div className="muted tiny-text">{kfJob.stage}</div>
        </div>
      )}
      {ready && (
        <>
          <div className="row gap8 mt8 nodrag">
            <span className="muted tiny-text" style={{ whiteSpace: 'nowrap' }}>预览大小</span>
            <input className="size-slider nodrag" type="range" min={64} max={220} step={4}
              value={params.keyframePreviewSize} title={`首帧图预览宽度 ${params.keyframePreviewSize}px`}
              onChange={(e) => setParam('keyframePreviewSize', Number(e.target.value))} />
            <button className="btn tiny ghost" title="恢复默认大小"
              onClick={() => setParam('keyframePreviewSize', 96)}>重置</button>
          </div>
          <div className="kf-grid nodrag nowheel" style={{
            gridTemplateColumns: `repeat(auto-fill, minmax(${params.keyframePreviewSize}px, 1fr))`,
          }}>
            {shots.map((s) => {
              const kf = keyframes.find((k) => k.index === s.index);
              return (
                <div key={s.id} className={`kf-cell ${params.height > params.width ? 'portrait' : ''}`} title={`#${s.index} ${s.lyric || ''}`}>
                  {kf ? <img src={kf.url} alt={`首帧 ${s.index}`} /> : <span className="muted">#{s.index}</span>}
                  <small>#{String(s.index).padStart(2, '0')}</small>
                </div>
              );
            })}
          </div>
          <div className="muted tiny-text mt8">✓ {keyframes.length}/{shots.length} 张就绪</div>
        </>
      )}
      {error && <div className="err">{error}</div>}
    </NodeShell>
  );
}

export function GenerateNode() {
  const nodeId = useNodeId();
  const nodeData = useCanvas((s) => (nodeId ? s.nodes.find((n: any) => n.id === nodeId)?.data : undefined));
  const params = useCanvas((s) => s.params);
  const setParam = useCanvas((s) => s.setParam);
  const assets = useCanvas((s) => s.assets);
  const shots = useCanvas((s) => s.shots);
  const analysis = useCanvas((s) => s.analysis);
  const keyframes = useCanvas((s) => s.keyframes);
  const keyframeSize = useCanvas((s) => s.keyframeSize);
  const keyframeJobId = useCanvas((s) => s.keyframeJobId);
  const setJob = useCanvas((s) => s.setJob);
  const setActiveJob = useCanvas((s) => s.setActiveJob);
  const activeJobId = useCanvas((s) => s.activeJobId);
  const job = useCanvas((s) => (activeJobId ? s.jobs[activeJobId] : undefined));
  const [error, setError] = useState('');
  /** 上次的生成任务 id：断点续跑时用它定位 jobDir/shots 里已生成的镜头 */
  const genJobId = String(nodeData?.genJobId || '');
  const jobBusy = job?.status === 'pending' || job?.status === 'running';

  const run = async (resume = false) => {
    const missing = missingAssets(assets, ['image', 'audio']);
    if (missing) { setError(missing); return; }
    if (!shots.length) { setError('请先分析生成分镜'); return; }
    setError('');
    try {
      // 有首帧图任务就复用它的 jobId（读 keyframes_meta.json 走 i2v）；
      // 续跑则必须回到上次生成的那个 jobDir，否则没有可复用的镜头文件。
      const reuseJobId = resume ? genJobId : (keyframeJobId || '');
      const { jobId } = await api.generate({
        jobId: reuseJobId || undefined,
        resume,
        image: assets.image!.path, audio: assets.audio!.path,
        lyrics: params.useLyrics ? (assets.lyrics?.path || null) : null,
        shots, params: { ...params },
        lyricsData: params.useLyrics ? (analysis?.lyrics || []) : [],
        scene: params.scene, useLyrics: params.useLyrics,
      });
      if (nodeId) useCanvas.getState().setNodeData(nodeId, { genJobId: jobId });
      setJob(jobId, { id: jobId, status: 'pending', stage: resume ? '断点续跑排队中' : '排队中', progress: 0, logs: [] });
      setActiveJob(jobId);
    } catch (e: any) { setError(e.message); }
  };

  return (
    <NodeShell label="H3 镜头生成" icon="⚙" accent="#f97316">
      <Handle type="target" position={Position.Left} id="in" />
      <Handle type="source" position={Position.Right} id="out" />
      <div className="param-grid">
        <label>时长(s) · 自动 <input type="number" value={params.duration} readOnly title="成片时长自动等于歌曲时长" /></label>
        <label>步长<input type="number" value={params.steps} readOnly={params.turbo}
          title={params.turbo ? '4步Turbo 已开启：步长固定为 4，取消勾选后恢复 20' : '采样步数，默认 20'}
          onChange={(e) => setParam('steps', Number(e.target.value))} /></label>
        <label>种子<input type="number" value={params.seed} onChange={(e) => setParam('seed', Number(e.target.value))} /></label>
        <label>镜头上限<input type="number" value={params.maxShots} onChange={(e) => setParam('maxShots', Number(e.target.value))} /></label>
      </div>
      <div className="mt8"><OrientationPicker /></div>
      <div className="row gap8 mt8">
        <label className="check" title="勾选即锁定 4 步并加载 Turbo LoRA（快约 5 倍，细节略降）；取消后恢复 20 步">
          <input type="checkbox" checked={params.turbo} onChange={(e) => setParam('turbo', e.target.checked)} />4步Turbo</label>
        <label className="check" title={params.useLyrics ? '' : '歌词已关闭，字幕不会烧录'}>
          <input type="checkbox" checked={params.burnSubs && params.useLyrics} disabled={!params.useLyrics}
            onChange={(e) => setParam('burnSubs', e.target.checked)} />烧歌词
        </label>
      </div>
      <div className="muted tiny-text mt8">
        {params.turbo ? `⚡ Turbo 模式：${params.steps} 步 + 加速 LoRA，速度快约 5 倍、细节略降。`
          : `○ 标准模式：${params.steps} 步采样，画面更精细稳定。`}
      </div>
      {(() => {
        const kfReady = keyframes.length >= shots.length && shots.length > 0;
        const sizeOk = kfReady && keyframeSize
          && keyframeSize.width === params.width && keyframeSize.height === params.height;
        return (
          <div className={`mode-hint ${sizeOk ? 'on' : ''}`}>
            {sizeOk
              ? `✓ 首帧图就绪（${keyframes.length} 张 · ${params.width}×${params.height}）→ 视频以首帧为起点（i2v）`
              : kfReady
                ? `⚠ 首帧图尺寸（${keyframeSize?.width}×${keyframeSize?.height}）与当前（${params.width}×${params.height}）不一致，将退回参考图直生（r2v）。请重新生成首帧图。`
                : `○ 尚无完整首帧图 → 将用参考图直生（r2v）。建议先跑「分镜首帧图」。`}
          </div>
        );
      })()}
      <button className="btn primary wide mt8" onClick={() => run(false)} disabled={jobBusy}>
        {jobBusy ? `生成中 ${Math.round((job?.progress || 0) * 100)}%` : `生成全部镜头（${shots.length}）`}
      </button>
      {genJobId && job?.status !== 'done' && (
        <>
          <button className="btn wide mt8" onClick={() => run(true)} disabled={jobBusy}
            title="回到上次的 jobDir，跳过已经落盘的镜头，只补做中断/失败的那些">
            ⏵ 继续生成（跳过已完成的镜头）
          </button>
          <div className="muted tiny-text mt8">
            断点续跑：任务 {genJobId.slice(-8)} · 已生成的镜头直接复用，不会重跑
          </div>
        </>
      )}
      {job && (
        <div className="job-progress">
          <div className="progress-track"><div className="progress-fill" style={{ width: `${Math.round(job.progress * 100)}%` }} /></div>
          <div className="muted tiny-text">{job.stage} · {Math.round(job.progress * 100)}%</div>
        </div>
      )}
      {error && <div className="err">{error}</div>}
    </NodeShell>
  );
}

export function ExportNode() {
  const activeJobId = useCanvas((s) => s.activeJobId);
  const job = useCanvas((s) => (s.activeJobId ? s.jobs[s.activeJobId] : undefined));
  const assets = useCanvas((s) => s.assets);
  const params = useCanvas((s) => s.params);
  const analysis = useCanvas((s) => s.analysis);
  const setJob = useCanvas((s) => s.setJob);
  const [error, setError] = useState('');
  const [videoError, setVideoError] = useState('');

  const run = async () => {
    if (!activeJobId) { setError('请先生成镜头'); return; }
    if (!assets.audio) { setError('缺少原曲'); return; }
    setError(''); setVideoError('');
    try {
      const { jobId } = await api.compose({
        jobId: activeJobId, audio: assets.audio.path,
        lyricsData: params.useLyrics ? (analysis?.lyrics || []) : [],
        params: { ...params }, useLyrics: params.useLyrics,
      });
      setJob(jobId, { id: jobId, status: 'pending', stage: '合成中', progress: 0, logs: [] });
    } catch (e: any) { setError(e.message); }
  };

  const output = mediaUrl(job?.result?.output);
  return (
    <NodeShell label="合成与导出" icon="🎞" accent="#34d399">
      <Handle type="target" position={Position.Left} id="in" />
      <button className="btn primary wide" onClick={run}>
        {params.useLyrics ? '拼接 + 铺原曲 + 字幕' : '拼接 + 铺原曲（无字幕）'}
      </button>
      {output ? (
        <div className="output-box">
          <video key={output} src={output} controls playsInline onError={() => setVideoError('视频加载失败，可能是文件尚未写入完成或格式不受支持')} />
          {videoError && <div className="err tiny-text">{videoError}</div>}
          <a className="btn wide" href={output} download>下载 MV</a>
        </div>
      ) : (
        <div className="muted mt8">生成完成后点这里合成最终 MP4。H3 自带音频会被你的原曲替换。</div>
      )}
      {job?.status === 'error' && <div className="err">{job.error}</div>}
      {error && <div className="err">{error}</div>}
    </NodeShell>
  );
}

/** 节点参数值的可视化控件：按 object_info 里的类型自动选 select / number / checkbox / textarea */
function ParamControl({ p, value, onChange }: {
  p: WorkflowParam;
  value: string | number | boolean;
  onChange: (v: string | number | boolean) => void;
}) {
  if (p.type === 'BOOLEAN') {
    const on = value === true || value === 'true' || value === 1 || value === '1';
    return (
      <label className="wf-bool">
        <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} />
        <span>{on ? 'true' : 'false'}</span>
      </label>
    );
  }
  if (p.type === 'COMBO') {
    const cur = String(value ?? '');
    const opts = p.options || [];
    return (
      <select className="wf-input" value={cur} onChange={(e) => onChange(e.target.value)}>
        {!opts.includes(cur) && <option value={cur}>{cur || '（空）'}</option>}
        {opts.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    );
  }
  if (p.type === 'INT' || p.type === 'FLOAT') {
    const step = p.step ?? (p.type === 'INT' ? 1 : 0.01);
    return (
      <input className="wf-input" type="number" value={Number(value ?? 0)} step={step}
        min={p.min} max={p.max}
        onChange={(e) => {
          const n = Number(e.target.value);
          onChange(p.type === 'INT' ? Math.round(Number.isFinite(n) ? n : 0) : (Number.isFinite(n) ? n : 0));
        }} />
    );
  }
  const text = String(value ?? '');
  const big = !!p.multiline || text.length > 60 || text.includes('\n');
  return big
    ? <textarea className="wf-input" rows={2} value={text} onChange={(e) => onChange(e.target.value)} />
    : <input className="wf-input" value={text} onChange={(e) => onChange(e.target.value)} />;
}

/** 工作流节点参数清单缓存（同一工作流不用反复拉 object_info 描述） */
const wfNodeCache = new Map<string, WorkflowNodeInfo[]>();

export function WorkflowNode() {
  const nodeId = useNodeId();
  const workflows = useCanvas((s) => s.workflows);
  const loading = useCanvas((s) => s.workflowsLoading);
  const wfError = useCanvas((s) => s.workflowsError);
  const globalWorkflowId = useCanvas((s) => s.workflowId);
  const setWorkflowId = useCanvas((s) => s.setWorkflowId);
  const loadWorkflows = useCanvas((s) => s.loadWorkflows);
  const assets = useCanvas((s) => s.assets);
  const params = useCanvas((s) => s.params);
  const edges = useCanvas((s) => s.edges);
  const allNodes = useCanvas((s) => s.nodes);
  const wfPatch = useCanvas((s) => s.wfPatch);
  const setWfPatch = useCanvas((s) => s.setWfPatch);
  const resetWfPatch = useCanvas((s) => s.resetWfPatch);
  const setNodeWf = useCanvas((s) => s.setNodeWf);
  const setNodeWfPatch = useCanvas((s) => s.setNodeWfPatch);
  const resetNodeWfPatch = useCanvas((s) => s.resetNodeWfPatch);
  const setWfResult = useCanvas((s) => s.setWfResult);

  // 节点自带配置（画布预设里的分段镜头）优先，否则沿用全局选中的工作流
  const nodeData = useCanvas((s) => (nodeId ? s.nodes.find((n: any) => n.id === nodeId)?.data : undefined));
  const cfg: WfNodeConfig | undefined = nodeData?.wf;
  const workflowId = cfg?.workflowId || globalWorkflowId;
  const [prompt, setPrompt] = useState(cfg?.prompt ?? '');
  const [seed, setSeed] = useState(cfg?.seed ?? params.seed);
  const [width, setWidth] = useState(cfg?.width ?? params.width);
  const [height, setHeight] = useState(cfg?.height ?? params.height);
  const [outputName, setOutputName] = useState(cfg?.outputName ?? '');
  const [useImage, setUseImage] = useState(cfg?.useImage ?? true);
  const [useAudio, setUseAudio] = useState(cfg?.useAudio ?? true);
  /** 第二张参考图（可选）：接到 ref_images.ref_image_1，用于服装/场景补充 */
  const [refImage2, setRefImage2] = useState(cfg?.refImage2 || '');
  const [refImage2Name, setRefImage2Name] = useState(cfg?.refImage2Name || '');
  const [refBusy, setRefBusy] = useState(false);
  const ref2Ref = useRef<HTMLInputElement>(null);
  /** 动作参考视频：优先取上游「🎞 动作参考视频」节点，节点内上传作为兜底 */
  const [useVideo, setUseVideo] = useState(cfg?.useVideo ?? true);
  const [videoPath, setVideoPath] = useState(cfg?.video || '');
  const [videoName, setVideoName] = useState(cfg?.videoName || '');
  const [videoBusy, setVideoBusy] = useState(false);
  const videoRef = useRef<HTMLInputElement>(null);
  const [run, setRun] = useState<WorkflowRun | null>(null);
  const [error, setError] = useState('');
  const [nodes, setNodes] = useState<WorkflowNodeInfo[] | null>(null);
  const [nodesLoading, setNodesLoading] = useState(false);
  const [nodesError, setNodesError] = useState('');
  const [paramsOpen, setParamsOpen] = useState(!cfg);
  const [query, setQuery] = useState('');
  const [openNodes, setOpenNodes] = useState<Record<string, boolean>>({});
  const timer = useRef<number | null>(null);

  const wf = workflows.find((w) => w.id === workflowId);
  const slots = wf?.slots;
  const hasImage = !!slots?.image.length;
  const hasAudio = !!slots?.audio.length;
  const hasVideo = !!slots?.video.length;
  const hasPrompt = !!slots?.prompt.length;
  /** 按连线顺序取第一个上游素材节点（动作迁移画布：人物图 + 动作视频各一条连线） */
  const upstreamOf = (kind: string) => nodeId && edges.some((e: any) => e.target === nodeId)
    ? edges.filter((e: any) => e.target === nodeId)
      .map((e: any) => allNodes.find((n: any) => n.id === e.source))
      .find((n: any) => n?.data?.kind === kind)
    : undefined;
  const linkedVideoNode = upstreamOf('videoref');
  const upstreamVideo = String(linkedVideoNode?.data?.video || '');
  const upstreamVideoName = String(linkedVideoNode?.data?.videoName || '');
  const videoSrc = upstreamVideo || videoPath;
  const videoLabel = upstreamVideo ? upstreamVideoName : videoName;
  /** 人物参考图：优先取上游「👤 人物参考图」节点（refimage 把图存在自己的 nodeData 里，
   *  不在全局 assets.image）；没有连线时才回退到全局素材区。动作迁移画布就走这条链路。 */
  const linkedImageNode = upstreamOf('refimage');
  const upstreamImage = String(linkedImageNode?.data?.image || '');
  const imageSrc = upstreamImage || assets.image?.path || '';
  const hasSeed = !!slots?.seed.length;
  const hasDim = !!slots?.width.length && !!slots?.height.length;

  const cacheKey = wf ? `${wf.id}@${wf.mtime}` : '';
  const patch = cfg ? (cfg.patch || {}) : (wfPatch[wf?.id || ''] || {});
  const editCount = Object.values(patch).reduce((a, v) => a + Object.keys(v || {}).length, 0);

  /** 参数改动统一入口：节点自带配置写回节点，普通节点写全局（按工作流记忆） */
  const applyPatch = (nid: string, name: string, value?: unknown) => {
    if (cfg) { if (nodeId) setNodeWfPatch(nodeId, nid, name, value); }
    else if (wf) setWfPatch(wf.id, nid, name, value);
  };
  const resetAll = () => {
    if (cfg) { if (nodeId) resetNodeWfPatch(nodeId); }
    else if (wf) resetWfPatch(wf.id);
  };
  const chooseWorkflow = (id: string) => {
    if (cfg) { if (nodeId) setNodeWf(nodeId, { workflowId: id, patch: {} }); }
    else setWorkflowId(id);
  };

  useEffect(() => { loadWorkflows(); }, [loadWorkflows]);
  useEffect(() => () => { if (timer.current) window.clearInterval(timer.current); }, []);

  // 场景描述变化时，若提示词还是空的，顺手带出来当默认值
  useEffect(() => {
    setPrompt((cur) => cur || params.scene || '');
  }, [params.scene]);

  // 读取该工作流的节点参数清单（缓存 30 分钟，随工作流 mtime 失效）
  useEffect(() => {
    if (!wf || !wf.readable || !cacheKey) { setNodes(null); setNodesError(''); return; }
    const cached = wfNodeCache.get(cacheKey);
    if (cached) { setNodes(cached); setNodesError(''); setNodesLoading(false); return; }
    let alive = true;
    setNodesLoading(true);
    setNodesError('');
    setNodes(null);
    api.workflowNodes(wf.id)
      .then((d) => {
        if (!alive) return;
        wfNodeCache.set(cacheKey, d.nodes);
        setNodes(d.nodes);
      })
      .catch((e: any) => { if (alive) setNodesError(e.message || '读取节点参数失败'); })
      .finally(() => { if (alive) setNodesLoading(false); });
    return () => { alive = false; };
  }, [cacheKey, wf?.id, wf?.readable]);

  const startPoll = (runId: string) => {
    if (timer.current) window.clearInterval(timer.current);
    timer.current = window.setInterval(async () => {
      try {
        const r = await api.workflowRun(runId);
        setRun(r);
        // 成功输出登记到 store：拼接节点按连线顺序取用这一段
        if (r.status === 'done' && r.result?.primary?.url && nodeId) {
          setWfResult(nodeId, {
            url: r.result.primary.url,
            name: r.result.primary.name,
            runId: r.id,
            at: Date.now(),
          });
        }
        if (r.status !== 'running' && timer.current) {
          window.clearInterval(timer.current);
          timer.current = null;
        }
      } catch { /* transient */ }
    }, 1500);
  };

  /** 参数面板里改过的值，整理成后端要的 patch（nodeId → input → value） */
  const patchForRun = () => {
    // 工作流文件被改过（节点/参数不存在了）时，丢掉已经失效的键，避免 ComfyUI 校验报错
    const known = nodes ? new Map(nodes.map((n) => [n.id, new Set(n.params.map((p) => p.name))])) : null;
    const out: Record<string, Record<string, unknown>> = {};
    for (const [nid, inputs] of Object.entries(patch)) {
      const allowed = known ? known.get(nid) : undefined;
      if (known && !allowed) continue;
      const clean: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(inputs)) {
        // 预设写死的值信任它：像动作迁移的 #11/#13 被通用 prompt 槽位接管，
        // 节点参数清单里看不到，但它们确实是有效输入，不能被过滤掉。
        const fromPreset = !!(cfg && cfg.patch && cfg.patch[nid] && k in cfg.patch[nid]);
        if (allowed && !allowed.has(k) && !fromPreset) continue;
        if (v === undefined || v === null) continue;
        clean[k] = v;
      }
      if (Object.keys(clean).length) out[nid] = clean;
    }
    return Object.keys(out).length ? out : null;
  };

  const pickRef2 = async (file?: File) => {
    if (!file) return;
    setRefBusy(true); setError('');
    try {
      const a = await api.upload('image', file);
      setRefImage2(a.path);
      setRefImage2Name(file.name);
      if (nodeId) setNodeWf(nodeId, { refImage2: a.path, refImage2Name: file.name });
    } catch (e: any) { setError(e.message); }
    finally { setRefBusy(false); }
  };
  const clearRef2 = () => {
    setRefImage2(''); setRefImage2Name('');
    if (nodeId) setNodeWf(nodeId, { refImage2: '', refImage2Name: '' });
  };

  const pickVideo = async (file?: File) => {
    if (!file) return;
    setVideoBusy(true); setError('');
    try {
      const a = await api.upload('video', file);
      setVideoPath(a.path); setVideoName(file.name);
      if (nodeId) setNodeWf(nodeId, { video: a.path, videoName: file.name });
    } catch (e: any) { setError(e.message); }
    finally { setVideoBusy(false); }
  };
  const clearVideo = () => {
    setVideoPath(''); setVideoName('');
    if (nodeId) setNodeWf(nodeId, { video: '', videoName: '' });
  };

  const onRun = async () => {
    if (!wf) { setError('请选择工作流'); return; }
    if (!wf.readable) { setError('该工作流文件无法解析，请重新导出'); return; }
    setError('');
    // 素材缺失时直接给出明确提示，不要让 ComfyUI 拿工作流默认图跑出校验错误
    if (hasImage && useImage && !imageSrc) {
      setError('缺少人物参考图：请在「👤 人物参考图」节点上传图片，或在本节点传参考图'); return;
    }
    if (hasVideo && useVideo && !videoSrc) {
      setError('缺少动作参考视频：请在「🎞 动作参考视频」节点上传 mp4，或在本节点传视频'); return;
    }
    // 画布预设节点：把当前控件值写回节点，保存画布 / 刷新后仍能复现
    if (cfg && nodeId) {
      setNodeWf(nodeId, { prompt, seed, width, height, outputName, useImage, useAudio, useVideo,
        refImage2, refImage2Name, video: videoPath, videoName });
    }
    try {
      const { runId } = await api.runWorkflow({
        workflowId: wf.id,
        image: hasImage && useImage ? (imageSrc || null) : null,
        image2: refImage2 || null,
        audio: hasAudio && useAudio ? (assets.audio?.path || null) : null,
        video: hasVideo && useVideo ? (videoSrc || null) : null,
        prompt: hasPrompt ? prompt : '',
        seed,
        width: hasDim ? width : 0,
        height: hasDim ? height : 0,
        patch: patchForRun(),
        outputName: outputName || wf.name,
      });
      setRun({ id: runId, workflowId: wf.id, workflowName: wf.name, status: 'running', stage: '排队中', progress: 0, logs: [] });
      startPoll(runId);
    } catch (e: any) { setError(e.message); }
  };

  const rescan = async () => {
    wfNodeCache.clear();
    if (wf) await loadWorkflows(true);
  };

  const stamp = (ms: number) => {
    const d = new Date(ms);
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`;
  };
  const primary = run?.result?.primary?.url ? mediaUrl(run.result.primary.url) : '';
  const isVideo = /\.(mp4|webm|mov)$/i.test(run?.result?.primary?.name || '');

  // ---- 参数面板的筛选/分组 ----
  const q = query.trim().toLowerCase();
  const totalParams = (nodes || []).reduce((a, n) => a + n.params.length, 0);
  const visible = (nodes || []).filter((n) => {
    if (!q) return true;
    if (n.title.toLowerCase().includes(q) || n.type.toLowerCase().includes(q) || n.id === q) return true;
    return n.params.some((p) => p.name.toLowerCase().includes(q));
  });
  const groups: { title: string; nodes: WorkflowNodeInfo[] }[] = [];
  for (const n of visible) {
    const g = n.group || '';
    const last = groups[groups.length - 1];
    if (last && last.title === g) last.nodes.push(n);
    else groups.push({ title: g, nodes: [n] });
  }
  const nodeOpen = (nid: string) => {
    if (q) return true;
    return openNodes[nid] ?? Object.keys(patch[nid] || {}).length > 0;
  };
  const toggleNode = (nid: string) => setOpenNodes((cur) => ({ ...cur, [nid]: !nodeOpen(nid) }));
  const valueOf = (p: WorkflowParam, nid: string) => {
    const e = patch[nid];
    return e && p.name in e ? (e[p.name] as string | number | boolean) : p.value;
  };
  // 面板收起时给一眼能看懂的关键参数（分段镜头先显示截取区间，避免被长参数挤掉）
  const PRIORITY = ['start_time', 'end_time', 'noise_seed', 'aspect_ratio', 'megapixels', 'filename_prefix'];
  const patchSummary = Object.entries(patch)
    .map(([nid, inputs]) => {
      const keys = Object.keys(inputs || {}).sort((a, b) => {
        const ia = PRIORITY.indexOf(a); const ib = PRIORITY.indexOf(b);
        return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
      });
      return { nid, text: `#${nid} ${keys.slice(0, 3).map((k) => `${k}=${inputs[k]}`).join(' ')}` };
    })
    .sort((a, b) => (a.text.includes('start_time') ? 0 : 1) - (b.text.includes('start_time') ? 0 : 1))
    .map((x) => x.text).join(' · ').slice(0, 150);

  return (
    <NodeShell label={cfg ? (nodeData?.label || '其他工作流') : '其他工作流'} icon="🧩" accent="#818cf8" width={348}>
      <Handle type="target" position={Position.Left} id="in" />
      <Handle type="source" position={Position.Right} id="out" />
      <div className="muted tiny-text" style={{ marginBottom: 6 }}>
        {cfg
          ? `本节点独立绑定：${wf?.name || cfg.workflowId}（参数只影响这一段）`
          : '自动读取 ComfyUI 的 workflows 目录，选一个直接跑（图片/音频/提示词按节点自动绑定）'}
      </div>
      <div className="row gap8">
        <select value={workflowId} onChange={(e) => chooseWorkflow(e.target.value)}
          style={{ flex: 1, minWidth: 0 }} disabled={loading}>
          {!workflows.length && <option value="">{loading ? '扫描中…' : '未找到工作流'}</option>}
          {workflows.map((w) => (
            <option key={w.id} value={w.id}>{w.name}{w.missing?.length ? ' ⚠ 缺节点' : ''}{w.readable ? '' : '（无法解析）'}</option>
          ))}
        </select>
        <button className="btn" title="重新扫描 workflows 目录与节点参数" onClick={rescan}>↻</button>
      </div>
      {(wfError || error) && <div className="err tiny-text">{error || wfError}</div>}
      {wf && (
        <div className="muted tiny-text mt8">
          {wf.nodes} 个节点 · 更新 {stamp(wf.mtime)}
          {wf.missing.length ? ` · ⚠ 缺少插件：${wf.missing.slice(0, 3).join(', ')}` : ''}
        </div>
      )}
      {wf && wf.missing.length > 0 && (
        <div className="err tiny-text">
          ⚠ 这条工作流本机缺 {wf.missing.slice(0, 2).join('、')}，提交会被 ComfyUI 校验直接打回。
          能跑的两条：<b>video_pika_h3_flex_ref2va</b>（参考图生视频）、<b>minimax_img_flf_video</b>（首尾帧）。
        </div>
      )}

      <div className="row gap8 mt8" style={{ flexWrap: 'wrap' }}>
        <label className="check" style={{ opacity: hasImage ? 1 : 0.45 }}
          title={hasImage ? '把这个工作流里 LoadImage 节点的图换成素材区的参考图' : '该工作流没有 LoadImage 节点'}>
          <input type="checkbox" checked={hasImage && useImage} disabled={!hasImage}
            onChange={(e) => setUseImage(e.target.checked)} />参考图
        </label>
        <label className="check" style={{ opacity: hasAudio ? 1 : 0.45 }}
          title={hasAudio ? '把 LoadAudio 节点的音频换成本曲' : '该工作流没有 LoadAudio 节点'}>
          <input type="checkbox" checked={hasAudio && useAudio} disabled={!hasAudio}
            onChange={(e) => setUseAudio(e.target.checked)} />音频
        </label>
      </div>
      <div className="muted tiny-text">
        图：{hasImage ? (assets.image ? assets.image.name.slice(-24) : '未上传，将用工作流自带默认图') : '不适用'}
        ；音：{hasAudio ? (assets.audio ? assets.audio.name.slice(-24) : '未上传，将用工作流自带默认音频') : '不适用'}
      </div>

      {/* 第二张参考图：接到 H3 的 ref_images.ref_image_1，提示词里用 <Picture 2> 指代 */}
      <div className="row gap8 mt8" style={{ flexWrap: 'wrap', alignItems: 'center' }}>
        <span className="muted tiny-text">参考图 2</span>
        <button className="btn tiny" onClick={() => ref2Ref.current?.click()} disabled={refBusy}
          title="可选：接第二张参考图（服装 / 场景 / 配饰），提示词里用 <Picture 2> 指代">
          {refBusy ? '上传中…' : refImage2 ? '更换' : '＋ 加一张'}
        </button>
        {refImage2 && <button className="btn tiny" onClick={clearRef2}>清除</button>}
        {refImage2 && <span className="muted tiny-text" title={refImage2}>{refImage2Name.slice(-18)}</span>}
        <input ref={ref2Ref} type="file" accept="image/*" hidden
          onChange={(e) => { pickRef2(e.target.files?.[0]); e.currentTarget.value = ''; }} />
      </div>

      {hasVideo && (
        <>
          <div className="row gap8 mt8" style={{ flexWrap: 'wrap', alignItems: 'center' }}>
            <label className="check" title="把 VHS_LoadVideo 的视频换成动作参考视频">
              <input type="checkbox" checked={useVideo} onChange={(e) => setUseVideo(e.target.checked)} />动作参考视频
            </label>
            <span className="muted tiny-text" title={videoSrc || ''}>
              {videoSrc ? `${upstreamVideo ? '上游：' : ''}${videoLabel.slice(-22)}` : '未上传，将用工作流自带默认视频'}
            </span>
            {!upstreamVideo && (
              <>
                <button className="btn tiny" onClick={() => videoRef.current?.click()} disabled={videoBusy}>
                  {videoBusy ? '上传中…' : videoPath ? '更换' : '＋ 上传'}
                </button>
                {videoPath && <button className="btn tiny ghost" onClick={clearVideo}>清除</button>}
                <input ref={videoRef} type="file" accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm" hidden
                  onChange={(e) => { pickVideo(e.target.files?.[0]); e.currentTarget.value = ''; }} />
              </>
            )}
          </div>
          <div className="muted tiny-text">只迁移动作/节奏；人物身份与背景取「👤 人物参考图」</div>
        </>
      )}

      {hasPrompt && (
        <div className="scene-field mt8">
          <textarea value={prompt} placeholder="提示词（写入该工作流的文本节点）"
            onChange={(e) => setPrompt(e.target.value)} style={{ minHeight: 64 }} />
        </div>
      )}

      <div className="param-grid mt8">
        {hasSeed && <label>种子<input type="number" value={seed} onChange={(e) => setSeed(Number(e.target.value))} /></label>}
        {hasDim && <label>宽<input type="number" value={width} onChange={(e) => setWidth(Number(e.target.value))} /></label>}
        {hasDim && <label>高<input type="number" value={height} onChange={(e) => setHeight(Number(e.target.value))} /></label>}
        <label>输出名<input value={outputName} placeholder={wf?.name || 'workflow'}
          onChange={(e) => setOutputName(e.target.value)} /></label>
      </div>

      {/* ---- 每节点参数面板 ---- */}
      {wf && (
        <div className="wf-panel">
          <div className="wf-panel-head">
            <button className="wf-panel-title" onClick={() => setParamsOpen((v) => !v)}>
              <span className="wf-caret">{paramsOpen ? '▾' : '▸'}</span>
              <span>⚙ 节点参数</span>
              <span className="wf-panel-meta">
                {nodesLoading ? '读取中…'
                  : nodes ? `${nodes.length} 节点 / ${totalParams} 项`
                    : nodesError ? '读取失败' : ''}
                {editCount > 0 ? ` · 已改 ${editCount}` : ''}
              </span>
            </button>
            {editCount > 0 && (
              <button className="btn tiny" title="清除本工作流的全部自定义参数"
                onClick={() => resetAll()}>重置</button>
            )}
          </div>

          {paramsOpen && (
            <>
              {nodesError && <div className="err tiny-text">{nodesError}</div>}
              {nodesLoading && <div className="muted tiny-text">正在按 ComfyUI 节点定义生成表单…</div>}
              {nodes && !nodes.length && (
                <div className="muted tiny-text">该工作流没有可改的参数（全部由连线或上方控件决定）</div>
              )}
              {nodes && nodes.length > 0 && (
                <>
                  <input className="wf-search" value={query} placeholder="搜索节点 / 参数名…"
                    onChange={(e) => setQuery(e.target.value)} />
                  <div className="wf-list">
                    {groups.map((g, gi) => (
                      <div className="wf-group" key={`${g.title}-${gi}`}>
                        {g.title && <div className="wf-group-title">{g.title}</div>}
                        {g.nodes.map((n) => {
                          const edits = patch[n.id] || {};
                          const ncount = Object.keys(edits).length;
                          const expanded = nodeOpen(n.id);
                          return (
                            <div className="wf-node" key={n.id}>
                              <button className={`wf-node-head${ncount ? ' edited' : ''}`}
                                onClick={() => toggleNode(n.id)} title={`${n.type} #${n.id}`}>
                                <span className="wf-caret">{expanded ? '▾' : '▸'}</span>
                                <span className="wf-node-title">{n.title}</span>
                                <span className="wf-node-type">#{n.id}</span>
                                {ncount > 0 && <span className="wf-node-badge">{ncount}</span>}
                              </button>
                              {expanded && (
                                <div className="wf-node-body">
                                  {n.params.map((p) => {
                                    const changed = p.name in edits;
                                    return (
                                      <div className={`wf-param${changed ? ' changed' : ''}`} key={p.name}>
                                        <div className="wf-param-head">
                                          <span className="wf-param-name" title={`${p.name} · ${p.type}`}>{p.name}</span>
                                          {changed && (
                                            <button className="wf-revert" title="恢复工作流里的原值"
                                              onClick={() => applyPatch(n.id, p.name, undefined)}>↺</button>
                                          )}
                                        </div>
                                        <ParamControl p={p} value={valueOf(p, n.id)}
                                          onChange={(v) => applyPatch(n.id, p.name, v === p.value ? undefined : v)} />
                                      </div>
                                    );
                                  })}
                                  {n.slotParams > 0 && (
                                    <div className="muted tiny-text">{n.slotParams} 项由上方控件控制</div>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    ))}
                    {!visible.length && <div className="muted tiny-text">没有匹配的节点或参数</div>}
                  </div>
                  <div className="muted tiny-text">
                    {editCount > 0 ? `已改 ${editCount} 项，点运行会作为 patch 提交` : '点节点展开改参数，默认值即工作流里的原值'}
                  </div>
                </>
              )}
            </>
          )}
        </div>
      )}

      {cfg && !paramsOpen && editCount > 0 && (
        <div className="muted tiny-text">已设参数：{patchSummary}</div>
      )}

      <button className="btn primary wide mt8" onClick={onRun} disabled={!wf || run?.status === 'running'}>
        {run?.status === 'running' ? '运行中…' : `运行：${wf?.name || '请选择工作流'}`}
      </button>

      {run && (
        <div className="job-progress">
          <div className="progress-track"><div className="progress-fill" style={{ width: `${Math.round((run.progress || 0) * 100)}%` }} /></div>
          <div className="muted tiny-text">{run.stage} · {Math.round((run.progress || 0) * 100)}%{run.elapsed ? ` · ${run.elapsed}s` : ''}</div>
          {run.logs?.length > 0 && (
            <div className="muted tiny-text" style={{ maxHeight: 72, overflow: 'auto' }}>
              {run.logs.slice(-4).map((l, i) => <div key={i}>· {l}</div>)}
            </div>
          )}
        </div>
      )}
      {run?.status === 'error' && <div className="err">{run.error}</div>}
      {primary && (
        <div className="output-box">
          {isVideo
            ? <video key={primary} src={primary} controls playsInline />
            : <img src={primary} alt="工作流输出" style={{ width: '100%', borderRadius: 8 }} />}
          <a className="btn wide" href={primary} download>下载结果</a>
          {run?.result && run.result.files.length > 1 && (
            <div className="muted tiny-text">共 {run.result.files.length} 个输出文件，已存到 workspace/outputs</div>
          )}
        </div>
      )}
    </NodeShell>
  );
}

/**
 * 「拼接成片」节点：把连进来的工作流镜头节点最近一次输出按顺序 concat，
 * 铺上原曲的指定起点，可选片名与淡入淡出，直接得到最终 MP4。
 * 没有连线结果时可以手动挑选 workspace/outputs 里已有的片段。
 */
type StitchResult = Awaited<ReturnType<typeof api.stitch>>;

/* ---------------- 🎬 bot 导演台：按 MP3 时长拆分镜 → 逐镜 bot → 合成一条长视频 ---------------- */

/** AudioCrop 只吃整秒（int() 解析 m:ss），所以分镜边界一律取整秒 */
function parseClock(t: string | number): number {
  if (typeof t === 'number' && Number.isFinite(t)) return Math.max(0, t);
  const parts = String(t || '').trim().split(':').map(Number);
  if (!parts.length || parts.some((n) => !Number.isFinite(n))) return 0;
  return Math.max(0, parts.reduce((a, n) => a * 60 + n, 0));
}
const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
/** 秒数 → 人话时长：47s / 3m12s / 1h52m。分镜耗时的统一写法 */
const fmtDur = (sec: number) => {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  if (m < 60) return r ? `${m}m${String(r).padStart(2, '0')}s` : `${m}m`;
  const h = Math.floor(m / 60);
  const mm = m % 60;
  return mm ? `${h}h${String(mm).padStart(2, '0')}m` : `${h}h`;
};
const sleep = (ms: number) => new Promise((r) => window.setTimeout(r, ms));


/** 旧版默认提示词写死了服装/性别；已存进画布的旧文案在加载时一次性改成跟随参考图的中性描述 */
const stripOldWardrobe = (s: string) => s
  .replace(/身穿月白刺绣立领长衫的古风女子/g, '人物')
  .replace(/月白长衫古风女子/g, '人物')
  .replace(/月白刺绣长衫女歌手/g, '歌手');

/** 俯拍/仰拍与升降运镜在 H3 上容易崩；旧画布里的这类文案加载时换成水平机位/运镜 */
const stripVerticalMotion = (s: string) => s
  .replace(/低角度仰拍机位，人物显得挺拔有力/g, '三四侧机位')
  .replace(/高角度俯拍机位，视线从上往下压/g, '正面平视机位')
  .replace(/近乎正上方的顶拍机位，地面或裙摆形成图案/g, '三四侧机位')
  .replace(/贴近地面的超低机位，前景是虚化的地面与衣摆/g, '正面平视机位')
  .replace(/镜头保持不动，只极缓慢地抬高一点，露出更多背景/g, '镜头几乎不动，只有极轻微的呼吸式浮动')
  .replace(/镜头极缓慢向下移动一点，视线落回人物腰线/g, '镜头几乎不动，只有极轻微的呼吸式浮动')
  .replace(/镜头从腰部高度缓慢升到与眼睛平齐/g, '镜头极缓慢地向前推近，取景逐渐收紧')
  .replace(/镜头从高处缓慢下降到平视高度/g, '镜头缓慢向后拉远，逐渐带出更多环境')
  .replace(/低角度仰拍|高角度俯拍|高位俯拍/g, (m) => (m.includes('仰') ? '三四侧机位' : '正面平视机位'))
  .replace(/顶拍|仰拍|俯拍/g, (m) => (m === '俯拍' ? '正面平视机位' : '三四侧机位'))
  .replace(/升镜/g, '缓推')
  .replace(/降镜/g, '缓拉')
  .replace(/缓抬|缓下移/g, '静止微浮');

/**
 * H3 会把提示词里偏"文字性"的描述画成伪字幕：景别"XX入画"、机位数字"四十五度"、
 * 强指令"口型与音频严格同步"（诱发歌词幻觉），而"无字幕无水印"里的"字幕/水印"token 反而激活文字生成。
 * 旧画布里保存的这类文案在加载时一次性换成不触发文字的写法。
 */
const stripTextHallucination = (s: string) => s
  .replace(/口型与音频严格同步/g, '随音乐自然开口演唱，口型贴合唱词')
  .replace(/无字幕无水印/g, '画面纯净无多余元素')
  .replace(/无字幕|无水印/g, '画面纯净')
  .replace(/头顶到锁骨入画/g, '取景从头顶到锁骨')
  .replace(/胸口以上入画/g, '取景到胸口以上')
  .replace(/腰线以上入画/g, '取景到腰线以上')
  .replace(/膝盖以上入画/g, '取景到膝盖以上')
  .replace(/人物全身入画并留出头顶空间/g, '人物完整入镜并留出头顶空间')
  .replace(/背后侧四十五度机位/g, '背后侧方机位');

/** skipped：自动重试次数用尽后放弃的镜头，不阻塞整条流水线，可单独 ▶ 重跑 */
type BotShotStatus = 'idle' | 'running' | 'paused' | 'done' | 'error' | 'skipped';
type BotShot = {
  n: number;
  label: string;
  start: string;
  end: string;
  seconds: number;
  prompt: string;
  /** 本镜的运镜原文，换运镜时用它定位并在提示词里替换 */
  motion?: string;
  motionLabel?: string;
  /** 本镜生成提示词所用的模板（含 {story}/{motion}/{hands} 等占位）。
   *  重排动作/表情/场景时按「模板 + 槽位」重建，而不是对渲染后的全文做 replace：
   *  全文 replace 只换第一处，且新文案里出现 $& 之类会被当成替换模式（实测会吞字）。 */
  promptTpl?: string;
  /** 上次「自动装配」出来的提示词，用来判断用户是否手改过（手改过就不再重建，只做安全替换） */
  promptAuto?: string;
  /** 降级标记：本镜实际提交的不是「预期那条链路」出来的东西（如背景合成失败，退回文字场景）。
   *  跑完仍会有成片，但画面语义已经变了，镜卡上要能一眼看到，不能只靠一条 notice。 */
  degraded?: 'bg-fail' | 'ff-fail';
  /** 本镜的机位短名（歌手机位池随机所得，界面上显示，重抽运镜时一起换） */
  camName?: string;
  seed: number;
  status: BotShotStatus;
  progress?: number;
  url?: string;
  name?: string;
  elapsed?: number;
  /** 本镜提交时刻（Date.now()）。界面用它算「这一镜已经在跑多久」，刷新页面后为空就不显示实时计时 */
  startedAt?: number;
  runId?: string;
  error?: string;
  /** 这一镜已经尝试过的次数（含首跑）：>0 说明在自动重试，重试时顺手换个种子 */
  tries?: number;
  /** 状态来自「同曲出片索引」而不是本次运行：拆镜后按歌曲指纹自动接回来的旧产物，
   *  界面上标成绿色可预览，点 ▶ 可以照常覆盖重跑 */
  reused?: boolean;
  /** 双人版：本镜选用的人物（1=图1，2=图2）。单人版忽略 */
  person?: 1 | 2;
  /** 口播画布：本镜镜头类型（中景半身 / 全景全身 / 产品特写）。产品特写才喂产品参考图 */
  voKind?: VoKind;
  /** 口播画布「随机换背景」：本镜抽到的场景（时间种子决定，可整批重抽） */
  voSceneId?: string;
  voSceneName?: string;
  voSceneEn?: string;
  /** 本镜绑定的人物参考图：拆镜时从画布素材自动快照，可逐镜手动更换；空＝运行时回退到画布当前素材 */
  refImage?: string;
  refImageName?: string;
  /** 本镜的补充人物图（单人版第二张参考图）；双人版不用 */
  refImage2?: string;
  refImage2Name?: string;
  /** 本镜绑定的音频：拆镜时从画布 MP3 自动快照，可逐镜手动更换；空＝运行时回退到画布当前 MP3 */
  audio?: string;
  /** 舞台画布「背景合成」：把人物贴进背景舞台后得到的合成图（本镜缓存，换素材会失效） */
  stageBase?: string;
  /** 合成图对应的素材指纹（人物|背景），不一致时重新合成（服务端按文件哈希还有一层缓存） */
  stageBaseSrc?: string;
  /** 舞台画布「望月仙境」：本镜随机到的场景体系、拼好的场景描述、生成出来的空背景图 / 合成图 */
  wkSceneId?: string;
  wkSceneName?: string;
  wkSceneText?: string;
  wyBg?: string;
  wyBase?: string;
  wyBaseSrc?: string;
  /** 舞台画布「巨物仙境」：本镜拼出的元素组件场景 / 生成出来的空背景图 / 人物合成图 */
  jwSceneId?: string;
  jwSceneName?: string;
  jwSceneText?: string;
  jwuBg?: string;
  jwuBase?: string;
  jwuBaseSrc?: string;
  /** 舞台画布「融合仙境」：本镜的主结构来源 / 混搭名 / 拼出的场景 / 空背景图 / 合成图 */
  fuMainId?: string;
  fuMixName?: string;
  fuSceneText?: string;
  fuBg?: string;
  fuBase?: string;
  fuBaseSrc?: string;
  /** 场景×动作「像素锁景」：本镜场景空景图 / 人物合成图 / 缓存键（人物|场景句|画幅） */
  scBg?: string;
  scBase?: string;
  scBaseSrc?: string;
  /** 故事画布 · 首尾帧模式：本镜的首帧/尾帧描述、空背景图、两张合成图与缓存键 */
  ffScene?: string;
  ffFirst?: string;
  ffLast?: string;
  ffBg?: string;
  ffFirstImg?: string;
  ffLastImg?: string;
  ffSrc?: string;
  /** 首尾帧的动线参数（人物水平偏移与占比），逐镜可手改 */
  ffXoff?: { from: number; to: number };
  ffScale?: { from: number; to: number };
  /** 分镜表驱动的三档：empty 只出空景 / pose 人物与场景分两图喂 / stand 抠人合成首尾帧 */
  ffMode?: 'empty' | 'pose' | 'stand';
  /** 表里的画面描述、动作描述与口播短句（界面展示；口播不写进提示词，免得被念出来） */
  ffPic?: string;
  /** 动作描述原文 + 落到哪里：body 进了 Movement / cam 只是运镜进了 Camera / none 没认出来 */
  ffAct?: string;
  ffActHit?: boolean;
  ffActKind?: 'body' | 'cam' | 'none';
  ffLine?: string;
  /** 视频风格（场景×动作 / 舞台画布）：本镜锁定的风格 id 与中文名 */
  videoStyleId?: string;
  videoStyleName?: string;
  audioName?: string;
  /** 故事版：本镜扩写后的故事段落（展示 + 手改） */
  story?: string;
  /** 场景×动作版：本镜抽到的场景 / 动作（展示、重抽与去重用） */
  sceneId?: string;
  sceneName?: string;
  actionId?: string;
  actionName?: string;
  /** 舞台画布：本镜的舞台动作、现场道具与表情（三类各自独立随机，可同镜叠用） */
  propId?: string;
  propName?: string;
  faceId?: string;
  faceName?: string;
};

/** 单人 / 双人 / Pika6 / 故事版 / 场景×动作画布共用的实现。
 *  duo=true 启用双人物图与逐镜选人；pika=true 走 Pika H3 Flex 的 6 步工作流（步数固定，只调分辨率）；
 *  story=true 走故事画布：输入故事概要，拆镜时润色扩写到足够每镜长度，再逐镜生成。
 *  sceneAct=true 走「场景×动作画布」：从 6 类背景场景与 6 类有脸动作里随机配对（可只在一类里随机），
 *  人物照着参考图的脸在每个模板场景里演一段模板动作，同一批镜头里尽量不重复。
 *  storyChain='pika'|'pi' 把故事画布固定成一条链（两个独立画布，不再需要回滚切换）；
 *  不传 storyChain 的是旧 storystage 节点，仍按 nodeData.workflowId 决定，兼容已保存的画布。 */
function BotStageNodeInner({ duo = false, pika = false, story = false, sceneAct = false, stage = false, voice = false, storyChain }: {
  duo?: boolean; pika?: boolean; story?: boolean; sceneAct?: boolean; stage?: boolean; voice?: boolean; storyChain?: 'pika' | 'pi';
}) {
  const nodeId = useNodeId();
  const { fitView } = useReactFlow();
  const nodeData = useCanvas((s) => (nodeId ? s.nodes.find((n: any) => n.id === nodeId)?.data : undefined));
  const assets = useCanvas((s) => s.assets);
  const params = useCanvas((s) => s.params);
  const edges = useCanvas((s) => s.edges);
  const allNodes = useCanvas((s) => s.nodes);

  // 舞台画布：pi-H3 4 步链（4 步 DWD 适配器），故事概要不再是输入，每镜由「运镜 + 偶发舞蹈动作 + 偶发道具」拼成
  // 2026-12 复测：VRGDG 包（v10.0.12，含 MiniMaxH3AudioDrive）本机已装且已注册，
  // bot / FLF+Pika6 系列 34 节点全齐 —— 所有画布默认走 bot+Pika6（AudioDrive 原生锁口型 + 音轨直通）
  // 无音频的镜自动落到同权重的 fl2va+Pika6（只摘 AudioDrive，3 秒镜 99s），别让 AudioCrop 吃空音频
  const AUDIO_R2V = 'Minimax+H3+bot+Pika6';
  const NO_AUDIO_R2V = 'video_pika_h3_fl2va_pika6';
  const DEFAULT_R2V = AUDIO_R2V;
  const DEFAULT_FLF = 'minimax_img_flf_video';
  const storedWf = String(nodeData?.workflowId || '');
  const storyWfId = storyChain === 'pika' ? DEFAULT_R2V : 'Minimax+H3+bot+piH3-DWD2';
  const workflowId = String(storedWf || (stage || voice ? DEFAULT_R2V : story ? storyWfId : (pika || sceneAct) ? DEFAULT_R2V : DEFAULT_R2V));
  /** 产物前缀：两个故事画布、场景×动作画布、舞台画布、口播画布分开，互不覆盖 */
  const storyPrefix = voice ? 'voicestage' : stage ? 'stagecanvas' : storyChain === 'pika' ? 'storypika' : storyChain === 'pi' ? 'storypi' : sceneAct ? 'sceneact' : 'storystage';
  /** story / sceneAct / stage / voice 都走「每镜一段文字写进 {story}」的路径，只是文字来源不同 */
  const storyLike = story || sceneAct || stage || voice;
  const [audioDur, setAudioDur] = useState(0);
  const [probeError, setProbeError] = useState('');
  const [start, setStart] = useState(String(nodeData?.audioStart ?? '0:00'));
  const [per, setPer] = useState(Number(nodeData?.shotSeconds ?? 5));
  const [useSec, setUseSec] = useState(String(nodeData?.useSeconds ?? ''));
  const [count, setCount] = useState(String(nodeData?.shotCount ?? ''));
  const [mp, setMp] = useState(Number(nodeData?.megapixels ?? (stage ? 0.92 : 0.6)));
  const [steps, setSteps] = useState(Number(nodeData?.steps ?? (stage ? 6 : pika || storyChain === 'pika' || sceneAct || voice ? 6 : story ? 2 : 4)));
  const [aspect, setAspect] = useState(String(nodeData?.aspect ?? '9:16 (Portrait Widescreen)'));
  const [seed0, setSeed0] = useState(Number(nodeData?.baseSeed ?? params.seed ?? freshSeed()));
  const [tpl, setTpl] = useState((() => {
    const cleaned = stripTextHallucination(stripVerticalMotion(stripOldWardrobe(String(nodeData?.prompt ?? (stage ? DEFAULT_STAGE_PROMPT : voice ? DEFAULT_VOICE_PROMPT : story ? DEFAULT_STORY_PROMPT : sceneAct ? DEFAULT_SCENEACT_PROMPT : DEFAULT_BOT_PROMPT)))));
    // 老故事画布的「画面纯净无多余元素」会压制背景/配角，载入时升级成正向描述
    // 故事 / 场景×动作 / 舞台画布都把演唱指令写到人物描述后（旧模板排在句尾，模型会让人物全程闭嘴）；
    // 场景×动作、舞台、口播画布的提示词是全英文（02 §0），不能再往里插中文演唱句，直接用英文默认模板。
    return (stage || voice) ? cleaned : story ? upgradeStoryTemplate(cleaned) : sceneAct ? cleaned : upgradeSingClause(cleaned);
  })());
  /** 场景预设：默认随机抽一个；拆分镜时写进每镜提示词，随节点持久化。
   *  故事画布例外——场景本来就写在故事概要里，不能再抽独立场景（否则会混入「地铁站」等无关场景文本）。
   *  场景×动作画布也例外——场景由模板库逐镜配对，不受这里的单选场景控制。 */
  const [scene, setScene] = useState(String(storyLike ? '' : (nodeData?.scene ?? '')));
  /** Pika 导演台 · 人物姿态锁定：不重摆身体，坐姿/盘腿照参考图，手上已有的麦克风、吉他也不动 */
  const [poseLock, setPoseLock] = useState(!!nodeData?.poseLock);
  /** Pika 导演台 · 背景锁定：只用连进来的背景图当唯一场地，和「场景预设」互斥（开了就不注入场景句） */
  const [bgLock, setBgLock] = useState(!!nodeData?.bgLock);
  /** 场景预设 → 真正写进提示词的场景句：命中预设用细化英文句（空间/占比/材质/天气/光影/色调/镜头/机位/光圈/景深）；
   *  Pika 锁背景时整句不注入，场地由背景图决定。 */
  const sceneForPrompt = (pika && bgLock) ? '' : scenePromptText(scene);
  /** 故事概要：用户写一小段故事，拆镜时由 story.ts 润色扩写到足够每镜长度 */
  const [synopsis, setSynopsis] = useState(String(nodeData?.synopsis ?? ''));
  /** 故事画布 · 首尾帧模式：拆镜时按线索写出一条完整故事，每镜出首帧+尾帧两张图再走 FL2VA */
  const [flf, setFlf] = useState(!!nodeData?.flf);
  /** 拆镜时生成的整条故事（中文），只用于界面展示与复制 */
  const [storyPlan, setStoryPlan] = useState<{ story: string; acts: { cn: string; placeCn: string; from: number; to: number }[] } | null>(nodeData?.storyPlan ?? null);
  const sceneInitRef = useRef(false);
  useEffect(() => {
    if (storyLike || sceneInitRef.current) return;
    sceneInitRef.current = true;
    if (!nodeData?.scene) {
      const picked = pickRandomScene();
      setScene(picked);
      if (nodeId) useCanvas.getState().setNodeData(nodeId, { scene: picked });
    }
  }, []);
  /** 运镜风格与幅度：决定拆分镜时分配哪些景别/机位/运动 */
  const [motionStyle, setMotionStyle] = useState<MotionStyle>(
    (['mix', 'story', 'emotion', 'stage', 'concert'] as MotionStyle[]).includes(nodeData?.motionStyle)
      ? nodeData.motionStyle
      : stage ? 'stage' : 'mix',
  );
  const [motionEnergy, setMotionEnergy] = useState<0 | 1 | 2>(
    [0, 1, 2].includes(Number(nodeData?.motionEnergy)) ? (Number(nodeData.motionEnergy) as 0 | 1 | 2) : 1,
  );
  const [autoStitch, setAutoStitch] = useState(nodeData?.autoStitch !== false);
  /** 单镜连续失败后自动重试几次，仍失败就跳过这一镜、继续下一镜（0＝不重试）。默认 3 次。 */
  const [retry, setRetry] = useState(() => {
    const v = Number(nodeData?.retry);
    return Number.isFinite(v) && v >= 0 ? Math.min(8, Math.round(v)) : 3;
  });
  const { title, onChange: setTitle } = useAutoTitle(nodeId, nodeData?.title, nodeData?.titleEdited);
  const [fade, setFade] = useState(Number(nodeData?.fade ?? 0.6));
  const [outputName, setOutputName] = useState(String(nodeData?.outputName ?? 'botMV_长视频'));
  /** 载入旧故事画布时，清掉历史上被随机场景注入到每镜提示词里的场景文本
   *  （如「地铁站，夜晚，人群」）。故事画布的场景只应来自故事概要本身。 */
  const [shots, setShots] = useState<BotShot[]>(() => {
    const raw: BotShot[] = Array.isArray(nodeData?.shots) ? nodeData.shots : [];
    const injected = story ? String(nodeData?.scene ?? '').trim() : '';    if (!injected) return raw;
    return raw.map((s: BotShot) => {
      const p = String(s.prompt || '');
      if (!p.includes(injected)) return s;
      const cleaned = p.split(injected).join('').replace(/，{2,}/g, '，').replace(/^，/, '').trim();
      return { ...s, prompt: cleaned };
    });
  });
  const [result, setResult] = useState<any>(nodeData?.result || null);
  const [busy, setBusy] = useState(false);
  /** 正在按 runId 接回上次中断的镜头（此时还没有新任务进度，单独给个提示） */
  const [attaching, setAttaching] = useState(false);
  const [stitching, setStitching] = useState(false);
  const [error, setError] = useState('');
  /** 停止/中断后的温和提示（区别于红色报错）：告诉用户还剩多少镜、从哪继续 */
  const [notice, setNotice] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  /** 场景×动作画布：模板库是否展开（默认收起，节点不至于一开就占大半屏） */
  const [showLib, setShowLib] = useState(true);
  /** 场景×动作画布：只在这些类别里随机（空＝全池随机） */
  const [sceneCat, setSceneCat] = useState<string>(String(nodeData?.sceneCat || ''));
  const [actionCat, setActionCat] = useState<string>(String(nodeData?.actionCat || (stage ? STAGE_ACTION_CAT : '')));
  /** 舞台画布：两类元素各自是否入镜（不勾＝全程不出现），都默认勾上 */
  const [stageActsOn, setStageActsOn] = useState(nodeData?.stageActsOn !== false);
  const [stagePropsOn, setStagePropsOn] = useState(nodeData?.stagePropsOn !== false);
  // 背景强绑定：图2 重复注入（免费）+ 参考图保真档（更慢），解决「背景图好像没用」
  const [stageBgBoost, setStageBgBoost] = useState(nodeData?.stageBgBoost !== false);
  const [stageRefMax, setStageRefMax] = useState(nodeData?.stageRefMax === true);
  /** 出片后端：h3（ComfyUI 工作流：能音频驱动口型、能首尾帧，原生 AudioDrive 已打通）
   *  ／ tela（本机 serve：默认档 fl2va + Pika LoRA，出得快但**没有音频→画面的条件层**，
   *    body.audio=forced 只决定音轨来自原曲，嘴形按提示词自己开合 —— 所以「嘴不动」不是 bug 是通路限制；
   *    要口型只能是 ref2va 档（pika6ref，本机很慢）或走 ComfyUI 的 bot+Pika6）
   *  默认 h3：所有画布都先走 ComfyUI，tela 只作画质对照的备选。 */
  const [videoBackend, setVideoBackend] = useState<'tela' | 'h3'>(
    nodeData?.videoBackend === 'tela' ? 'tela' : 'h3',
  );
  // 「背景合成」不再是独立开关：它就是「锁景」在「我的背景图」这条来源上的实现，
  // 由 stageMode 派生。旧节点里写回的 stageComposite 继续跟着同步，老逻辑照旧可读。
  /** 保留原图道具（麦架 / 支架麦 / 乐器架）：素材自带独立立杆时，抠像模型会把它当背景剔掉，
   *  勾上就改成「整图贴入」，支架一定在；代价是原图底色会带一点进画面，只适合棚拍纯色底。 */
  const [stageKeepProps, setStageKeepProps] = useState(nodeData?.stageKeepProps === true);
  /** 背景来源：ref＝用「🎨 背景参考图」强绑定（合成首帧）；wangyue＝望月仙境三条场景线逐镜随机；
   *  juwu＝巨物仙境六条线：逐镜按时间因子把元素组件拼成一张空背景图，再把人物合成进去；
   *  fuse＝融合仙境：把两套库拆成同一套元素槽位，同一画面里跨世界观随机拼 */
  const [stageBgMode, setStageBgMode] = useState<'ref' | 'wangyue' | 'juwu' | 'fuse'>(
    nodeData?.stageBgMode === 'wangyue' ? 'wangyue'
      : nodeData?.stageBgMode === 'juwu' ? 'juwu'
        : nodeData?.stageBgMode === 'fuse' ? 'fuse'
          : 'ref',
  );
  /** 舞台光重打光（实验）：先用 Qwen 改图把定妆照改成舞台侧逆光，再抠图合成。
   *  好处是光向统一、全片同一张脸；代价是改图会重画一部分衣料（默认关，勾了先看一张再决定）。 */
  const [stageRelight, setStageRelight] = useState(!!nodeData?.stageRelight);
  /** 背景陈设：乐队与 LED 大屏。默认都开（原来是写死在模板里的），关掉就把对应句子整段摘掉。 */
  const [stageBand, setStageBand] = useState(nodeData?.stageBand !== false);
  const [stageScreen, setStageScreen] = useState(nodeData?.stageScreen !== false);
  /** 麦克风档位：inherit＝提示词不提任何麦（素材里有什么保住什么，默认）；
   *  handheld / stand / lavalier / headset＝明确写一句形态描述，让模型按这个形态画。 */
  const [stageMic, setStageMic] = useState<StageMic>(() => {
    const v = String(nodeData?.stageMic || '');
    return (['inherit', 'handheld', 'stand', 'lavalier', 'headset'] as string[]).includes(v) ? (v as StageMic) : 'inherit';
  });
  /** 乐器档位：inherit＝不提乐器（素材自带吉他就保住）；guitar-stand＝原版 guitar and mic stand 自弹自唱；
   *  选了乐器，麦克风形态句会整体让位（手在琴上，麦由支架句自带） */
  const [stageInstrument, setStageInstrument] = useState<StageInstrument>(() => {
    const v = String(nodeData?.stageInstrument || '');
    return (['inherit', 'guitar-stand', 'guitar', 'eguitar-stand'] as string[]).includes(v)
      ? (v as StageInstrument) : 'inherit';
  });
  /** 非舞台画布不做麦克风档位（场景×动作画布沿用场景模板原样） */
  const micArg: StageMic = stage ? (stageInstrument !== 'inherit' ? 'stand' : stageMic) : 'inherit';
  /** 表情控制：与「歌手身段」同时选中、同镜叠用（各自用时间种子随机，两个池互不重复）。默认开。 */
  const [stageFaces, setStageFaces] = useState(nodeData?.stageFaces !== false);
  /** 歌手机位池：切镜时在勾选的机位里逐镜随机（最近三镜不撞）。默认全选；旧节点没有这个字段时也按全选读。 */
  const [stageCamSel, setStageCamSel] = useState<string[]>(() => {
    const v = nodeData?.stageCamSel;
    return Array.isArray(v) && v.length ? v.filter((x) => STAGE_CAMERAS.includes(x)) : [...STAGE_CAMERAS];
  });
  /** 景模式（应用到舞台画布 / 场景×动作画布）：
   *  - prompt（造景）：不出空背景、不合成，场景只写进提示词，模型每镜自己搭；
   *  - plate（锁景）：先把场地落成一张 1080P 空背景图（或直接用「我的背景图」），
   *    再把人物合成进去，场地由像素锁定。
   *  迁移：老节点没有 stageMode 字段时按 stageComposite 还原——以前 composite=false 实际就是造景，
   *  composite 默认 true 实际就是合成。这样升级后行为不变，界面文案也终于和实际一致。 */
  const [stageMode, setStageMode] = useState<'prompt' | 'plate'>(() => {
    if (nodeData?.stageMode === 'plate' || nodeData?.stageMode === 'prompt') return nodeData.stageMode;
    return nodeData?.stageComposite === false ? 'prompt' : 'plate';
  });
  const [sceneMode, setSceneMode] = useState<'prompt' | 'plate'>(nodeData?.sceneMode === 'plate' ? 'plate' : 'prompt');
  /** 是否把场地烧进像素（＝锁景）。老的 3358 / 3706 两处都用这个名字，这里统一成派生量 */
  const stageComposite = stageMode === 'plate';
  /** 演唱形式：solo＝单人；duet＝双人对唱（一左一右、各分一个动作）；chorus＝双人合唱（并肩同向、同时开口）。
   *  双人时图1 需传一张两人并排的素材，景别压到中全景为主（近景必然裁掉一个人）。
   *  旧画布的 stageDuet/sceneDuet 布尔按 duet 兼容读入。 */
  const [stageVocal, setStageVocal] = useState<'solo' | 'duet' | 'chorus'>(
    nodeData?.stageVocal === 'duet' || nodeData?.stageVocal === 'chorus'
      ? nodeData.stageVocal
      : nodeData?.stageDuet === true ? 'duet' : 'solo',
  );
  const [sceneVocal, setSceneVocal] = useState<'solo' | 'duet' | 'chorus'>(
    nodeData?.sceneVocal === 'duet' || nodeData?.sceneVocal === 'chorus'
      ? nodeData.sceneVocal
      : nodeData?.sceneDuet === true ? 'duet' : 'solo',
  );
  /** 双人支路总开关：solo 之外都算（对唱与合唱共用「两人同框」的所有像素与景别约束） */
  const stageDuet = stageVocal !== 'solo';
  const sceneDuet = sceneVocal !== 'solo';
  const stageChorus = stageVocal === 'chorus';
  const sceneChorus = sceneVocal === 'chorus';
  /** 融合仙境「混搭度」：每层元素跨家抽取的概率。0＝只用主结构那一家的元素（纯粹单家世界观），
   *  1＝能跨的全跨（平台地面/天体仍按三次方衰减，避免物理上打起来） */
  const [fuseMix, setFuseMix] = useState(() => {
    const v = Number(nodeData?.fuseMix);
    return Number.isFinite(v) && nodeData?.fuseMix !== undefined ? Math.min(1, Math.max(0, v)) : 0.45;
  });
  /** 视频风格：styleOn 勾上才生效；styleId='auto' 走时间戳随机（前三镜不重样），其余为指定风格 */
  const [styleOn, setStyleOn] = useState(nodeData?.styleOn === true);
  const [styleId, setStyleId] = useState(String(nodeData?.styleId || 'cinema'));
  /** 口播画布「随机换背景」：勾上＝只用人物（抠像贴灰底），每镜按时间因子换一个场景；
   *  voBgCat 为空＝180 条全池随机，否则只在该子类里随机 */
  const [voBgOn, setVoBgOn] = useState(nodeData?.voBgOn === true);
  const [voBgCat, setVoBgCat] = useState<string>(String(nodeData?.voBgCat || ''));
  /** 镜头类型单选：auto＝三档加权随机（默认）；half/full/product＝整条统一一种景别 */
  const [voKindMode, setVoKindMode] = useState<VoKindMode>(
    (['auto', 'half', 'full', 'product'] as string[]).includes(String(nodeData?.voKindMode))
      ? (String(nodeData?.voKindMode) as VoKindMode) : 'auto');
  /** 产品入画：勾上＝半身/全身镜也把图2 的产品带进画面（手拿或摆在身前），默认开；
   *  产品特写镜本来就只吃图2，不受这个开关影响 */
  const [voProdIn, setVoProdIn] = useState(nodeData?.voProdIn !== false);
  /** 抠像结果缓存：同一个人 + 同画幅只抠一次（服务端还按文件哈希缓存了一层） */
  const [voCutout, setVoCutout] = useState(String(nodeData?.voCutout || ''));
  const [voCutoutSrc, setVoCutoutSrc] = useState(String(nodeData?.voCutoutSrc || ''));
  const pickOpts = { sceneCat: sceneCat || undefined, actionCat: actionCat || undefined };
  /** 背景陈设收口：舞台画布按两个复选框摘掉乐队/大屏句（场景动作画布不做这件事）。
   *  必须排在双人改写之前——模板里的乐队句是单数原样，改写后措辞会变、摘不干净。 */
  const stageSetOf = (p: string): string => (stage
    ? applyInstrument(applyMic(applyStageSet(p, stageBand, stageScreen), stageMic), stageInstrument)
    : p);
  /** 演唱形式收口：单人原样返回；对唱走 applyDuet；合唱先对唱再改成同向同步版。
   *  拆镜、重抽动作、逐镜重跑三处都用它，保证界面里看到的＝实际提交的那一段。 */
  const vocalize = (p: string): string => {
    if (!((stage && stageDuet) || (sceneAct && sceneDuet))) return p;
    return ((stage && stageChorus) || (sceneAct && sceneChorus)) ? applyChorus(p) : applyDuet(p);
  };
  /** 双人对唱的动作池：没指定类别时压到「歌手身段 + 舞蹈律动」，
   *  不然 210 条动作里会抽到擒拿、拔枪、霹雳舞定格这些单人大动作，两个人各自对着空气打 */
  const duetPickOpts = {
    sceneCat: sceneCat || undefined,
    actionCat: actionCat || 'vocal+dance',
  };
  /** 单人版：第二张参考图（可选，所有镜头共用的服装/场景补充），内嵌在节点里上传 */
  const [refImage2, setRefImage2] = useState(nodeData?.refImage2 || '');
  const [refImage2Name, setRefImage2Name] = useState(nodeData?.refImage2Name || '');
  const [refBusy, setRefBusy] = useState(false);
  const ref2Ref = useRef<HTMLInputElement>(null);
  /** 逐镜素材替换：记录「哪一镜 / 哪种素材」正在选文件，文件框放在列表末尾复用一个即可。
   *  ref 同步存、state 只用来刷新 accept，避免点「换音频」时 accept 还是上一次的图片类型。 */
  const [assetPick, setAssetPick] = useState<{ i: number; kind: 'image' | 'audio' } | null>(null);
  const assetPickRef = useRef<{ i: number; kind: 'image' | 'audio' } | null>(null);
  const assetRef = useRef<HTMLInputElement>(null);
  const openAssetPick = (i: number, kind: 'image' | 'audio') => {
    const pick = { i, kind };
    assetPickRef.current = pick;
    setAssetPick(pick);
    window.setTimeout(() => assetRef.current?.click(), 0);
  };
  /** 双人版 / Pika6 版：人物图来自上游「👤 人物参考图」节点，按连线顺序编号（先连=图1）。
   *  nodeData.duoSwap 可把两图对调（仅双人版生效）；老画布里内嵌上传的 refImage1/refImage2 继续兼容。 */
  const orderedRefs = (() => {
    if (!nodeId) return [] as any[];
    const ups = edges
      .filter((e: any) => e.target === nodeId)
      .map((e: any) => allNodes.find((n: any) => n.id === e.source))
      .filter((n: any) => n?.type === 'refimage');
    return nodeData?.duoSwap ? [...ups].reverse() : ups;
  })();
  const ref1 = (duo || pika || storyLike) ? String(orderedRefs[0]?.data?.image || nodeData?.refImage1 || '') : '';
  const ref1Name = (duo || pika || storyLike) ? String(orderedRefs[0]?.data?.imageName || nodeData?.refImage1Name || '') : '';
  const ref2 = duo ? String(orderedRefs[1]?.data?.image || nodeData?.refImage2 || '') : '';
  const ref2Name = duo ? String(orderedRefs[1]?.data?.imageName || nodeData?.refImage2Name || '') : '';
  /** 舞台画布 / Pika 导演台：第二张连进来的图是「背景参考图」 */
  const bgRef = (stage || pika) ? String(orderedRefs[1]?.data?.image || nodeData?.refImage2 || '') : '';
  /** 右侧任务面板里的节点简称，拼成「镜3 · 舞台」 */
  const nodeLabelShort = voice ? '口播' : stage ? '舞台' : sceneAct ? '场景×动作'
    : storyChain === 'pika' ? '故事Pika' : story ? '故事' : duo ? '双人' : pika ? 'Pika6' : '导演台';
  /** 每镜当前那条任务记录 id：重试会换新的一条，所以按镜号记，提交/失败/完成都往这条上补 */
  const taskIdRef = useRef<Record<number, string>>({});

  /** 舞台画布这套设置每镜到底会做什么：一句话直接显示在界面上，
   *  省得"勾了好几个开关，但不确定到底生效没"。选择组合一改，这行字立刻跟着变。 */
  const stagePlanText = (() => {
    if (!stage) return '';
    const bgName = stageBgMode === 'ref' ? '你的背景图'
      : stageBgMode === 'wangyue' ? '望月仙境空景'
        : stageBgMode === 'juwu' ? '巨物仙境空景' : '融合仙境空景';
    if (stageMode === 'prompt') {
      if (stageBgMode === 'ref') {
        return bgRef
          ? '只提交人物图，场地写进提示词；我的背景图这时只作参考对象、不进像素——想让它真上镜，点「📷 锁景」'
          : '只提交人物图，场地写进提示词（还没连「🎨 背景参考图」，等于自由造景）';
      }
      return `只提交人物图，${bgName}的场景句写进提示词；不烧图、不合成，同一场地跨镜会略有差异`;
    }
    if (stageBgMode === 'ref') {
      return bgRef
        ? '抠像 → 贴进你的背景图 → 只提交这张合成图（首跑多 10~30 秒，同素材自动缓存）'
        : '选了锁景但还没连「🎨 背景参考图」：这一镜会退回只写提示词，先连上背景图再跑';
    }
    return '按模板现拼场景句 → Qwen 出一张 1080P 空景（约 30~90 秒/新场景，同句有缓存）→ 抠像合成 → 只提交合成图';
  })();
  const bgRefName = (stage || pika) ? String(orderedRefs[1]?.data?.imageName || nodeData?.refImage2Name || '') : '';
  /** 口播画布：第二张连进来的图是「📦 产品参考图」，只喂产品特写镜 */
  const prodRef = voice ? String(orderedRefs[1]?.data?.image || nodeData?.refImage2 || '') : '';
  const prodRefName = voice ? String(orderedRefs[1]?.data?.imageName || nodeData?.refImage2Name || '') : '';
  const duoSwap = !!nodeData?.duoSwap;
  /** 上游连着几个「人物参考图」节点（用于提示用户还差几个） */
  const refLinked = orderedRefs.length;
  /** 工作流里角色节点的 id：换工作流版本也能定位 AudioCrop / 分辨率 / 种子 / 合成节点 */
  const [roles, setRoles] = useState({ crop: '177', res: '115', seed: '129', combine: '142', sched: '124' });
  const cancelRef = useRef(false);

  const persist = (patch: Record<string, unknown>) => {
    if (nodeId) useCanvas.getState().setNodeData(nodeId, patch);
  };

  /** 背景锁定是否生效：Pika 导演台 + 勾了锁定 + 真的连了背景图。
   *  生效时场地只认背景图，不再注入场景句。 */
  const bgLockOn = !!(pika && bgLock && bgRef);
  /** 背景锁定走「模板级锁景」：默认模板没被手改过时整段换成 PIKA_BG_COMP_TEMPLATE。
   *  手改过的模板不动（用户的写法优先），只退回「追加一句背景锁」的老路子。 */
  const bgCompTpl = bgLockOn && tpl === DEFAULT_BOT_PROMPT;

  /** Pika 导演台的两个锁定：接到提示词末尾，幂等（换开关先摘旧句）；别的画布原样返回。
   *  背景锁定只有真的连了背景图才注入（否则这句话会让模型去找一张不存在的参考图）；
   *  已经用上锁景模板时这句不再追加，模板里写的比这句更硬。 */
  const pikaLock = (p: string) => (pika ? applyPikaLocks(p, poseLock, bgLockOn && !bgCompTpl) : p);

  /** 刷新页面后，上次停在 running 的镜头已经没有轮询在跑了。
   *  改成 paused：不会显示假进度，也会被「继续生成」接手（有 runId 时先接回服务端原任务）。 */
  const recoveredRef = useRef(false);
  useEffect(() => {
    if (recoveredRef.current) return;
    recoveredRef.current = true;
    // 老画布里保存的旧默认提示词也一起改掉，免得「重新载入画布」后又写回人物服装/俯仰运镜
    const oldPrompt = nodeData?.prompt;
    if (typeof oldPrompt === 'string') {
      let cleaned = stripTextHallucination(stripVerticalMotion(stripOldWardrobe(oldPrompt)));
      // 故事画布：把旧尾句（「融入画面」=虚化）和写死的「浅景深」一起升级成新模板，
      // 并存回节点，避免下次载入又用旧文案
      if (story) cleaned = upgradeStoryTemplate(cleaned);
      if (cleaned !== oldPrompt) persist({ prompt: cleaned });
    }
    let next = shots;
    let changed = false;
    if (shots.some((s) => s.status === 'running')) {
      next = shots.map((s) => (s.status === 'running' ? { ...s, status: 'paused' as BotShotStatus } : s));
      changed = true;
    }
    // 已拆好的镜头也清一遍，免得旧提示词里还残留「仰拍 / 俯拍 / 升降」
    const cleanedShots = next.map((s) => {
      const prompt = stripTextHallucination(stripVerticalMotion(s.prompt || ''));
      const motion = stripTextHallucination(stripVerticalMotion(s.motion || ''));
      const motionLabel = stripTextHallucination(stripVerticalMotion(s.motionLabel || ''));
      return prompt === (s.prompt || '') && motion === (s.motion || '') && motionLabel === (s.motionLabel || '')
        ? s
        : { ...s, prompt, motion, motionLabel };
    });
    if (cleanedShots.some((s, i) => s !== next[i])) changed = true;
    if (!changed) return;
    setShots(cleanedShots);
    persist({ shots: cleanedShots });
  }, []);

  /** 把导演台镜头镜像到全局，底部时间轴在分镜台为空时显示这一份（真实数据仍以节点 data 为准） */
  useEffect(() => {
    if (!nodeId) return;
    useCanvas.getState().setStageShots(nodeId, shots.map((s) => ({
      nodeId, n: s.n, label: s.motionLabel || s.label,
      start: s.start, end: s.end, seconds: s.seconds,
      status: s.status, progress: s.progress, url: s.url,
      prompt: s.prompt, motionLabel: s.motionLabel,
      ...(duo ? { person: s.person || 1 } : {}),
    })));
  }, [nodeId, shots]);

  const pickRef2 = async (file?: File) => {
    if (!file) return;
    setRefBusy(true); setError('');
    try {
      const a = await api.upload('image', file);
      setRefImage2(a.path);
      setRefImage2Name(file.name);
      persist({ refImage2: a.path, refImage2Name: file.name });
    } catch (e: any) { setError(e.message); }
    finally { setRefBusy(false); }
  };
  const clearRef2 = () => {
    setRefImage2(''); setRefImage2Name('');
    persist({ refImage2: '', refImage2Name: '' });
  };

  // MP3 真实时长：决定能拆几镜（不靠猜，进来就读 ffprobe）
  useEffect(() => {
    const p = assets.audio?.path;
    if (!p) { setAudioDur(0); setProbeError(''); return; }
    let alive = true;
    setProbeError('');
    api.probe(p)
      .then((d) => { if (alive) setAudioDur(d.duration || 0); })
      .catch((e: any) => { if (alive) { setAudioDur(0); setProbeError(e.message || '读取时长失败'); } });
    return () => { alive = false; };
  }, [assets.audio?.path]);

  /** 同曲出片索引：按音频内容指纹（md5 前 12 位）记住「这首歌第几镜已经出过片」。
   *  同一首歌重新导入 / 换文件名，指纹不变，算同一首；拆镜时把命中的镜直接标绿可预览。 */
  const [songKey, setSongKey] = useState('');
  const [songIdx, setSongIdx] = useState<Record<string, {
    url: string; name: string; start?: string; end?: string; sceneId?: string; actionId?: string;
  }>>({});
  const songIdxRef = useRef(songIdx);
  songIdxRef.current = songIdx;

  useEffect(() => {
    const p = assets.audio?.path;
    if (!p) { setSongKey(''); setSongIdx({}); return; }
    let alive = true;
    api.songShots(p)
      .then((r) => {
        if (!alive) return;
        setSongKey(r.songKey || '');
        setSongIdx(r.shots || {});
        // 一次性补录：画布里已经有出片的镜（老画布没有索引记录），按「每镜自己的音频」回写。
        // 同一首歌的不同副本指纹相同，所以回写会落到同一条记录里；已有记录的镜不重复写。
        const cur = r.shots || {};
        const nodeShots: BotShot[] = (useCanvas.getState().nodes.find((n: any) => n.id === nodeId)?.data?.shots) || [];
        const groups = new Map<string, BotShot[]>();
        for (const s of nodeShots) {
          if (s.status !== 'done' || !s.url) continue;
          if (cur[String(s.n)]) continue;
          const recAudio = s.audio || p;
          if (!recAudio) continue;
          if (!groups.has(recAudio)) groups.set(recAudio, []);
          groups.get(recAudio)!.push(s);
        }
        if (groups.size) {
          const jobs = [...groups.entries()].map(([audio, list]) => api.saveSongShots(
            audio,
            list.map((s) => ({
              n: s.n, url: s.url, name: s.name, start: s.start, end: s.end,
              sceneId: s.sceneId, actionId: s.actionId,
            })),
          ));
          Promise.all(jobs)
            .then(() => api.songShots(p))
            .then((r2) => { if (alive) setSongIdx(r2.shots || {}); })
            .catch(() => { /* 补录失败不影响当前画面 */ });
        }
      })
      .catch(() => { if (alive) { setSongKey(''); setSongIdx({}); } });
    return () => { alive = false; };
  }, [assets.audio?.path, nodeId]);

  /** 把一首歌的出片记录回填到刚拆出来的分镜上。
   *  认定条件：镜号相同；索引里存了起始时间就必须一致（改过每镜秒数/起点就不算同一镜）；
   *  场景与动作若两边都有也必须一致（重新配对之后不会把别的组合的旧片错挂过来）。 */
  const applySongIdx = (list: BotShot[]): BotShot[] => {
    const idx = songIdxRef.current || {};
    let hitCount = 0;
    const out = list.map((s) => {
      const hit = idx[String(s.n)];
      if (!hit?.url) return s;
      if (hit.start && hit.start !== s.start) return s;
      if (s.sceneId && hit.sceneId && s.sceneId !== hit.sceneId) return s;
      if (s.actionId && hit.actionId && s.actionId !== hit.actionId) return s;
      hitCount += 1;
      return { ...s, status: 'done' as BotShotStatus, progress: 1, url: hit.url, name: hit.name, reused: true };
    });
    if (hitCount) {
      setNotice(`本曲指纹 ${songKey || '—'} 命中 ${hitCount} 镜已出片的产物，已自动标绿接回（点该镜 ▶ 可照常覆盖重跑）。`);
    }
    return out;
  };

  /** 某一镜出片后写进同曲索引（失败不影响出片，索引只是复用缓存） */
  const rememberShot = (shot: BotShot | undefined, primary: { url?: string; name?: string } | undefined) => {
    if (!shot || !primary?.url) return;
    const recAudio = shot.audio || assets.audio?.path;
    if (!recAudio) return;
    const rec = {
      url: primary.url, name: primary.name || '',
      start: shot.start || '', end: shot.end || '',
      sceneId: shot.sceneId || '', actionId: shot.actionId || '',
    };
    const next = { ...(songIdxRef.current || {}), [String(shot.n)]: rec };
    songIdxRef.current = next;
    setSongIdx(next);
    api.saveSongShots(recAudio, [{ n: shot.n, ...rec }])
      .catch(() => { /* 索引写失败不阻断出片 */ });
  };

  // 探测节点角色（AudioCrop / ResolutionSelector / noise_seed / VHS_VideoCombine）
  useEffect(() => {
    if (!workflowId) return;    let alive = true;
    api.workflowNodes(workflowId).then((d) => {
      if (!alive) return;
      const next = { crop: '', res: '', seed: '', combine: '', sched: '' };
      for (const n of d.nodes) {
        if (/AudioCrop/i.test(n.type)) next.crop = n.id;
        else if (/ResolutionSelector/i.test(n.type)) next.res = n.id;
        else if (/VHS_VideoCombine/i.test(n.type)) next.combine = n.id;
        else if (/Scheduler/i.test(n.type) && n.params.some((p) => p.name === 'steps')) next.sched = n.id;
        else if (n.params.some((p) => p.name === 'noise_seed')) next.seed = n.id;
      }
      setRoles({
        crop: next.crop || '177', res: next.res || '115',
        seed: next.seed || '129', combine: next.combine || '142',
        sched: next.sched || '124',
      });
    }).catch(() => { /* 用默认 id 兜底 */ });
    return () => { alive = false; };
  }, [workflowId]);

  const s0 = Math.floor(parseClock(start));
  const remainAll = audioDur ? Math.max(0, Math.floor(audioDur) - s0) : 0;
  // 截取时长留空＝一直做到歌曲结尾；填了就只做这一段（想做 16 秒就填 16）
  const useNum = Number(useSec);
  const total = useSec.trim() && Number.isFinite(useNum) && useNum > 0
    ? Math.min(remainAll, Math.round(useNum)) : remainAll;
  const doneCount = shots.filter((s) => s.status === 'done').length;

  // 分镜耗时统计：H3 与 tela 都会把单镜实际耗时回填到 shot.elapsed（秒）
  const timedShots = shots.filter((s) => s.status === 'done' && Number(s.elapsed) > 0);
  const elapsedSum = timedShots.reduce((a, s) => a + Number(s.elapsed || 0), 0);
  const elapsedAvg = timedShots.length ? elapsedSum / timedShots.length : 0;
  const runningShot = shots.find((s) => s.status === 'running');
  const leftCount = shots.filter((s) => s.status !== 'done').length;
  const etaSec = elapsedAvg > 0 ? elapsedAvg * leftCount : 0;
  const anyRunning = shots.some((s) => s.status === 'running');
  // 每秒钟重绘一次，让「这一镜已经跑了多久」的计时真的在走（不跑的时候不占定时器）
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!anyRunning && !busy) return;
    const t = window.setInterval(() => setTick((n) => n + 1), 1000);
    return () => window.clearInterval(t);
  }, [anyRunning, busy]);

  /** 把画布上当前素材快照进一镜，实现「素材和分镜自动绑定」。
   *  拆镜时写入：每张图/每段音频各自记住自己那一版，之后换上游素材也不会改掉已拆的镜，
   *  保证重跑可复现。空字符串＝当时还没传该素材，运行时回退到画布当前素材（先拆后传也能用）。
   *  双人版 refImage/refImage2 分别是图1/图2，person 字段只决定谁出镜，换人不丢素材。 */
  const snapshotShotAssets = (): Partial<BotShot> => {
    const primary = (duo || pika || storyLike) ? ref1 : (assets.image?.path || '');
    const primaryName = (duo || pika || storyLike) ? ref1Name : (assets.image?.name || '');
    const second = duo ? ref2 : stage ? bgRef : voice ? prodRef : (refImage2 || '');
    const secondName = duo ? ref2Name : stage ? bgRefName : voice ? prodRefName : (refImage2Name || '');
    return {
      refImage: primary,
      refImageName: primaryName,
      refImage2: second,
      refImage2Name: secondName,
      audio: assets.audio?.path || '',
      audioName: assets.audio?.name || '',
    };
  };

  /** 按 MP3 时长拆分镜：整数秒 + 运镜轮换 + 逐镜独立种子。
   *  故事版：先把故事概要润色扩写到 n 段，逐镜用 {story} 拼进提示词。
   *  场景×动作版：按 n 镜排 n 对「场景 × 动作」，同样写进 {story}。 */
  const split = (rerollSeed?: number) => {
    if (!audioDur) { setError(probeError || (voice ? '还没读到配音时长（先在左侧「🎙 口播稿」点生成配音）' : '还没读到 MP3 时长（先在上面选好歌曲）')); return; }
    if (story && !synopsis.trim()) { setError('先写一段故事概要，拆镜时会把它润色改写到每一镜'); return; }
    const avail = total;
    if (avail < 3) { setError('可用时长不足 3 秒，请把起点往前调或加大截取时长'); return; }
    const perSec = Math.max(2, Math.min(20, Math.round(per) || 5));
    // 故事概要里如果贴了一张分镜表（|镜号|时长|画面描述|口播提示|），就以表为准：
    // 镜数＝表的行数、每镜时长＝表里的秒数、镜序＝表里的镜号。用户已经定好镜头，不再替他随机。
    const table = story ? parseShotTable(synopsis) : null;
    let n = count.trim() ? Math.round(Number(count)) : Math.floor(avail / perSec);
    if (table && table.length) n = table.length;
    if (!Number.isFinite(n) || n < 1) n = 1;
    // 不再有 60 镜的天花板：能拆多少镜只由「可用时长」决定，下限是每镜 3 秒（per 更小时按 per）。
    // 以前是「先夹到 60 再一镜一镜往下减」，填 300 会白算 240 次；这里直接算出来。
    const minShot = Math.min(3, perSec);
    // 表驱动的镜数不按时长截断：表里写了几行就做几镜（时长不够时后面的镜会被音频兜到 0 秒，界面会提示）
    if (!table) n = Math.min(n, Math.max(1, Math.floor(avail / minShot)));
    const base = table ? perSec : Math.floor(avail / n);
    // 场景×动作 / 舞台 / 口播版：每次拆镜现取一个时间戳种子（没显式传种子时）。
    // 以前沿用节点里写死的 baseSeed，点一百次「拆镜」也只会拿到同一套组合顺序。
    const planSeed = (sceneAct || stage || voice) ? (rerollSeed ?? freshSeed()) >>> 0 : seed0;
    // 双人（舞台画布 或 场景×动作画布）：景别强制「中景 / 中全景 / 全景」，否则近景必然裁掉一个人
    const duetOn = (stage && stageDuet) || (sceneAct && sceneDuet);
    // 合唱与对唱共用「两人同框」的所有像素约束，只在句尾关系句上不同
    const chorusOn = (stage && stageChorus) || (sceneAct && sceneChorus);
    const vocalWrap = (p: string) => (!duetOn ? p : chorusOn ? applyChorus(p) : applyDuet(p));
    const duetSizes = duetOn ? STAGE_DUET_SIZES : undefined;
    // 背景锁定：景别只放近景~中景（全景要模型自己扩背景，锁不住），运镜也只留构图/机位/运动
    const motionsRaw = buildMotions(n, {
      style: motionStyle, energy: motionEnergy, seed: planSeed,
      sizes: duetSizes || (bgLockOn ? PIKA_BG_LOCK_SIZES : undefined),
      angles: stage ? stageCamSel : undefined,
    });
    const motions = bgLockOn ? motionsRaw.map(bgLockMotion) : motionsRaw;
    // 「🏛 舞台」运镜风格下不再让场景 sizeHint 抬景别：脸优先，否则沙丘/雪山/火山口这类场景
    // 会把池子里的近景全抬成全景（180 个场景里 123 个 hint ≥ 全景），排出来满屏远景。
    const stageSizeOpt = sceneAct && motionStyle === 'stage' ? { ignoreHint: true } : undefined;
    // 故事扩写：一段概要 → n 段逐镜故事，同 seed 可复现
    const beats = story && !flf ? expandStory(synopsis, n, planSeed, motions.map((m) => m.size)) : [];
    // 故事画布 · 首尾帧：先立 4 幕叙事弧线，再给每镜一条「角色动线 + 运镜」，首帧/尾帧从动线反推。
    // 贴了分镜表时改走表驱动：镜号/时长/画面描述按表来，只由引擎决定要不要合成人物。
    const sbPlan = (story && (flf || table))
      ? (table ? planTableStory(table, planSeed) : planStoryboard(synopsis, n, planSeed))
      : null;
    // 场景×动作：n 镜排 n 对模板，用上面的时间种子；传 rerollSeed 用于「重抽」换一套组合
    const pairs: SceneActionPair[] = sceneAct ? planSceneActions(n, planSeed, sceneDuet ? duetPickOpts : pickOpts) : [];
    // 舞台画布：动作与道具勾上即每镜都有，相邻两镜不撞
    // 关掉背景大屏后，「LED 大屏」这件现场道具会把屏幕又塞回画面：这一镜改抽其它道具，别把这一镜的道具留空
    const stageBeats = stage ? planStageBeats(n, planSeed, actionCat || STAGE_ACTION_CAT, stageActsOn, stagePropsOn, micArg).map((b, i) => swapNoScreen(b, i, stageScreen)) : [];
    // 双人：右边那位单独排一套动作（换一根盐），两人同一镜不会撞同一个招
    const stageBeatsR = stage && stageDuet
      ? planStageBeats(n, (planSeed ^ 0x9e3779b9) >>> 0, actionCat || STAGE_ACTION_CAT, stageActsOn, false, micArg)
      : [];
    // 表情：与身段各自独立的时间种子（换一根盐），一轮内不重复、相邻不撞；双人同镜共用同一表情
    const stageFacesPlan = stage && stageFaces ? planStageFaces(n, (planSeed ^ 0x5bd1e995) >>> 0) : [];
    // 口播画布：中景半身 / 全景全身 / 产品特写 三档轮换，第 1 镜必半身
    const voPlans = voice ? planVoiceShots(n, planSeed, !!prodRef, voBgOn, voKindMode) : [];
    // 口播画布「随机换背景」：按时间种子逐镜发一条场景（相邻不撞，池子用完才回环）
    const voScenePlans: VoScene[] = voice && voBgOn ? planVoiceScenes(n, planSeed, voBgCat || undefined) : [];
    // 视频风格：拆镜这一刻按时间种子排一套（随机模式下前三镜保证三种不同风格）
    const styles = ((sceneAct || stage || voice) && styleOn)
      ? planVideoStyles(n, (planSeed ^ 0x5bf03635) >>> 0, styleId === 'auto' ? '' : styleId)
      : [];

    const list: BotShot[] = [];
    let cur = s0;
    for (let i = 0; i < n; i++) {
      // 末尾一镜吃掉剩余时长；表驱动时每镜按表里的秒数走（表比音频长就截到剩余，短就留白）
      const rowSec = table ? Math.max(1, Math.round(table[i]?.sec || perSec)) : base;
      const len = i === n - 1
        ? (table ? Math.max(1, Math.min(rowSec, (s0 + avail) - cur)) : (s0 + avail) - cur)
        : (table ? Math.max(1, Math.min(rowSec, (s0 + avail) - cur)) : base);
      if (len <= 0) break;
      const pair = pairs[i];
      const act = stageBeats[i]?.act || undefined;
      const prop: StageProp | null = stageBeats[i]?.prop || null;
      const face = stageFacesPlan[i] || undefined;
      const vo = voPlans[i];
      const voScene = voScenePlans[i];
      const m0 = voice ? (vo?.motion || motions[i]) : sceneAct ? sceneMotion(motions[i], pair?.sceneId, stageSizeOpt) : motions[i];
      // 锁景（望月/巨物/融合）的场地里没人也没乐队：把依赖人群的机位运动换成空场版，避免提示词自相矛盾。
      // 语词造景时场地本身就是「有人在唱」，空场版反而不对，所以只在 plate 模式换。
      const m = stage && stageMode === 'plate' && stageBgMode !== 'ref' ? emptyStageMotion(m0) : m0;
      // 双人版：镜1图1、镜2图2、镜3图1…依次交替，随后每镜可手动改
      const person: 1 | 2 = duo ? (i % 2 === 0 ? 1 : 2) : 1;
      // 口播画布：场景句写进 {story} 的最前面（英文，H3 会把中文当台词念）。
      // 产品特写镜不吃场景：它只认图2 的产品 + 干净台面，塞场景会把标签糊掉、也没必要（实测提示词会打架）
      const scenePart = voice && vo?.kind !== 'product' ? voSceneEn(voScene) : '';
      // 产品入画：半身/全身镜也把产品写进画面（手里拿着或摆在身前），产品特写镜本来就只吃图2，不重复写
      const prodPart = voice && voProdIn && !!prodRef && vo?.kind !== 'product' ? VOICE_PRODUCT_BEAT : '';
      const beatText = voice
        ? [scenePart, vo?.en || '', prodPart].filter(Boolean).join(' ')
        : story ? (sbPlan ? sbPlan.shots[i]?.beat || '' : beats[i]?.text || '')
          : stage ? (stageChorus
            ? stageBeatEnChorus(act, prop, face)
            : (stageDuet ? stageBeatEnDuet(act, stageBeatsR[i]?.act || null, prop, face) : stageBeatEn(act, prop, face)))
            : pair ? (sceneAct && sceneDuet
              ? (sceneChorus
                // 合唱：两人同一套动作（右边不再另抽一条），句尾压同向同步
                ? sceneBeatDuet(
                  pair.sceneEn, pair.actionEn, pair.actionEn,
                )
                : sceneBeatDuet(
                  pair.sceneEn, pair.actionEn,
                  duetRightFor(planSeed, i, pair.actionId, actionCat)
                    ?.en || 'sings the same line a half beat behind the other, weight easing onto the other hip',
                ))
              : pair.text)
              : '';
      // 首尾帧模式的景别/运镜由故事引擎决定（它要保证首尾两帧同景别、同背景），
      // 所以这里用它的结果覆盖运镜池给的景别，避免「故事说中景、模板写全景」打架
      const sbShot = sbPlan?.shots[i];
      const mUsed: Motion = !sbShot ? m : {
        ...m,
        text: `${sbShot.camera} (${sbShot.sizeCn === '近景' ? 'medium close' : sbShot.sizeCn === '中全景' ? 'medium wide' : 'medium'} shot)`,
        label: sbShot.sizeCn,
        size: sbShot.sizeCn,
      };
      // 产品特写用产品模板；勾了随机换背景时把默认「同一间房」模板换成「灰底替换成场景」模板（手改过的模板不动）
      // Pika 导演台勾了背景锁定：默认模板整段换成锁景模板（场地＝图1，不给模型重建舞台的入口）
      const tplUse = bgCompTpl ? PIKA_BG_COMP_TEMPLATE
        : voice && vo?.kind === 'product' ? DEFAULT_VOICE_PROMPT_PRODUCT
          : (voice && voBgOn && tpl === DEFAULT_VOICE_PROMPT) ? DEFAULT_VOICE_PROMPT_SCENE
            : tpl;
      // 首尾帧模式用全英文模板：故事/动线/运镜都是英文句，混进旧的中文模板会把整段读成台词
      const tplSb = (story && (flf || table) && tpl === DEFAULT_STORY_PROMPT) ? DEFAULT_STORYBOARD_PROMPT : tpl;
      const rawPrompt = (sceneAct || stage || voice) ? fillSceneActPrompt(tplUse, m, beatText)
        : story ? (sbShot ? fillStoryboardPrompt(tplSb, mUsed, sbShot) : fillStoryTemplate(tpl, mUsed, beatText, sceneForPrompt)) : fillTemplate(tpl, m, sceneForPrompt);
      const st = styles[i];
      // 双人：拆镜这一刻就把提示词转成双人版，界面里看到的＝实际提交给模型的那一段
      const styled = st ? applyStyle(rawPrompt, st.id) : rawPrompt;
      // Pika 导演台：姿态锁定 / 背景锁定的句子接在这里（幂等），其它画布原样返回
      const promptFinal = vocalWrap(stageSetOf(pikaLock(styled)));
      // 记下「模板 + 自动装配结果」：重排只重建槽位，手改过的提示词才退回字符串替换
      const promptTpl = (sceneAct || stage || voice) ? tplUse : undefined;
      list.push({
        n: i + 1,
        label: `镜${i + 1} · ${voice ? (vo?.cn || '半身') : mUsed.label}${voice && voScene && vo?.kind !== 'product' ? ` · ${voScene.name}` : ''}${duo ? ` · 图${person}` : ''}${stage && act ? ` · ${act.name}` : ''}${stage && face ? ` · ${face.name}` : ''}${stage && prop ? ` · ${prop.name}` : ''}${st ? ` · ${st.cn}` : ''}${sceneAct && sceneDuet ? (sceneChorus ? ' · 合唱' : ' · 对唱') : ''}${stage && stageDuet ? (stageChorus ? ' · 合唱' : ' · 对唱') : ''}${(stage || sceneAct) ? (stage ? (stageMode === 'plate' ? ' · 锁景' : ' · 造景') : (sceneMode === 'plate' ? ' · 锁景' : ' · 造景')) : ''}${sbShot ? ` · ${sbShot.place.cn}${sbShot.mode === 'empty' ? '·造景·空镜' : sbShot.mode === 'pose' ? '·造景·姿态' : '·锁景·首尾帧'}${sbShot.perf ? `${sbShot.perfKind === 'cam' ? '·🎥' : sbShot.perfKind === 'none' ? '·✍?' : '·✍'}${sbShot.perf.slice(0, 8)}` : ''}` : ''}`,
        start: clock(cur), end: clock(cur + len), seconds: len,
        prompt: promptFinal,
        promptTpl,
        promptAuto: promptFinal,
        motion: mUsed.text,
        motionLabel: mUsed.label,
        camName: mUsed.angleName,
        seed: planSeed + i,
        status: 'idle',
        person,
        story: beatText,
        ...(voice && vo ? { voKind: vo.kind } : {}),
        ...(sbShot
          ? {
            ffScene: sbShot.scene, ffFirst: sbShot.first, ffLast: sbShot.last,
            ffXoff: sbShot.xoff, ffScale: sbShot.scale,
            ...(sbShot.mode ? { ffMode: sbShot.mode, ffPic: sbShot.pic, ffAct: sbShot.perf, ffActHit: sbShot.perfHit, ffActKind: sbShot.perfKind, ffLine: sbShot.line } : {}),
          }
          : {}),
        ...(voice && vo ? { voKind: vo.kind } : {}),
        ...(voice && voScene && vo?.kind !== 'product'
          ? { voSceneId: voScene.id, voSceneName: voScene.name, voSceneEn: voScene.en }
          : {}),
        ...(st ? { videoStyleId: st.id, videoStyleName: st.cn } : {}),
        ...(pair
          ? { sceneId: pair.sceneId, sceneName: pair.sceneName, actionId: pair.actionId, actionName: pair.actionName }
          : {}),
        ...(stage && act ? { actionId: act.id, actionName: act.name } : {}),
        ...(stage && face ? { faceId: face.id, faceName: face.name } : {}),
        ...(stage && prop ? { propId: prop.id, propName: prop.name } : {}),
        // 素材自动绑定：拆镜那一刻的图与音频写进每一镜，后续可逐镜手改
        ...snapshotShotAssets(),
      });
      cur += len;
    }
    setResult(null);
    setError('');
    setNotice('');
    setOpen(null);
    // 同曲指纹回填：这首歌之前出过片的镜，直接接回来标绿（镜号 + 场景/动作都对得上才认）
    const filled = applySongIdx(list);
    setShots(filled);
    // 首尾帧模式：整条故事（中文）留在节点上，关掉页面再打开还能读
    const planSave = sbPlan ? { story: sbPlan.story, acts: sbPlan.acts.map((a) => ({ cn: a.cn, placeCn: a.placeCn, from: a.from, to: a.to })) } : null;
    setStoryPlan(planSave);
    if (planSave) persist({ storyPlan: planSave });
    // 场景×动作版把这次的时间种子写回节点：界面「基准种子」与实际一致，重跑也复现这一批
    if ((sceneAct || stage || voice) && planSeed !== seed0) setSeed0(planSeed);
    persist({
      shots: filled, result: null, audioStart: start, shotSeconds: perSec, shotCount: count, useSeconds: useSec,
      megapixels: mp, steps, aspect, baseSeed: planSeed, prompt: tpl, autoStitch, title, fade, outputName,
      motionStyle, motionEnergy, scene, synopsis, retry,
      ...(voice ? { voBgOn, voBgCat, voKindMode, voProdIn } : {}),
    });
    // 拆分后节点会突然变高，重新取景一次，否则底部按钮会被视口裁掉
    window.setTimeout(() => fitView({ padding: 0.1, duration: 450 }), 260);
  };

  const updateAt = (idx: number, patch: Partial<BotShot>) =>
    setShots((prev) => prev.map((s, i) => (i === idx ? { ...s, ...patch } : s)));

  /** 给某一镜换素材：只改这一镜的绑定快照，其它镜与画布素材都不动。
   *  换完把该镜状态清空（重跑标记）：点 ▶ 直接用新素材重新提交。 */
  const onSwapAsset = async (file?: File) => {
    const pick = assetPickRef.current;
    assetPickRef.current = null;
    setAssetPick(null);
    if (!file || !pick) return;
    try {
      const a = await api.upload(pick.kind, file);
      const patch: Partial<BotShot> = pick.kind === 'image'
        ? { refImage: a.path, refImageName: file.name }
        : { audio: a.path, audioName: file.name };
      updateAt(pick.i, { ...patch, status: 'idle', url: undefined, name: undefined, runId: undefined, error: undefined });
    } catch (e: any) { setError(`更换素材失败：${e.message}`); }
  };
  const clearShotAsset = (i: number, kind: 'image' | 'audio') => {
    // 清除＝回退到画布当前素材（拆镜前的默认行为）
    updateAt(i, kind === 'image'
      ? { refImage: '', refImageName: '' }
      : { audio: '', audioName: '' });
  };

  /** 把新运镜写回某一镜：能定位到旧运镜就原地替换，否则按模板重拼（提示词已被手改过的情况）。
   *  故事版 / 场景×动作版重拼时用该镜已扩写/手改的文字，保证重排运镜不会丢内容。 */
  const applyMotion = (shot: BotShot, m: Motion): Partial<BotShot> => {
    const tplUse = voice && shot.voKind === 'product' ? DEFAULT_VOICE_PROMPT_PRODUCT : tpl;
    const rebuilt = (sceneAct || stage || voice) ? fillSceneActPrompt(tplUse, m, shot.story || '')
      : story ? fillStoryTemplate(tpl, m, shot.story || '', sceneForPrompt) : fillTemplate(tpl, m, sceneForPrompt);
    // 跳切/荷兰倾斜会改写模板里「单镜不切」「不要倾斜」那几句；
    // 换运镜时如果这个要求变了，原地替换会把旧的那套约束留在提示词里，只能按模板重拼
    const cutOf = (txt: string) => /跳切|jump cut/i.test(txt);
    const dutchOf = (txt: string) => /荷兰倾斜|荷兰式|dutch tilt/i.test(txt);
    const swapped = cutOf(shot.motion || '') !== cutOf(m.text) || dutchOf(shot.motion || '') !== dutchOf(m.text);
    // 双人：重拼出来的模板又是单数开场句，重排运镜后必须再过一遍双人改写
    const duetFix = (p: string) => vocalize(stageSetOf(p));
    // 重排运镜只换机位/景别，风格句要跟着这一镜走（先剥再拼，避免叠成两条）
    // 有模板且未手改：直接按槽位重建（比 replace 旧运镜句更稳，运镜句里常带括号与逗号）
    const pAuto = pikaLock(duetFix(
      (!swapped && shot.promptTpl && shot.prompt === shot.promptAuto)
        ? applyStyle(fillSceneActPrompt(shot.promptTpl, m, shot.story || ''), shot.videoStyleId || '')
        : (!swapped && shot.motion && shot.prompt.includes(shot.motion))
          ? applyStyle(shot.prompt.replace(shot.motion, () => m.text), shot.videoStyleId || '')
          : applyStyle(rebuilt, shot.videoStyleId || '')));
    return {
      label: voice ? `镜${shot.n} · ${VO_KIND_CN[shot.voKind || 'half']}${shot.videoStyleName ? ` · ${shot.videoStyleName}` : ''}`
        : `镜${shot.n} · ${m.label}${shot.videoStyleName ? ` · ${shot.videoStyleName}` : ''}`,
      motion: m.text,
      motionLabel: m.label,
      camName: m.angleName,
      prompt: pAuto,
      // 手改过的镜：这一轮只替换了运镜句，保留原「自动版」指纹，后续重排仍不会覆盖手改
      promptAuto: (shot.promptTpl && shot.prompt === shot.promptAuto) ? pAuto : shot.promptAuto,
    };
  };

  /** 重排全部运镜：只换景别/机位/运动，区间与种子不动，已生成的片段仍然有效 */
  const rerollMotions = () => {
    if (!shots.length) return;
    if (voice) {
      const next = shots.map((s, i) => ({ ...s, ...applyMotion(s, voiceMotionFor(s.voKind || 'half', (freshSeed() + i * 7919) >>> 0)) }));
      setShots(next); persist({ shots: next });
      return;
    }
    const msRaw = buildMotions(shots.length, {
      style: motionStyle, energy: motionEnergy, seed: freshSeed(),
      sizes: ((stage && stageDuet) || (sceneAct && sceneDuet)) ? STAGE_DUET_SIZES : (bgLockOn ? PIKA_BG_LOCK_SIZES : undefined),
      angles: stage ? stageCamSel : undefined,
    });
    const ms = bgLockOn ? msRaw.map(bgLockMotion) : msRaw;
    const next = shots.map((s, i) => ({
      ...s,
      ...applyMotion(s, sceneAct
        ? sceneMotion(ms[i], s.sceneId, motionStyle === 'stage' ? { ignoreHint: true } : undefined)
        : ms[i]),
    }));
    setShots(next);
    persist({ shots: next });
  };

  /** 只换机位：景别与运动一个不动，只在勾选的机位池里重新分配（最近三镜不撞）。
   *  用来「这套景别排得挺好，就是机位单调」，以及改完机位池后立即生效。 */
  const rerollCameras = () => {
    if (!shots.length || !stage) return;
    const pool = MOTION_ANGLE.filter((p) => stageCamSel.includes(p.name));
    if (!pool.length) return;
    let st = freshSeed();
    const rand = (n: number) => { st = (st * 1664525 + 1013904223) >>> 0; return st % n; };
    const used: string[] = [];
    const next = shots.map((s) => {
      const cand = pool.filter((p) => !used.slice(-3).includes(p.name));
      const arr = cand.length ? cand : pool;
      const pick = arr[rand(arr.length)];
      used.push(pick.name);
      const old = s.camName ? MOTION_ANGLE.find((p) => p.name === s.camName) : undefined;
      // 提示词里机位是独立一段（景别，机位，运动），能定位到就原位替换，定位不到只更新标注
      const text = old && old.text && (s.motion || '').includes(old.text)
        ? (s.motion || '').replace(old.text, pick.text)
        : (s.motion || '');
      return { ...s, camName: pick.name, motion: text };
    });
    setShots(next);
    persist({ shots: next });
  };

  /** 只重抽某一条的运镜，用来救「这一镜机位不好看」 */
  const rerollShot = (idx: number) => {
    const shot = shots[idx];
    if (!shot) return;
    if (voice) {
      const m = voiceMotionFor(shot.voKind || 'half', freshSeed());
      const next = shots.map((s, i) => (i === idx ? { ...s, ...applyMotion(s, m) } : s));
      setShots(next); persist({ shots: next });
      return;
    }
    // 背景锁定时景别池收窄，且每条运镜都压成「纯构图 + 机位 + 运动」
    const pickM = (sd: number) => {
      const raw = buildMotions(1, {
        style: motionStyle, energy: motionEnergy, seed: sd,
        sizes: ((stage && stageDuet) || (sceneAct && sceneDuet)) ? STAGE_DUET_SIZES : (bgLockOn ? PIKA_BG_LOCK_SIZES : undefined),
        angles: stage ? stageCamSel : undefined,
      })[0];
      return bgLockOn ? bgLockMotion(raw) : raw;
    };
    let m = pickM((freshSeed() ^ (idx * 7919)) >>> 0);
    // 骰子偶尔会抽回原来那条，重试几次，避免「点了没反应」的错觉
    for (let k = 0; k < 4 && m.text === shot.motion; k++) m = pickM((freshSeed() + (k + 1) * 104729) >>> 0);
    // 场景×动作版：按场景的景别下限（地标要够远）把镜头拉开，动作幅度也吃得下；
    // 但「🏛 舞台」风格例外——脸优先，不认场景下限，否则单镜一换就跳到全景
    if (sceneAct) m = sceneMotion(m, shot.sceneId, motionStyle === 'stage' ? { ignoreHint: true } : undefined);
    const next = shots.map((s, i) => (i === idx ? { ...s, ...applyMotion(s, m) } : s));
    setShots(next);
    persist({ shots: next });
  };

  /** 口播画布：重抽「三档镜头」排布（区间/种子不动，只换每镜是什么镜头），并顺手换一组机位。
   *  勾了随机换背景时连场景一起重抽，保证新镜头类型配新场景，不会出现「产品特写却挂着场景名」。 */
  const rerollVoKinds = () => {
    if (!voice || !shots.length) return;
    const seed = freshSeed();
    const plan = planVoiceShots(shots.length, seed, !!prodRef, voBgOn, voKindMode);
    const scenes = voBgOn ? planVoiceScenes(shots.length, seed, voBgCat || undefined) : [];
    const next = shots.map((s, i) => {
      // 产品特写镜不挂场景（只认图2 的产品 + 干净台面）
      if (s.voKind === 'product') return s;
      const v = plan[i];
      const isProd = v.kind === 'product';
      const sc = isProd ? undefined : scenes[i];
      const scenePart = voSceneEn(sc);
      const story = `${scenePart}${scenePart ? ' ' : ''}${v.en}`;
      const tplUse = v.kind === 'product' ? DEFAULT_VOICE_PROMPT_PRODUCT
        : (voBgOn && tpl === DEFAULT_VOICE_PROMPT) ? DEFAULT_VOICE_PROMPT_SCENE : tpl;
      const pVo = applyStyle(fillSceneActPrompt(tplUse, v.motion, story), s.videoStyleId || '');
      return {
        ...s,
        voKind: v.kind,
        voSceneId: sc?.id, voSceneName: sc?.name, voSceneEn: sc?.en,
        story,
        motion: v.motion.text, motionLabel: v.motion.label,
        label: `镜${s.n} · ${v.cn}${sc ? ` · ${sc.name}` : ''}${s.videoStyleName ? ` · ${s.videoStyleName}` : ''}`,
        prompt: pVo,
        promptTpl: tplUse,
        promptAuto: pVo,
        status: 'idle' as BotShotStatus, url: undefined, name: undefined, runId: undefined, error: undefined, progress: 0,
      };
    });
    setShots(next); persist({ shots: next });
  };

  /** 口播画布「随机换背景」：只换背景，镜头类型 / 区间 / 种子 / 机位都不动。
   *  提示词里定位旧的 Setting 句原地替换；找不到（被手改过）就按模板整段重拼。 */
  const rerollVoBg = () => {
    if (!voice || !voBgOn || !shots.length) return;
    const scenes = planVoiceScenes(shots.length, freshSeed(), voBgCat || undefined);
    const next = shots.map((s, i) => {
      const sc = scenes[i];
      if (!sc) return s;
      const oldEn = s.voSceneEn || '';
      const story = oldEn && (s.story || '').includes(oldEn)
        ? (s.story || '').replace(oldEn, () => sc.en)
        : `${voSceneEn(sc)} ${s.story || ''}`.trim();
      const tplUse = s.voKind === 'product' ? DEFAULT_VOICE_PROMPT_PRODUCT
        : (tpl === DEFAULT_VOICE_PROMPT ? DEFAULT_VOICE_PROMPT_SCENE : tpl);
      const auto = s.promptAuto === undefined || s.prompt === s.promptAuto;
      const pBg = (oldEn && auto && s.prompt.includes(oldEn))
        ? s.prompt.replace(oldEn, () => sc.en)
        : applyStyle(fillSceneActPrompt(s.promptTpl || tplUse, motionOf(s), story), s.videoStyleId || '');
      return {
        ...s,
        voSceneId: sc.id, voSceneName: sc.name, voSceneEn: sc.en,
        story,
        label: `镜${s.n} · ${VO_KIND_CN[(s.voKind || 'half') as VoKind]} · ${sc.name}${s.videoStyleName ? ` · ${s.videoStyleName}` : ''}`,
        prompt: pBg,
        promptTpl: s.promptTpl || tplUse,
        promptAuto: auto ? pBg : s.promptAuto,
        status: 'idle' as BotShotStatus, url: undefined, name: undefined, runId: undefined, error: undefined, progress: 0,
      };
    });
    setShots(next); persist({ shots: next });
  };

  /** 口播画布「随机换背景」：人物先抠像贴纯灰底（同一张图只抠一次），
   *  这样原图的房间/餐桌不会带进每一镜，场景完全由提示词重建。抠失败就退回原图并提示。 */
  const ensureCutout = async (src: string): Promise<string> => {
    if (!src) return src;
    if (voCutout && voCutoutSrc === src) return voCutout;
    try {
      const r = await api.cutoutPerson({ person: src, width: params.width, height: params.height });
      setVoCutout(r.path);
      setVoCutoutSrc(src);
      persist({ voCutout: r.path, voCutoutSrc: src });
      return r.path;
    } catch (e: any) {
      setNotice(`抠像没成功（${e?.message || '未知原因'}），这一镜先用原图生成`);
      return src;
    }
  };

  /** 锁景类分支的公共骨架：空景（可复用镜上已生成的）→ 人物合成 → 返回 base。
   *
   *  望月 / 巨物 / 融合 / 场景锁景原本各写了 ~60 行几乎相同的代码：改一次缓存键要改五遍，
   *  而且只有「背景参考图」那条会标 degraded，其余三条合成失败时镜卡仍是绿的（实测漏过）。
   *  统一到这里，一处修全改；失败一律 failed=true，由调用方把这一镜标成 degraded。 */
  const ensureComposed = async (o: {
    n: number; label: string; bgPrompt: string; negative: string; person: string;
    prefix?: string; fgScale?: number; cacheKey: string;
    cachedBase?: string; cachedBg?: string; seed: number;
  }): Promise<{ base: string; bgPath: string; failed: boolean }> => {
    if (o.cachedBase) return { base: o.cachedBase, bgPath: o.cachedBg || '', failed: false };
    try {
      setNotice(`镜${o.n} ${o.label}：正在生背景图（约 30~60 秒）`);
      const bgPath = o.cachedBg || (await api.stageBackdrop({
        prompt: o.bgPrompt, negative: o.negative, seed: o.seed,
        width: params.width, height: params.height,
        ...(o.prefix ? { prefix: o.prefix } : {}),
      })).path;
      setNotice(`镜${o.n} ${o.label}：背景图出来了，正在把人物合成进去`);
      const c = await api.stageComposite({
        person: o.person, relight: stageRelight, bg: bgPath,
        width: params.width, height: params.height, keepProps: stageKeepProps,
        ...(o.fgScale ? { fgScale: o.fgScale } : {}),
      });
      return { base: c.path, bgPath, failed: false };
    } catch (e: any) {
      setNotice(`镜${o.n} ${o.label}没做成（${e?.message || '未知原因'}），这一镜退回「描述场景」模式`);
      return { base: '', bgPath: '', failed: true };
    }
  };

  /** 场景×动作版：用某一镜已存的运镜拼一个 Motion，供重拼提示词用（没存就退回空运镜） */
  const motionOf = (s: BotShot): Motion => ({
    label: s.motionLabel || '', text: s.motion || '', size: '', angle: '', move: '',
  });

  /** 重排某镜的提示词：优先按「模板 + 槽位」重建，手改过的才做安全替换。
   *
   *  为什么不再对全文 replace：
   *    1. `prompt.replace(story, 新文)` 只换第一处；story 与场景句有重叠片段时会错位；
   *    2. 新文里出现 `$&`、`$1` 时，替换串会被当成替换模式，实测吞字；
   *    3. 用户在镜卡手改过提示词后，`includes(story)` 往往判假，旧代码会改用全局模板整段重生成，手改全丢。
   *  现在：模板在且未手改 → 重建；手改过 → 函数式替换（`$` 不做特殊解释），保留手改。 */
  const rebuildPrompt = (shot: BotShot, storyText: string, m: Motion): { prompt: string; promptAuto: string } => {
    const auto = shot.promptAuto === undefined || shot.prompt === shot.promptAuto;
    if (shot.promptTpl && auto) {
      let p = applyStyle(fillSceneActPrompt(shot.promptTpl, m, storyText), shot.videoStyleId || '');
      p = vocalize(stageSetOf(p));
      return { prompt: p, promptAuto: p };
    }
    // 手改过：只做安全替换，指纹保持「旧自动版」或旧 prompt，下一轮仍然认得这是手改的
    if (shot.prompt && shot.story && shot.prompt.includes(shot.story)) {
      return {
        prompt: applyStyle(shot.prompt.replace(shot.story, () => storyText), shot.videoStyleId || ''),
        promptAuto: shot.promptAuto ?? shot.prompt,
      };
    }
    let p = applyStyle(fillSceneActPrompt(shot.promptTpl || tpl, m, storyText), shot.videoStyleId || '');
    p = vocalize(stageSetOf(p));
    return { prompt: p, promptAuto: p };
  };

  /** 场景×动作版：把一对模板写回某一镜（提示词能定位到旧文字就原地替换，否则按模板重拼）。
   *  写进 shot.story 的是**英文**整段（Setting / Action），因为提示词必须全英文（02 §0）。 */
  const applyPair = (shot: BotShot, pair: {
    sceneId: string; sceneName: string; sceneEn: string;
    actionId: string; actionName: string; actionEn: string;
  }): Partial<BotShot> => {
    // 双人：动作段照样拆成左右两条，右动作用 shot.seed + 镜号现算（与拆镜那一轮的结果一致）
    const text = sceneAct && sceneDuet
      ? sceneBeatDuet(
        pair.sceneEn, pair.actionEn,
        duetRightFor(Number(shot.seed) || 0, shot.n - 1, pair.actionId, actionCat)
          ?.en || 'sings the same line a half beat behind the other, weight easing onto the other hip',
      )
      : pairEnText(pair);
    const rebuilt = rebuildPrompt(shot, text, motionOf(shot));
    return {
      story: text,
      sceneId: pair.sceneId, sceneName: pair.sceneName, actionId: pair.actionId, actionName: pair.actionName,
      prompt: rebuilt.prompt,
      promptAuto: rebuilt.promptAuto,
      // 换了场景与动作＝换了一条片段，清掉重跑标记，点 ▶ 直接用新内容重跑
      status: 'idle', url: undefined, name: undefined, runId: undefined, error: undefined, progress: 0,
    };
  };

  /** 重抽全部「场景 × 动作」：区间、种子、运镜都不动，只换这一批配对（尽量避开已用过的组合） */
  const rerollPairs = () => {
    if (!shots.length || !sceneAct) return;
    const used: string[] = [];
    const pairs = planSceneActions(shots.length, freshSeed(), sceneDuet ? duetPickOpts : pickOpts);
    const next = shots.map((s, i) => {
      let p = pairs[i];
      // 抽到的组合在本片里已经出现过就再抽一次（最多 6 次），保证这一批不撞旧镜
      let guard = 0;
      while (used.includes(`${p.sceneId}|${p.actionId}`) && guard < 6) {
        p = planSceneActions(shots.length, (freshSeed() + ++guard * 104729) >>> 0, sceneDuet ? duetPickOpts : pickOpts)[i];
      }
      used.push(`${p.sceneId}|${p.actionId}`);
      return { ...s, ...applyPair(s, p) };
    });
    setShots(next);
    persist({ shots: next });
  };

  /** 只重抽某一镜的场景 × 动作：避开这一镜原来的场景/动作，也不与其它镜重复 */
  const rerollPairAt = (idx: number) => {
    const shot = shots[idx];
    if (!shot || !sceneAct) return;
    const usedKeys = shots.filter((_, i) => i !== idx).map((s) => `${s.sceneId}|${s.actionId}`);
    const pair = rerollPair((freshSeed() ^ (idx * 7919)) >>> 0, usedKeys, shot.sceneId || '', shot.actionId || '', sceneDuet ? duetPickOpts : pickOpts);
    if (!pair) return;
    const next = shots.map((s, i) => (i === idx ? { ...s, ...applyPair(s, pair) } : s));
    setShots(next);
    persist({ shots: next });
  };

  /** 舞台画布：把某一镜改成「指定动作 + 指定表情 + 指定道具」（都可以为空），提示词里就地替换旧的段落 */
  const applyStageBeat = (
    shot: BotShot, act: ActionTemplate | null, prop: StageProp | null, face: ActionTemplate | null = null,
  ): Partial<BotShot> => {
    const text = stage && stageChorus ? stageBeatEnChorus(act, prop, face) : stageBeatEn(act, prop, face);
    const parts = [`镜${shot.n}`, shot.motionLabel || ''];
    if (act) parts.push((stage && stageChorus ? '两人·' : '') + act.name);
    if (face) parts.push(face.name);
    if (prop) parts.push(prop.name);
    const rbBeat = rebuildPrompt(shot, text, motionOf(shot));
    return {
      story: text,
      actionId: act?.id,
      actionName: act?.name,
      faceId: face?.id,
      faceName: face?.name,
      propId: prop?.id,
      propName: prop?.name,
      label: parts.filter(Boolean).join(' · '),
      prompt: rbBeat.prompt,
      promptAuto: rbBeat.promptAuto,
      status: 'idle', url: undefined, name: undefined, runId: undefined, error: undefined, progress: 0,
    };
  };

  /** 舞台画布·双人版：左右各一个动作 + 共用一个道具，标签写成「左：X / 右：Y」方便人工核对 */
  const applyStageBeatDuet = (
    shot: BotShot, actL: ActionTemplate | null, actR: ActionTemplate | null, prop: StageProp | null,
    face: ActionTemplate | null = null,
  ): Partial<BotShot> => {
    const text = stage && stageChorus ? stageBeatEnChorus(actL, prop, face) : stageBeatEnDuet(actL, actR, prop, face);
    const parts = [`镜${shot.n}`, shot.motionLabel || ''];
    if (actL) parts.push(`左·${actL.name}`);
    if (actR && !(stage && stageChorus)) parts.push(`右·${actR.name}`);
    if (face) parts.push(face.name);
    if (prop) parts.push(prop.name);
    // 按模板重建会带回「唯一的歌手」这种单数开场句，双人版必须再走一遍双人改写（幂等）
    const rbDuet = rebuildPrompt(shot, text, motionOf(shot));
    const pDuet = vocalize(stageSetOf(rbDuet.prompt));
    return {
      story: text,
      actionId: actL?.id,
      actionName: actL ? `左·${actL.name}${actR && !(stage && stageChorus) ? ` / 右·${actR.name}` : ''}` : (actR ? `右·${actR.name}` : undefined),
      faceId: face?.id,
      faceName: face?.name,
      propId: prop?.id,
      propName: prop?.name,
      label: parts.filter(Boolean).join(' · '),
      prompt: pDuet,
      promptAuto: pDuet,
      status: 'idle', url: undefined, name: undefined, runId: undefined, error: undefined, progress: 0,
    };
  };

  /** 换本镜动作（表情与道具保留） */
  const applyStageAct = (shot: BotShot, act: ActionTemplate): Partial<BotShot> => {
    const faceNow = shot.faceId ? actionsOf(FACE_ACTION_CAT).find((a) => a.id === shot.faceId) || null : null;
    return applyStageBeat(shot, act, STAGE_PROPS.find((p) => p.id === shot.propId) || null, faceNow);
  };

  /** 换本镜表情（动作与道具保留） */
  const applyStageFace = (shot: BotShot, face: ActionTemplate): Partial<BotShot> =>
    applyStageBeat(shot, actionsOf(actionCat || STAGE_ACTION_CAT).find((a) => a.id === shot.actionId) || null,
      STAGE_PROPS.find((p) => p.id === shot.propId) || null, face);

  /** 按当前复选框重排整片：勾掉的那类元素直接清空；区间、种子、运镜不动 */
  const replanStage = (actsOn = stageActsOn, propsOn = stagePropsOn, seed = seed0, facesOn = stageFaces) => {
    if (!stage || !shots.length) return;
    const plan = planStageBeats(shots.length, seed >>> 0, actionCat || STAGE_ACTION_CAT, actsOn, propsOn, micArg)
      .map((b, i) => swapNoScreen(b, i, stageScreen));
    // 表情自排一套：同一根种子派生、独立盐，与身段互不干扰
    const planF = facesOn ? planStageFaces(shots.length, (seed ^ 0x5bd1e995) >>> 0) : [];
    // 双人：右边那位另排一套动作，两人同镜不撞招
    const planR = stageDuet
      ? planStageBeats(shots.length, (seed ^ 0x9e3779b9) >>> 0, actionCat || STAGE_ACTION_CAT, actsOn, false, micArg)
      : [];
    const duetSizes = stageDuet ? STAGE_DUET_SIZES : undefined;
    const next = shots.map((s, i) => {
      const m = duetSizes ? buildMotions(1, { style: motionStyle, energy: motionEnergy, seed: (seed + i * 7919) >>> 0, sizes: duetSizes, angles: stage ? stageCamSel : undefined })[0] : null;
      const base = { ...s, ...(m ? applyMotion(s, m) : {}) };
      // 合唱：右动作＝左动作（两人做同一套身段），标签也按「两人·X」显示
      return stageDuet
        ? {
          ...base,
          ...(stageChorus
            ? applyStageBeatDuet(base, plan[i]?.act || null, plan[i]?.act || null, plan[i]?.prop || null, planF[i] || null)
            : applyStageBeatDuet(base, plan[i]?.act || null, planR[i]?.act || null, plan[i]?.prop || null, planF[i] || null)),
        }
        : { ...base, ...applyStageBeat(s, plan[i]?.act || null, plan[i]?.prop || null, planF[i] || null) };
    });
    setShots(next);
    persist({ shots: next });
  };

  /** 重排整批动作：只换「本来就有动作」的那几镜，间隔节奏、种子、运镜、道具都不动，相邻不撞招 */
  const rerollStageActs = () => {
    if (!shots.length || !stage) return;
    const slots = shots.map((s, i) => (s.actionId ? i : -1)).filter((i) => i >= 0);
    if (!slots.length) return;
    const acts = planStageActions(slots.length, freshSeed(), actionCat || STAGE_ACTION_CAT, micArg);
    const byIdx = new Map<number, ActionTemplate>();
    slots.forEach((idx, k) => { if (acts[k]) byIdx.set(idx, acts[k]); });
    const next = shots.map((s, i) => (byIdx.has(i) ? { ...s, ...applyStageAct(s, byIdx.get(i)!) } : s));
    setShots(next);
    persist({ shots: next });
  };

  /** 只重抽某一镜的动作：只对本来带动作的镜有效，避开本镜原动作与同片其它镜用过的 */
  const rerollStageAt = (idx: number) => {
    const shot = shots[idx];
    if (!shot || !stage || !shot.actionId) return;
    const used = shots.filter((_, i) => i !== idx).map((s) => s.actionId || '');
    const act = rerollStageAction((freshSeed() ^ (idx * 7919)) >>> 0, used, shot.actionId || '', actionCat || STAGE_ACTION_CAT, micArg);
    if (!act) return;
    const next = shots.map((s, i) => (i === idx ? { ...s, ...applyStageAct(s, act) } : s));
    setShots(next);
    persist({ shots: next });
  };

  /** 重排整批表情：只换「本来就有表情」的那几镜，动作、道具、运镜都不动；一条一轮不重复、相邻不撞 */
  const rerollStageFaces = () => {
    if (!shots.length || !stage) return;
    const slots = shots.map((s, i) => (s.faceId ? i : -1)).filter((i) => i >= 0);
    if (!slots.length) return;
    const faces = planStageFaces(slots.length, freshSeed());
    const byIdx = new Map<number, ActionTemplate>();
    slots.forEach((idx, k) => { if (faces[k]) byIdx.set(idx, faces[k]); });
    const next = shots.map((s, i) => (byIdx.has(i) ? { ...s, ...applyStageFace(s, byIdx.get(i)!) } : s));
    setShots(next);
    persist({ shots: next });
  };

  /** 只重抽某一镜的表情：避开本镜原表情与同片其它镜用过的 */
  const rerollStageFaceAt = (idx: number) => {
    const shot = shots[idx];
    if (!shot || !stage || !shot.faceId) return;
    const used = shots.filter((_, i) => i !== idx).map((s) => s.faceId || '');
    const face = rerollStageFace((freshSeed() ^ (idx * 7919)) >>> 0, used, shot.faceId);
    if (!face) return;
    const next = shots.map((s, i) => (i === idx ? { ...s, ...applyStageFace(s, face) } : s));
    setShots(next);
    persist({ shots: next });
  };

  /** 按当前风格设置重排整片：关掉＝剥掉风格句回到原提示词；开着＝随机模式重新抽一套（前三镜不重样）。
   *  区间、种子、运镜、场景/动作都不动，只换渲染语言；已出片的镜要重跑才会换成新风格。 */
  const replanStyles = (on = styleOn, sid = styleId) => {
    if (!(sceneAct || stage || voice) || !shots.length) return;
    const styles = on ? planVideoStyles(shots.length, freshSeed() >>> 0, sid === 'auto' ? '' : sid) : [];
    const next = shots.map((s, i) => {
      const st = styles[i];
      return {
        ...s,
        videoStyleId: st?.id,
        videoStyleName: st?.cn,
        prompt: st ? applyStyle(s.prompt, st.id) : stripStyle(s.prompt),
      };
    });
    setShots(next);
    persist({ shots: next });
  };

  /** 视频风格选择区（场景×动作 / 舞台画布共用） */
  const styleSection = (sceneAct || stage || voice) ? (
    <>
      <div className="lib-head mt8">🎞 视频风格（人物 + 背景同时转）</div>
      <label className="bot-check" title="勾上＝每一镜的人物脸、衣料、背景、光线都按下面选的风格重渲（不是加滤镜，是换整套渲染语言）；不勾＝院线电影写实">
        <input type="checkbox" checked={styleOn} disabled={busy}
          onChange={(e) => {
            const v = e.target.checked;
            setStyleOn(v);
            persist({ styleOn: v });
            if (shots.length) replanStyles(v, styleId);
          }} />
        🎞 启用视频风格（{styleId === 'auto' ? '随机 · 前三镜不重样' : (styleById(styleId)?.cn || '院线电影写实')}）
      </label>
      {styleOn && (
        <>
          <select className="bot-select nodrag" value={styleId} disabled={busy}
            title="随机＝每次拆镜按时间戳抽一套，前三镜保证三种不同风格；指定风格＝整片统一"
            onChange={(e) => {
              const v = e.target.value;
              setStyleId(v);
              persist({ styleId: v });
              if (shots.length) replanStyles(true, v);
            }}>
            <option value="auto">🎲 随机（时间因子 · 前三镜不重样）</option>
            {VIDEO_STYLES.map((s) => (
              <option key={s.id} value={s.id}>{s.cn}{s.id === 'cinema' ? '（默认）' : ''}</option>
            ))}
          </select>
          <div className="muted tiny-text mt4">
            {VIDEO_STYLES.length} 种风格；随机模式下前三镜必是三种不同风格，之后相邻不重复。
            风格要靠 <b>6 步链（bot+Pika6，全画布默认）</b> 才咬得住：2/4 步草稿会把风格压回写实（实测）。
            {shots.length ? ' 已排镜头会立刻换风格，但要重跑才出片。' : ' 先选风格再拆镜。'}
          </div>
        </>
      )}
    </>
  ) : null;

  /** 单镜参数：只覆盖分段/种子/输出，其余沿用工作流默认 */
  const patchFor = (shot: BotShot) => {
    const p: Record<string, Record<string, unknown>> = {};
    p[roles.crop] = { start_time: shot.start, end_time: shot.end };
    p[roles.res] = { aspect_ratio: aspect, megapixels: Number(mp) || 0.6, multiple: 32 };
    p[roles.seed] = { noise_seed: shot.seed };
    p[roles.combine] = { filename_prefix: `${(story || sceneAct || stage || voice) ? storyPrefix : pika ? 'pikastage' : duo ? 'duostage' : 'botstage'}/S${shot.n}`, frame_rate: 24 };
    // Pika6 的 6 步写死在 ManualSigmas；pi-H3 的步数写死在 pi-Flow Scheduler + 对应的 DWD 适配器（2 步 / 4 步）。
    // 这些链都不要被画布上的「采样步数」覆盖，否则步数会被改错、进度估算也会失真。
    const chainIsPika = /Pika6/i.test(workflowId);
    if (roles.sched && !pika && !storyLike && !chainIsPika) p[roles.sched] = { steps: Math.max(1, Math.round(steps)) };
    return p;
  };

  const doStitch = async (list: BotShot[]) => {
    // 每镜带上自己的原曲区间：服务端按区间裁视频、按区间切音轨再拼，
    // 这样即使单镜因为 H3 帧数网格多出 1~2 帧（5s → 124 帧 ≈ 5.17s），也不会逐镜累计成音画漂移。
    const clips = list.filter((s) => s.url).map((s) => ({
      url: s.url!,
      start: s.start || start,
      seconds: s.seconds,
    }));
    if (!clips.length || !assets.audio?.path) return;
    // 有镜头没出片还硬合：拼接是按顺序顺次排的，缺一段后面所有画面都会提前，音轨立刻错位
    const gaps = list.filter((s) => !s.url);
    if (gaps.length) {
      setNotice(`⚠ 还有 ${gaps.length} 镜没出片（镜${gaps.map((s) => s.n).join('、')}）：对应原曲区间也会一起缺掉，成片会短 ${gaps.reduce((a, s) => a + s.seconds, 0)} 秒`);
    }
    setStitching(true);
    try {
      const r = await api.stitch({
        clips, audio: assets.audio.path, start, title, fade, outputName,
      });
      setResult(r);
      persist({ result: r, shots: list });
      // 成片播放器会再加高节点，重新取景一次，保证「下载」按钮在视野里
      window.setTimeout(() => fitView({ padding: 0.1, duration: 450 }), 300);
    } catch (e: any) {
      setError(`合成失败：${e.message}`);
    } finally { setStitching(false); }
  };

  /** 内部中止哨兵：和真实报错区分开，停止后镜头回到 paused（可续跑），而不是标红 */
  const STOP = '__mv_stop__';

  /** 串行逐镜生成（ComfyUI 单队列，串行才不会互相抢显存），跑完按开关自动合成。
   *  只跑 indices 里没完成的镜头，因此「继续生成」天然不会重跑已完成的镜。
   *  单镜失败会按「重试 retry 次 → 仍失败就跳过这一镜、继续下一镜」处理，
   *  不让一镜的偶发报错（显存紧、服务端重启、轮询断线）把整条流水线拖死。
   *  force=true 时不做 runId 接续（单镜 ▶ 重跑：按当前参数重新提交）。 */
  const runShots = async (indices: number[], force = false) => {
    if (busy) return;
    // 素材检查以「本镜绑定优先、画布素材兜底」为准：逐镜换过图的旧画布不因为上游图被清掉就跑不了
    const missIdx: number | undefined = indices.find((idx) => {
      const shot = shots[idx];
      if (!shot) return false;
      if (duo) return !(shot.refImage || ref1) || !(shot.refImage2 || ref2);
      if (pika || storyLike) return !(shot.refImage || ref1);
      return !(shot.refImage || assets.image?.path);
    });
    if (missIdx !== undefined) {
      const shot = shots[missIdx];
      setError(duo && !(shot?.refImage2 || ref2) && refLinked < 2
        ? `双人版需要两个「👤 人物参考图」节点连进来（当前 ${refLinked} 个）：先连的算图1，后连的算图2`
        : `镜${(shot?.n ?? missIdx + 1)}缺少人物参考图：上传素材，或在该镜展开区手动指定`);
      return;
    }
    if (!assets.audio?.path) { setError('缺少歌曲 MP3'); return; }
    if (!indices.length) { setError('先拆分镜'); return; }
    setBusy(true); setError(''); setNotice(''); cancelRef.current = false;
    let list = [...shots];
    const setOne = (idx: number, patch: Partial<BotShot>) => {
      list = list.map((s, i) => (i === idx ? { ...s, ...patch } : s));
      setShots(list);
    };

    /** 断点接续：上次中断的那一镜，服务端可能还在跑（甚至已跑完）。
     *  能接回就接回，接不回来才重新提交，避免白跑一遍 GPU。 */
    const attachRun = async (idx: number, runId: string): Promise<'done' | 'lost'> => {
      let r: WorkflowRun | null = null;
      try { r = await api.workflowRun(runId); } catch { return 'lost'; }
      if (!r || r.status === 'error') return 'lost';
      // 服务端重启后残留的 running 状态：超过 45 分钟视为失效，直接重跑
      if (r.status === 'running' && r.createdAt && Date.now() - r.createdAt > 45 * 60 * 1000) return 'lost';
      setOne(idx, { status: 'running', progress: r.progress || 0, error: undefined, startedAt: Date.now() });
      // 轮询偶尔读不到（8787 正在重启）不代表任务失败：连续 3 次失败才判失效
      let miss = 0;
      const deadline = Date.now() + 30 * 60 * 1000;
      for (let k = 0; k < 3200; k++) {
        if (cancelRef.current) throw new Error(STOP);
        if (Date.now() > deadline) return 'lost';
        if (r.status === 'done') {
          const primary = r.result?.primary;
          if (!primary?.url) return 'lost';
          setOne(idx, {
            status: 'done', progress: 1, url: primary.url, name: primary.name,
            elapsed: r.elapsed, runId: r.id, error: undefined, tries: 0,
          });
          persist({ shots: list });
          rememberShot(list[idx], primary);
          return 'done';
        }
        await sleep(1500);
        try { r = await api.workflowRun(runId); miss = 0; }
        catch { if (++miss >= 3) return 'lost'; continue; }
        if (r.status === 'running') setOne(idx, { progress: r.progress || 0 });
        else if (r.status === 'error') return 'lost';
      }
      return 'lost';
    };

    /** 提交一镜并轮询到出片（一次尝试）。失败就抛错，由外层决定重试还是跳过。
     *  shot.tries 是「之前失败过几次」：重试时顺手换个种子（+101×次数），
     *  避开「这个种子必然踩同一个坑」的情况，同时保持同一次尝试内可复现。 */
    const runOnce = async (idx: number) => {
      const shot = list[idx];
      if (!shot) throw new Error('镜头不存在');
      const tries = Number(shot.tries || 0);
      const seed = shot.seed + tries * 101;
      setOne(idx, {
        status: 'running', progress: 0, error: undefined, url: undefined, name: undefined, runId: undefined,
        startedAt: Date.now(),
      });
      persist({ shots: list });

      // 右侧任务面板：一开跑就先占一条。放在最前面是因为「没人物参考图」这类
      // 提交前就失败的情况，也得在面板里留下痕迹，否则只看到镜卡变红、不知道为什么。
      const taskId = useCanvas.getState().pushTask({
        label: `镜${shot.n} · ${nodeLabelShort}`,
        nodeId: nodeId || undefined,
        engine: videoBackend === 'tela' ? 'tela' : 'comfyui',
        status: 'running',
        size: `${params.width}x${params.height}`,
        seed,
        seconds: Number(shot.seconds) || 0,
      });
      taskIdRef.current[idx] = taskId;

      // 双人版：本镜只让选中的人物出镜——把他/她的图作主参考图注入 ref_image_0，另一人不传。
      // 单人/Pika/故事版：主图＝人物参考图（旧单人画布回退到素材区图）。
      // 素材取自该镜自己的绑定快照（拆镜时自动写入、之后可逐镜更换）；空值回退到画布当前素材，
      // 这样「先拆镜、后传素材」的旧画布也不会突然跑不了。
      const shotImage1 = shot.refImage || ref1;
      const shotImage2 = shot.refImage2 || ref2;
      let mainImage = duo
        ? (shot.person === 2 ? shotImage2 : shotImage1)
        : ((pika || storyLike) ? shotImage1 : (shot.refImage || assets.image!.path));
      // 口播画布「随机换背景」：主参考图换成「只留人、灰底」的抠像图，原图背景彻底不进模型
      if (voice && voBgOn && mainImage) mainImage = await ensureCutout(mainImage);
      const extraImage = duo ? null
        : voice
          ? (() => {
            const prod = shot.refImage2 || prodRef || null;
            if (!prod) return null;
            // 产品特写镜只吃产品；其它镜只在勾了「产品入画」时才把图2 一起喂进去
            return shot.voKind === 'product' || voProdIn ? prod : null;
          })()
          : ((shot.refImage2 || refImage2) || null);
      const shotAudio = shot.audio || assets.audio!.path;
      if (!mainImage) throw new Error(`镜${shot.n} 没有人物参考图：给上游「👤 人物参考图」传图，或在本镜展开区手动指定`);

      // 背景合成：把人物抠出来贴进背景舞台，再把合成图当主参考图。
      // H3 ref2v 只把 ref_images 当「参考对象」，没有场景权重，单传图2 它会自己编一个舞台（实测）。
      // 结果按「人物|背景」记在镜上，同素材重跑不重复合成（服务端还有一层文件哈希缓存）。
      let submitImage = mainImage;
      let submitImage2 = extraImage;
      let submitPrompt = shot.prompt;
      // 「背景参考图」模式下只要连了图、并且勾了合成，就无条件走像素合成——
      // 不再要求景模式是 plate：用户连一张背景图进来就是要它当舞台，语词造景模式下
      // 图2 只是「参考对象」，模型会自己编一个场地，等于背景图白传（实测）。
      // 望月/巨物/融合三种有各自的背景分支，这里必须精确判 ref，不能让它们也吃这条。
      if (stage && stageBgMode === 'ref' && stageComposite && bgRef) {
        // 缓存键要把「会改变像素结果」的输入全带上：画幅、重打光、保留道具。
        // 以前只写「人物|背景」，切 720P→1080P 或打开舞台光重打光后仍命中旧图，
        // 镜卡写着已合成，实际提交的是上一档尺寸 / 未重打光的那张（实测）。
        const srcKey = `${mainImage}|${bgRef}|${params.width}x${params.height}|rl${stageRelight ? 1 : 0}|kp${stageKeepProps ? 1 : 0}`;
        let base = shot.stageBase && shot.stageBaseSrc === srcKey ? shot.stageBase : '';
        if (!base) {
          try {
            const c = await api.stageComposite({
              person: mainImage, relight: stageRelight, bg: bgRef, width: params.width, height: params.height,
              keepProps: stageKeepProps,
            });
            base = c.path;
          } catch (e: any) {
            base = '';
            setNotice(`镜${shot.n} 背景合成没成功（${e?.message || '未知原因'}），这一镜退回普通参考图模式`);
            // 合成失败必须留在镜上：这一镜提交的是「原人物图 + 文字场景」，背景不是用户的图。
            // 只弹一句 notice 的话，跑完镜卡是绿的，用户看不出这一镜背景已经丢了（实测踩过）。
            list = list.map((s, i) => (i === idx ? { ...s, degraded: 'bg-fail' as const } : s));
            setShots(list);
            persist({ shots: list });
          }
          if (base) {
            list = list.map((s, i) => (i === idx ? { ...s, stageBase: base, stageBaseSrc: srcKey, degraded: undefined } : s));
            setShots(list);
            persist({ shots: list });
          }
        }
        if (base) {
          submitImage = base;
          submitImage2 = null; // 合成图里已经有场地，再塞图2 反而会让模型重画舞台
          submitPrompt = applyStyle(fitMotionConstraints(DEFAULT_STAGE_PROMPT_COMP
            .replace(/\{story\}/g, shot.story || '')
            .replace(/\{motion\}/g, shot.motion || ''), shot.motion || ''), shot.videoStyleId || '');
        }
      }

      // Pika 导演台「背景锁定」：抠人物 → 贴进连进来的背景图 → 合成图当唯一参考图。
      // 只传两张图时 H3 只把图2 当「参考对象」，没有场景权重，会自己另搭一个舞台（实测），
      // 所以背景锁定必须走像素合成，而不是加一句「背景照图2」。
      if (pika && bgLock && bgRef) {
        const pKey = `${mainImage}|${bgRef}|${params.width}x${params.height}|kp1|pl${poseLock ? 1 : 0}`;
        let pBase = shot.stageBase && shot.stageBaseSrc === pKey ? shot.stageBase : '';
        if (!pBase) {
          try {
            const c = await api.stageComposite({
              person: mainImage, bg: bgRef, width: params.width, height: params.height,
              keepProps: true, // 麦克风 / 支架 / 吉他留在人物身上
            });
            pBase = c.path;
          } catch (e: any) {
            pBase = '';
            setNotice(`镜${shot.n} 背景锁定合成没成功（${e?.message || '未知原因'}），这一镜退回「背景图当参考对象 + 文字场景」`);
            list = list.map((s, i) => (i === idx ? { ...s, degraded: 'bg-fail' as const } : s));
            setShots(list);
            persist({ shots: list });
          }
          if (pBase) {
            list = list.map((s, i) => (i === idx ? { ...s, stageBase: pBase, stageBaseSrc: pKey, degraded: undefined } : s));
            setShots(list);
            persist({ shots: list });
          }
        }
        if (pBase) {
          submitImage = pBase;
          submitImage2 = null; // 合成图里已经有场地，再塞图2 会让模型重画舞台
        }
      }

      // 产品入画兜底：老画布（拆镜早于这个开关）或重抽后 story 里没带产品句时，这里补一句。
      // 插在 "One continuous take" 前面而不是结尾，免得「单镜不切」的约束被产品描述冲散。
      if (voice && voProdIn && shot.voKind !== 'product' && submitImage2 && !/Product placement:/i.test(submitPrompt)) {
        submitPrompt = /One continuous take/i.test(submitPrompt)
          ? submitPrompt.replace(/One continuous take/i, `${VOICE_PRODUCT_BEAT} One continuous take`)
          : `${submitPrompt} ${VOICE_PRODUCT_BEAT}`;
      }
      // 语词造景（兜底）已移到所有合成分支之后，见下面「没烧成图就退回写词」。

      if (stage && stageMode === 'plate' && stageBgMode === 'wangyue') {
        // 望月仙境：场景句 → 先出一张空景图（Qwen2.1-Turbo，1080P）→ 把人物抠出来合成进去 → 再交给视频模型。
        // 之前是纯文字塞进视频提示词，模型只能把楼阁「画」成一个平面，材质与空间比例都撑不住（实测）。
        const prevId = shot.wkSceneId || (idx > 0 ? list[idx - 1]?.wkSceneId : undefined);
        const wk = buildWangyueBackdrop(Date.now() + idx * 7919 + shot.n * 131, prevId);
        const srcKey = `${mainImage}|${wk.text}|${params.width}x${params.height}|rl${stageRelight ? 1 : 0}|kp${stageKeepProps ? 1 : 0}`;
        const { base, bgPath, failed } = await ensureComposed({
          n: shot.n, label: `望月仙境（${wk.scene.cn}）`, bgPrompt: wk.text, negative: JUWU_NEGATIVE, person: mainImage,
          prefix: 'wybg', fgScale: 0.7, cacheKey: srcKey,
          cachedBase: shot.wyBaseSrc === srcKey ? shot.wyBase : undefined,
          cachedBg: shot.wyBaseSrc === srcKey ? shot.wyBg : undefined, seed: seed + idx * 131,
        });
        if (base) {
          submitImage = base;
          submitImage2 = null; // 合成图里已经有场地，再塞图2 反而会让模型重画舞台
          submitPrompt = applyStyle(fitMotionConstraints(DEFAULT_STAGE_PROMPT_JUWU
            .replace(/\{story\}/g, shot.story || '')
            .replace(/\{motion\}/g, shot.motion || ''), shot.motion || ''), shot.videoStyleId || '');
        } else {
          // 兜底：背景图没生成出来，就把场景句直接写进提示词，让 H3 自己搭（老路子）
          submitPrompt = applyStyle(fitMotionConstraints(DEFAULT_STAGE_PROMPT_WANGYUE
            .replace(/\{scene\}/g, wk.text)
            .replace(/\{story\}/g, shot.story || '')
            .replace(/\{motion\}/g, shot.motion || ''), shot.motion || ''), shot.videoStyleId || '');
        }
        list = list.map((s, i) => (i === idx
          ? {
            ...s, wkSceneId: wk.scene.id, wkSceneName: wk.scene.cn, wkSceneText: wk.text,
            wyBg: bgPath || undefined, wyBase: base || undefined, wyBaseSrc: base ? srcKey : undefined,
            degraded: failed ? 'bg-fail' as const : undefined,
          }
          : s));
        setShots(list);
        persist({ shots: list });
      }

      if (stage && stageMode === 'plate' && stageBgMode === 'juwu') {
        // 巨物仙境：组件描述 → 先出一张空背景图（Qwen2.1-Turbo）→ 把人物抠出来合成进去 → 再交给视频模型。
        // 为什么绕这一圈：巨物的「大」全靠像素里的透视和遮挡，H3 光看文字会把它缩成一堵墙（实测）。
        const prevId = shot.jwSceneId || (idx > 0 ? list[idx - 1]?.jwSceneId : undefined);
        const jw = buildJuwuSceneAvoid(Date.now() + idx * 7919 + shot.n * 131, prevId);
        const srcKey = `${mainImage}|${jw.text}|${params.width}x${params.height}|rl${stageRelight ? 1 : 0}|kp${stageKeepProps ? 1 : 0}`;
        // 人小一点、巨物大一点：0.7 是「站在巨物脚下」的比例，0.9 会把人撑满画面、把巨物压回一堵墙
        const { base, bgPath, failed } = await ensureComposed({
          n: shot.n, label: `巨物仙境（${jw.scene.cn}）`, bgPrompt: jw.text, negative: JUWU_NEGATIVE, person: mainImage,
          fgScale: 0.7, cacheKey: srcKey,
          cachedBase: shot.jwuBaseSrc === srcKey ? shot.jwuBase : undefined,
          cachedBg: shot.jwuBaseSrc === srcKey ? shot.jwuBg : undefined, seed: seed + idx * 131,
        });
        if (base) {
          submitImage = base;
          submitImage2 = null; // 合成图里已经有场地，再塞图2 反而会让模型重画舞台
          submitPrompt = applyStyle(fitMotionConstraints(DEFAULT_STAGE_PROMPT_JUWU
            .replace(/\{story\}/g, shot.story || '')
            .replace(/\{motion\}/g, shot.motion || ''), shot.motion || ''), shot.videoStyleId || '');
        } else {
          // 兜底：背景图没生成出来，就把这段组件描述直接写进提示词，让 H3 自己搭（望月同款模板）
          submitPrompt = applyStyle(fitMotionConstraints(DEFAULT_STAGE_PROMPT_WANGYUE
            .replace(/\{scene\}/g, jw.text)
            .replace(/\{story\}/g, shot.story || '')
            .replace(/\{motion\}/g, shot.motion || ''), shot.motion || ''), shot.videoStyleId || '');
        }
        list = list.map((s, i) => (i === idx
          ? {
            ...s, jwSceneId: jw.scene.id, jwSceneName: jw.scene.cn, jwSceneText: jw.text,
            jwuBg: bgPath || undefined, jwuBase: base || undefined, jwuBaseSrc: base ? srcKey : undefined,
            degraded: failed ? 'bg-fail' as const : undefined,
          }
          : s));
        setShots(list);
        persist({ shots: list });
      }

      if (stage && stageMode === 'plate' && stageBgMode === 'fuse') {
        // 融合仙境：两套库拆成同一套元素槽位 → 同一画面里跨世界观随机拼 → 1080P 空背景图 → 人物合成。
        // 主结构决定空间骨架；平台地面与天体这两个槽位强制留在主结构本家，避免「天宫浮在无云深空」这类矛盾拼法。
        const prevId = shot.fuMainId || (idx > 0 ? list[idx - 1]?.fuMainId : undefined);
        const fu = buildFusionSceneAvoid(Date.now() + idx * 7919 + shot.n * 131, prevId, fuseMix);
        const srcKey = `${mainImage}|${fu.text}|${params.width}x${params.height}|rl${stageRelight ? 1 : 0}|kp${stageKeepProps ? 1 : 0}`;
        const { base, bgPath, failed } = await ensureComposed({
          n: shot.n, label: `融合仙境（${fu.mixCn}）`, bgPrompt: fu.text, negative: FUSION_NEGATIVE, person: mainImage,
          prefix: 'fubg', fgScale: 0.7, cacheKey: srcKey,
          cachedBase: shot.fuBaseSrc === srcKey ? shot.fuBase : undefined,
          cachedBg: shot.fuBaseSrc === srcKey ? shot.fuBg : undefined, seed: seed + idx * 131,
        });
        if (base) {
          submitImage = base;
          submitImage2 = null;
          submitPrompt = applyStyle(fitMotionConstraints(DEFAULT_STAGE_PROMPT_JUWU
            .replace(/\{story\}/g, shot.story || '')
            .replace(/\{motion\}/g, shot.motion || ''), shot.motion || ''), shot.videoStyleId || '');
        } else {
          submitPrompt = applyStyle(fitMotionConstraints(DEFAULT_STAGE_PROMPT_WANGYUE
            .replace(/\{scene\}/g, fu.text)
            .replace(/\{story\}/g, shot.story || '')
            .replace(/\{motion\}/g, shot.motion || ''), shot.motion || ''), shot.videoStyleId || '');
        }
        list = list.map((s, i) => (i === idx
          ? {
            ...s, fuMainId: fu.mainId, fuMixName: fu.mixCn, fuSceneText: fu.text,
            fuBg: bgPath || undefined, fuBase: base || undefined, fuBaseSrc: base ? srcKey : undefined,
            degraded: failed ? 'bg-fail' as const : undefined,
          }
          : s));
        setShots(list);
        persist({ shots: list });
      }

      // 场景×动作·像素锁景：场景句 → 出一张 1080P 空景 → 把人物合成进去 → 场地锁进像素。
      // 适合「同一个老书房 / 同一条街道」跨镜必须长得一样的片子；代价是每个新场景多一次约 40 秒出图。
      // 与舞台锁景的区别：场地来自场景模板库（按 sceneId 查 en），不是望月/巨物的现拼场景。
      if (sceneAct && sceneMode === 'plate') {
        const sceneTpl = SCENE_TEMPLATES.find((s) => s.id === (shot.sceneId || ''));
        // 模板库里查不到（老镜/自定义场景）时，从本镜 story 的「Setting: …」段里把场景句捞出来
        const sceneEn = sceneTpl?.en
          || (/Setting:\s*(.+?)\.\s*(?:Action:|The singer|$)/i.exec(shot.story || '')?.[1] || '').trim();
        if (sceneEn) {
          const srcKey = `${mainImage}|${sceneEn}|${params.width}x${params.height}|rl${stageRelight ? 1 : 0}|kp${stageKeepProps ? 1 : 0}`;
          const { base, bgPath, failed } = await ensureComposed({
            n: shot.n, label: `场景锁景（${sceneTpl?.name || '自定义场景'}）`, bgPrompt: sceneEn, person: mainImage,
            negative: JUWU_NEGATIVE, prefix: 'scbg', fgScale: 0.72, cacheKey: srcKey,
            cachedBase: shot.scBaseSrc === srcKey ? shot.scBase : undefined,
            cachedBg: shot.scBaseSrc === srcKey ? shot.scBg : undefined, seed: seed + idx * 131,
          });
          if (base) {
            submitImage = base;
            submitImage2 = null; // 合成图里已有场地，再塞图2 会让模型重画场景
            // 场景已经锁在像素里，story 里的「Setting: …」段必须摘掉：留着等于用文字再描述一次场地，
            // 模型会照着这段文字重画背景，锁景就白做了。只保留 Action 段。
            const lockedStory = (shot.story || '').replace(/Setting:\s*.+?\.\s*(?=Action:)/i, '');
            submitPrompt = applyStyle(fitMotionConstraints(
              fillSceneActPrompt(DEFAULT_SCENEACT_PROMPT_COMP, motionOf(shot), lockedStory),
              shot.motion || '',
            ), shot.videoStyleId || '');
          }
          list = list.map((s, i) => (i === idx
            ? {
              ...s, scBg: bgPath || undefined, scBase: base || undefined, scBaseSrc: base ? srcKey : undefined,
              degraded: failed ? 'bg-fail' as const : undefined,
            }
            : s));
          setShots(list);
          persist({ shots: list });
        }
      }
      // 没烧成图就退回写词：不管是选了「造景」，还是选了「锁景」但没连背景图 / 合成失败，
      // 只要最终提交的还是原人物图，就必须把场地写进提示词——否则这一镜连场地描述都会丢。
      // 判据用「实际有没有烧图」（submitImage 变没变），不用用户选的模式，这样任何降级路径都不会漏。
      // 四种背景来源各有自己的场景词：ref 用通用舞台句，望月 / 巨物 / 融合用各自库里的当前镜场景句。
      if (stage && submitImage === mainImage && submitPrompt === shot.prompt) {
        let sceneText = STAGE_PLAIN_SCENE;
        if (stageBgMode === 'wangyue') {
          sceneText = buildWangyueSceneAvoid(seed + idx * 7919 + shot.n * 131, shot.wkSceneId || undefined).text;
        } else if (stageBgMode === 'juwu') {
          sceneText = buildJuwuSceneAvoid(seed + idx * 7919 + shot.n * 131, shot.jwSceneId || undefined).text;
        } else if (stageBgMode === 'fuse') {
          sceneText = buildFusionSceneAvoid(seed + idx * 7919 + shot.n * 131, shot.fuMainId || undefined, fuseMix).text;
        }
        submitImage = mainImage;
        // 仙境来源：场景句与图2 互相打架，第二张图会让模型改写场地，必须摘掉。
        // 「我的背景图」来源：图2 就是用户要的舞台，保留它（勾了「图2 双注入」才会注入两次）。
        submitImage2 = stageBgMode === 'ref' ? extraImage : null;
        submitPrompt = applyStyle(fitMotionConstraints(DEFAULT_STAGE_PROMPT_SCENE
          .replace(/\{scene\}/g, stageSceneTextOf(stageBgMode, sceneText))
          .replace(/\{story\}/g, shot.story || '')
          .replace(/\{motion\}/g, shot.motion || ''), shot.motion || ''), shot.videoStyleId || '');
      }

      // 手部一律继承参考图（不写任何道具名词），再压一句脸部锁定：
      // 舞台五条分支的模板里都留了 {hands}，旧模板里写死的 handheld mic 句也在这里换掉
      // 故事画布 · 首尾帧：先出一张空背景（Qwen2.1-Turbo，1080P），再把同一个人
      // 按「首帧站位/尾帧站位」合成两次 —— 同背景同人、只差位移与占比，
      // H3 的 FL2VA 才能在两个锚点之间做平滑过渡（两帧换成不同背景会直接硬切，已实测）。
      // 贴了分镜表时按表里的三档走（ffMode）：empty 空镜只出背景、pose 姿态不合成、stand 才是首尾帧
      if (story && shot.ffScene && (flf || shot.ffMode)) {
        const mode: 'empty' | 'pose' | 'stand' = shot.ffMode || 'stand';
        const xo = shot.ffXoff || { from: 0, to: 0 };
        const sc = shot.ffScale || { from: 0.56, to: 0.56 };
        const srcKey = `${mainImage}|${shot.ffScene}|${xo.from}|${xo.to}|${sc.from}|${sc.to}|${params.width}x${params.height}|kp${stageKeepProps ? 1 : 0}`;
        // 背景只在「这一镜的首尾帧还是这一套参数」时才复用：以前无条件用 shot.ffBg，
        // 改场景句或切了「保留原图道具」之后，两帧会重新合成到上一套参数的空景上（实测错位）。
        let bgPath = shot.ffSrc === srcKey ? shot.ffBg || '' : '';
        let firstImg = shot.ffSrc === srcKey ? shot.ffFirstImg || '' : '';
        let lastImg = shot.ffSrc === srcKey ? shot.ffLastImg || '' : '';
        if (mode === 'pose') {
          // 姿态镜（躺/坐/被窝）：定妆照是站姿，合成到床上会跟描述打架 → 不烧图，人物图直接当参考
          firstImg = ''; lastImg = '';
        } else if (shot.ffSrc !== srcKey || (mode === 'empty' ? !bgPath : (!firstImg || !lastImg))) {
          firstImg = ''; lastImg = '';
          try {
            setNotice(`镜${shot.n} ${mode === 'empty' ? '空镜' : '首尾帧'}：正在生空背景图（1080P，约 30~60 秒）`);
            if (!bgPath) {
              const bg = await api.stageBackdrop({
                prompt: shot.ffScene, negative: JUWU_NEGATIVE,
                seed: seed + idx * 131, width: params.width, height: params.height, prefix: 'ffbg',
              });
              bgPath = bg.path;
            }
            // 空镜到这一步就完事：没有人物可合成，背景图本身就是要提交的那一帧
            if (mode !== 'empty') {
              setNotice(`镜${shot.n} 首尾帧：背景图出来了，正在合成首帧与尾帧`);
              const f1 = await api.stageComposite({
                person: mainImage, bg: bgPath, width: params.width, height: params.height, keepProps: stageKeepProps,
                fgScale: sc.from, xoff: xo.from, relight: false,
              });
              const f2 = await api.stageComposite({
                person: mainImage, bg: bgPath, width: params.width, height: params.height, keepProps: stageKeepProps,
                fgScale: sc.to, xoff: xo.to, relight: false,
              });
              firstImg = f1.path;
              lastImg = f2.path;
            }
          } catch (e: any) {
            firstImg = ''; lastImg = ''; bgPath = '';
            setNotice(`镜${shot.n} 首尾帧没做成（${e?.message || '未知原因'}），这一镜退回单帧参考模式`);
          }
          list = list.map((s, i) => (i === idx
            ? {
              ...s, ffBg: bgPath || undefined, ffFirstImg: firstImg || undefined, ffLastImg: lastImg || undefined,
              ffSrc: (firstImg && lastImg) || (mode === 'empty' && bgPath) ? srcKey : undefined,
              // 首尾帧没合成出来＝这一镜实际提交的是单帧，和画布设定不是一回事，镜卡上要标出来
              degraded: !firstImg && !lastImg ? 'ff-fail' as const : undefined,
            }
            : s));
          setShots(list);
          persist({ shots: list });
        }
        // 三档收口：空镜提交背景图这一张；姿态镜提交人物定妆照；站姿镜才是两帧首尾
        if (mode === 'empty' && bgPath) {
          submitImage = bgPath;
          submitImage2 = null;
        } else if (mode === 'pose') {
          submitImage = mainImage;
          submitImage2 = null;
        } else if (firstImg && lastImg) {
          submitImage = firstImg;
          submitImage2 = lastImg;
          // 老镜（拆镜早于首尾帧开关）提示词里没有 Setting/Movement 段：用默认 FLF 模板按本镜文字重建；
          // 已经带 Setting 段（拆镜时生成或用户手改过）就原样提交，不覆盖人的手改
          if (!/Setting:\s/i.test(submitPrompt) && shot.story) {
            submitPrompt = DEFAULT_STORYBOARD_PROMPT
              .replace(/\{motion\}/g, shot.motion || '')
              .replace(/\{story\}/g, shot.story);
          }
        }
      }

      if (stage) submitPrompt = lockFace(lockHands(submitPrompt));
      // 双人：在锁脸/锁手之后统一改写（换开场句、换复数手部句、换 lockFace 那句单数机位句、抹掉「no extra people」）。
      // 拆镜时已经转过一次，这里再走一遍是给「手改过提示词 / 重跑旧镜」兜底，函数本身幂等。
      submitPrompt = vocalize(stageSetOf(submitPrompt));

      // 参数在提示词定稿后才知道齐不齐：这里把「提交了什么」补进任务面板，
      // 面板上看到的就是真正发给引擎的那一组（参考图张数、帧数、音频段）
      const framesPerShot = Math.max(73, Math.round((Number(shot.seconds) || 5) * 24));
      useCanvas.getState().patchTask(taskId, {
        frames: framesPerShot,
        refs: [submitImage, submitImage2].filter(Boolean).length,
        audio: shotAudio ? '原曲片段' : 'none',
      });

      // ── tela 出片：不走 ComfyUI，走本机 serve。
      // 参考图内联（data URI）提交，帧数按本镜秒数换算再对齐 17k+5 网格（8 秒＝192 帧正好在网格上）。
      // 口型：默认档是 fl2va——没有「音频→画面」的条件层，body.audio=forced 只让音轨来自原曲，
      // 嘴形仍按提示词自己开合（这就是「嘴不动」的真实原因，不是参数没传）。
      // 要锁口型：ComfyUI 的 bot+Pika6（AudioDrive），或启动时 TELA_PROFILE=pika6ref 用 ref2va 档（本机很慢）。
      if (videoBackend === 'tela') {
        const fps = 24;
        const wantFrames = Math.max(73, Math.round((Number(shot.seconds) || 5) * fps));
        const outName = `${(story || sceneAct || stage || voice) ? storyPrefix : pika ? 'pikastage' : duo ? 'duostage' : 'botstage'}_S${shot.n}`;
        const { runId, frames: fr } = await api.telaRender({
          prompt: submitPrompt,
          image: submitImage || null,
          image2: submitImage2 || null,
          width: params.width, height: params.height, frames: wantFrames, fps, seed,
          name: outName,
          // 原曲口型：把本镜那一段原曲切出来当音频 ref（服务端自动 audio=forced；时长按对齐后的帧数算）
          audioPath: shotAudio,
          audioStart: parseClock(shot.start),
        });
        setOne(idx, { runId });
        persist({ shots: list });
        useCanvas.getState().patchTask(taskId, {
          status: 'queued', jobId: runId, route: 'tela', frames: fr, note: 'tela serve → 异步排队',
        });
        const deadline = Date.now() + 45 * 60 * 1000;
        for (let k = 0; k < 3000; k++) {
          if (cancelRef.current) throw new Error(STOP);
          if (Date.now() > deadline) throw new Error(`镜${shot.n} tela 超过 45 分钟没跑完（${fr} 帧）`);
          await sleep(2000);
          let r: Awaited<ReturnType<typeof api.telaRun>>;
          try { r = await api.telaRun(runId); } catch { continue; }
          if (r.status === 'running') {
            setOne(idx, { progress: r.progress || 0 });
            useCanvas.getState().patchTask(taskId, { status: 'running', progress: r.progress || 0 });
            continue;
          }
          if (r.status === 'error') throw new Error(r.error || `镜${shot.n} tela 生成失败`);
          const out = r.result;
          if (!out?.url) throw new Error(`镜${shot.n} 没有拿到视频输出`);
          const name = decodeURIComponent((out.url.split('/').pop() || outName));
          setOne(idx, {
            status: 'done', progress: 1, tries: 0, error: undefined, seed,
            url: out.url, name, elapsed: out.elapsed, runId,
          });
          persist({ shots: list });
          useCanvas.getState().patchTask(taskId, {
            status: 'done', progress: 1, elapsed: out.elapsed, jobId: runId, note: name,
          });
          rememberShot(list[idx], { url: out.url, name });
          return;
        }
        throw new Error(`镜${shot.n} tela 轮询超时（${fr} 帧）`);
      }

      // 首尾帧模式必须走 FL2VA 链（ImageToVideo 的 first_frame/last_frame），
      // 普通 ref2v 链没有 last_frame 端口；两帧都备齐了才切，没备齐就用原工作流单帧跑
      // 首尾帧交给 minimax_img_flf_video（两个 LoadImage 正好放首帧、尾帧）
      // 原曲驱动口型：本镜有音频、且当前工作流本身不带音频入口时，切到 bot+Pika6
      // （MiniMaxH3ReferenceToVideo → VRGDG_MiniMaxH3AudioDrive 锁口型 → VHS 直接吃同一条音轨）
      // 反过来：默认链 bot+Pika6 的 AudioDrive 必须有音频喂，这一镜没歌就落到同权重的 fl2va+Pika6
      const AUDIO_CAPABLE_WF = /bot|数字人|LipSync|多图参考|工作流合集|mv_audio_sing/;
      const wfForShot = (!shotAudio && /^Minimax\+H3\+bot\+Pika6$/i.test(workflowId))
        ? NO_AUDIO_R2V
        : (shotAudio && !AUDIO_CAPABLE_WF.test(workflowId)) ? AUDIO_R2V
          : (story && submitImage2) ? DEFAULT_FLF : workflowId;
      const audioSec = Number(shot.seconds) || 5;
      const { runId } = await api.runWorkflow({
        workflowId: wfForShot,
        image: submitImage,
        image2: submitImage2,
        audio: shotAudio,
        audioStart: shotAudio ? parseClock(shot.start) : 0,
        audioSeconds: shotAudio ? audioSec : 0,
        prompt: submitPrompt,
        seed,
        width: params.width,
        height: params.height,
        frames: framesPerShot,
        patch: patchFor({ ...shot, seed }),
        // 双注入只在「没烧图、且图2 真的会提交」时才成立：烧了图就没有 image2 可注入，
        // 造景兜底里图2 也可能被摘掉（仙境来源），这两种情况都不能再让服务端重复注入
        image2Twice: stage && stageBgMode === 'ref' && stageBgBoost && !stageComposite && !!submitImage2,
        refImageSize: stage && stageRefMax ? 'max' : undefined,
        outputName: `${(story || sceneAct || stage || voice) ? storyPrefix : pika ? 'pikastage' : duo ? 'duostage' : 'botstage'}_S${shot.n}`,
      });
      // runId 立刻落盘：刷新/关页后还能靠它接回这一镜
      setOne(idx, { runId });
      persist({ shots: list });
      useCanvas.getState().patchTask(taskId, {
        status: 'queued', jobId: runId, route: wfForShot,
        note: `ComfyUI 工作流 · ${submitImage2 ? (story ? '首尾帧 FLF' : '双图参考') : '单图参考'}`,
      });

      let finished: WorkflowRun | null = null;
      let miss = 0;
      // 单镜兜底超时：最长 6 步 0.75MP 也就 4 分钟，超过 30 分钟基本是任务在服务端丢了，
      // 与其一直挂着等，不如判失败走重试（重提一次通常就好了）
      const deadline = Date.now() + 30 * 60 * 1000;
      for (let k = 0; k < 3200; k++) {
        if (cancelRef.current) throw new Error(STOP);
        if (Date.now() > deadline) throw new Error(`镜${shot.n} 超过 30 分钟没跑完（任务可能已在服务端丢失）`);
        await sleep(1500);
        let r: WorkflowRun;
        try { r = await api.workflowRun(runId); miss = 0; }
        catch (e: any) {
          // 8787 短暂抽风（重启 / 连接被重置）时任务其实还在跑：连续 3 次读不到才判失败
          if (++miss >= 3) throw new Error(`读不到任务状态（连续 3 次）：${e?.message || '连接失败'}`);
          continue;
        }
        if (r.status === 'running') {
          list = list.map((s, i) => (i === idx ? { ...s, progress: r.progress || 0 } : s));
          setShots(list);
          useCanvas.getState().patchTask(taskId, { status: 'running', progress: r.progress || 0 });
          continue;
        }
        if (r.status === 'error') throw new Error(r.error || `镜${shot.n} 生成失败`);
        finished = r;
        break;
      }
      if (!finished) throw new Error(`镜${shot.n} 超时未返回`);
      const primary = finished.result?.primary;
      if (!primary?.url) throw new Error(`镜${shot.n} 没有拿到视频输出`);
      setOne(idx, {
        status: 'done', progress: 1, tries: 0, error: undefined,
        // 把这次真正出片的种子记下来：重试换过种子的话，再点 ▶ 也能重跑出同一条
        seed,
        url: primary.url, name: primary.name, elapsed: finished.elapsed, runId: finished.id,
      });
      persist({ shots: list });
      useCanvas.getState().patchTask(taskId, {
        status: 'done', progress: 1, elapsed: finished.elapsed, jobId: finished.id, note: primary.name,
      });
      rememberShot(list[idx], primary);
    };

    const skippedN: number[] = [];
    /** 连续被跳过的镜数：偶尔一镜踩坑是正常的，连着三镜全挂就说明是环境问题，别把整首歌都跳过 */
    let consecSkip = 0;
    try {
      for (const idx of indices) {
        if (cancelRef.current) break;
        let shot = list[idx];
        // 单镜 ▶ 重跑（force=true）要按当前参数重新提交，已完成的镜也要重跑；
        // 只有「继续生成」(force=false) 才跳过 done 镜。此前这里没判断 force，
        // 导致点 ▶ 重跑已完成镜时直接 continue、根本不提交 ComfyUI，仍是旧文件。
        if (!shot || (!force && shot.status === 'done')) continue;

        // 上次中断但服务端有对应 runId：先尝试接回（单镜重跑时跳过，按新参数重来）
        if (!force && shot.status === 'paused' && shot.runId) {
          setAttaching(true);
          let attached: 'done' | 'lost' = 'lost';
          try { attached = await attachRun(idx, shot.runId); }
          finally { setAttaching(false); }
          if (attached === 'done') continue;
          shot = list[idx];
        }

        const maxTries = 1 + Math.max(0, Math.round(Number(retry) || 0));
        const res = await runShotWithRetry({
          retries: Number(retry) || 0,
          attempt: async () => { await runOnce(idx); },
          // 失败也可能只是本地轮询断了、服务端任务还在跑：先试着接回，能接回就不重提，省一次 GPU
          recover: async () => {
            const rid = list[idx]?.runId;
            if (!rid) return false;
            setAttaching(true);
            try { return (await attachRun(idx, rid)) === 'done'; }
            finally { setAttaching(false); }
          },
          onWillRetry: (attempt, msg) => {
            // 记下尝试次数（runOnce 据此换种子），并把上次的失败原因挂在 running 状态上
            setOne(idx, { status: 'running', progress: 0, error: msg, tries: attempt });
            persist({ shots: list });
            // 面板上这条也标成错误（不删，留着重试历史一眼能看见失败原因）
            const tid = taskIdRef.current[idx];
            if (tid) useCanvas.getState().patchTask(tid, { status: 'error', error: msg, progress: 0 });
          },
          shouldStop: () => cancelRef.current,
        });
        if (res.ok) { consecSkip = 0; continue; }
        if (res.stopped) throw new Error(STOP);
        const lastMsg = res.message;

        // 次数用尽：跳过这一镜继续下一镜，绝不让单镜卡死整条流水线
        skippedN.push(shot.n);
        consecSkip += 1;
        setOne(idx, {
          status: 'skipped', progress: 0,
          tries: res.attempts,
          error: maxTries > 1
            ? `自动重试 ${maxTries - 1} 次仍失败，已跳过：${lastMsg}`
            : `生成失败，已跳过：${lastMsg}`,
        });
        persist({ shots: list });
        {
          const tid = taskIdRef.current[idx];
          if (tid) useCanvas.getState().patchTask(tid, { status: 'error', error: lastMsg, progress: 0 });
        }
        // 连着三镜都出不来，基本可以判定是 ComfyUI/服务端挂了，继续跳只会把整首歌都废掉
        if (consecSkip >= 3) {
          const nextN = list.slice(idx + 1).find((s) => s.status !== 'done')?.n;
          throw new Error(`连续 ${consecSkip} 镜都失败，已叫停后面的生成（最后一镜报错：${lastMsg}）。`
            + '这通常不是单镜问题，请检查 ComfyUI / 8787 服务'
            + `${nextN ? `；修好后点「继续生成」从镜${nextN}接着跑` : ''}`);
        }
      }

      const dn = list.filter((s) => s.status === 'done').length;
      if (skippedN.length) {
        // 跳过的镜会让后面所有画面往前挪，音轨立刻错位：只提示，不自动合成
        setNotice(`镜${skippedN.join('、')} 连续失败已跳过 · 已完成 ${dn}/${list.length} 镜。`
          + '点这几镜的 ▶ 单独重跑（或「继续生成」只补它们），补齐后再合成，否则成片音画会错位。');
      } else if (autoStitch && !cancelRef.current && list.length && list.every((s) => s.status === 'done')) {
        await doStitch(list);
      }
    } catch (e: any) {
      const msg = String(e?.message || '生成失败');
      if (msg === STOP || cancelRef.current) {
        // 用户主动停止：正在跑的那一镜退回 paused，点「继续生成」可以接着来
        list = list.map((s) => (s.status === 'running' ? { ...s, status: 'paused' } : s));
        setShots(list);
        persist({ shots: list });
        const dn = list.filter((s) => s.status === 'done').length;
        setNotice(`已停止 · 已完成 ${dn}/${list.length} 镜，点「继续生成」接着跑（已完成的不会重跑）`);
      } else {
        setError(msg);
        list = list.map((s) => (s.status === 'running' ? { ...s, status: 'error', error: msg } : s));
        setShots(list);
        persist({ shots: list });
        const dn = list.filter((s) => s.status === 'done').length;
        if (dn) setNotice(`已生成 ${dn}/${list.length} 镜；排除上面的问题后点「继续生成」，会从断点那一镜接着跑`);
      }
    } finally { setBusy(false); }
  };

  const stop = () => { cancelRef.current = true; };

  /** 断开本曲关联：清掉这首歌指纹下的出片记录，标绿的镜回到未生成状态。
   *  只清索引，不动 outputs 里已经生成的视频文件，也不动本次画布里真正跑出来的镜（只把 reused 的那些还原）。 */
  const resetSongLink = async () => {
    const p = assets.audio?.path;
    if (!p) { setError('还没有选歌曲'); return; }
    const key = songKey || '本曲';
    const okGo = window.confirm(
      `断开「${key}」的出片关联？\n\n`
      + '· 分镜里标绿的那些（同指纹复用来的）会回到未生成状态\n'
      + '· outputs 里已生成的视频文件不会被删除\n'
      + '· 之后重新生成会写入一份新的记录',
    );
    if (!okGo) return;
    try {
      const r = await api.clearSongShots(p);
      songIdxRef.current = {};
      setSongIdx({});
      const next = shots.map((s) => (s.reused
        ? {
          ...s, status: 'idle' as BotShotStatus, reused: undefined,
          url: undefined, name: undefined, progress: undefined, runId: undefined, elapsed: undefined, error: undefined,
        }
        : s));
      setShots(next);
      persist({ shots: next });
      setError('');
      setNotice(`已断开本曲关联（清掉 ${r.removed} 镜记录）。标绿的分镜恢复未生成，可以重新生成。`);
    } catch (e: any) {
      setError(`断开失败：${e?.message || '未知原因'}`);
    }
  };
  const readyToStitch = shots.length > 0 && shots.every((s) => s.status === 'done');
  /** 还没收片的镜头（idle/error/paused/skipped），「继续生成」只跑这些 */
  const pendingIdx = shots.map((s, i) => (s.status === 'done' ? -1 : i)).filter((i) => i >= 0);
  const skippedCount = shots.filter((s) => s.status === 'skipped').length;
  const nextPending = pendingIdx.length ? shots[pendingIdx[0]] : null;
  /** 从某一镜开始，把后面所有镜依次跑完。
   *  默认跳过已完成的（等价于把「继续生成」的起点挪到这里）；force=true（Shift 点击）连已完成的也重跑。 */
  const runFrom = (idx: number, force = false) => {
    if (busy) return;
    const rest = shots.map((s, i) => (i >= idx && (force || s.status !== 'done') ? i : -1)).filter((i) => i >= 0);
    if (!rest.length) {
      setNotice(`镜${shots[idx]?.n ?? idx + 1} 往后都已经生成过了，没有要补的镜（按住 Shift 点可整段重跑）`);
      return;
    }
    setNotice(`从镜${shots[idx]?.n ?? idx + 1} 开始，依次生成后面 ${rest.length} 镜${force ? '（含已完成的，整段重跑）' : '（已完成的跳过）'}`);
    runShots(rest, force);
  };
  const outputUrl = result?.url ? mediaUrl(result.url) : '';
  // 实测标定（608×1056 / 192 帧）：8 步 257s、4 步 181s、4 步@0.45MP 124s
  // 固定开销（装载 + VAE 解码 + 封装）随像素线性，采样单步近似按像素^1.4 增长
  const px = Math.max(0.1, Number(mp) || 0.6) / 0.6;
  // Pika Flex 的 fl2va 比 turbo 略快（6 步 0.6MP 实测 178s → 0.79）；pi-H3 2 步有 DWD 解码，实测约 196s → 1.45
  const perShotSec = stage
    ? stageShotSec(mp, workflowId)
    : Math.round(((8 + 80 * px) + Math.max(1, steps) * 23 * Math.pow(px, 1.4))
      * (storyChain === 'pi' ? 1.45 : (pika || sceneAct) ? 0.79 : 1));
  const totalSec = shots.length * perShotSec;
  // 单位别搞混：这里算的是秒，显示时换算成小时/分钟
  const estLabel = totalSec >= 3600
    ? `${(totalSec / 3600).toFixed(1)} 小时`
    : `${Math.max(1, Math.round(totalSec / 60))} 分钟`;

  // 🧭 视频生成路径：把「图从哪来 → 提示词写什么 → 提交哪条链 → 没音频落哪」逐节点写在界面上
  const canvasLabel = voice ? '口播画布' : stage ? '舞台画布' : story ? '故事画布' : sceneAct ? '场景×动作画布' : duo ? '双人画布' : pika ? 'Pika 参考画布' : '画布';
  const pathImage = voice
    ? '人物抠像贴背景（纯灰底，或按「随机换背景」每镜换一个场景）；产品镜多带一张图2 产品'
    : stage
      ? (stageMode === 'plate'
        ? '锁景：场地先落成一张 1080P 图（我的背景图直接用；望月 / 巨物 / 融合现生成），人物抠像后合成进去 → 只交 1 张合成图'
        : '造景：不出空景、不做合成 → 只交图1 人物，场地全靠提示词（连了背景图会再注入一次当参考对象）')
      : story
        ? (flf
          ? '首尾帧：每镜先出一张 1080P 空背景（同场景句有缓存，第二镜起不再生成），同一个人按首帧 / 尾帧站位合成两次 → 交 2 张图'
          : '单帧：按故事句出 1 张人物图当参考，不做合成')
        : sceneAct
          ? (sceneMode === 'plate' ? '锁景：场景空景 + 人物抠像合成 → 1 张合成图' : '造景：只交人物图，场景写进提示词')
          : pika
            ? (bgLock && bgRef
              ? '背景锁定：人物抠像合进连进来的背景图 → 只交 1 张合成图（姿态锁定另压一条坐姿 / 道具约束，景别收到近景~中景）'
              : (bgRef ? '背景图只作参考对象：勾「🖼 背景锁定」才会抠像合成、真上镜' : '参考图直传（图1 人物），不做合成'))
            : '参考图直传（图1 人物 / 双人合影），不做合成';
  const pathPrompt = voice
    ? '口播句（人物锁脸 + 口播画面 + 产品入画 + 景别机位），全英文'
    : story
      ? '故事句（本镜 画面描述 + 动作描述）+ 运镜 + 单镜内不切镜，全英文'
      : (pika && bgLock && bgRef)
        ? (bgCompTpl
          ? '整段锁景模板：场地＝图1 合成图（地面/墙体/陈设/光向照旧），景别句只留取景范围 + 机位 + 运动，场景句不注入'
          : '锁脸句 + 本镜动作 / 机位 + 背景锁句（模板被手改过，退回追加句；场地由背景图决定）')
        : '人物锁脸句 + 场景句（命中预设＝细化英文场景，含空间 / 占比 / 材质 / 天气 / 光影 / 色调 / 镜头 / 机位 / 光圈 / 景深）+ 本镜 动作 / 表情 / 道具 + 运镜，全英文';
  const pathEngine = videoBackend === 'tela'
    ? 'tela 本机 serve（档位 pika6 ＝ fl2va + Pika LoRA）：不锁口型、不吃首尾帧，画质用来对照'
    : `ComfyUI 工作流 ${workflowId}（${chainShort(workflowId)}，${steps} 步）`;
  const pathFallback = videoBackend === 'tela'
    ? 'tela 与 ComfyUI 抢显存：开跑前先让 ComfyUI 卸模型；之后回 ComfyUI 出片，首镜要重新加载权重（慢一次）'
    : '判断顺序（先命中先算）：① 本镜没有音频、链还是默认 bot+Pika6 → 自动落 fl2va+Pika6（同权重，3 秒约 99 秒）；② 本镜有原曲音频、当前链又不能吃音频 → 换成 bot+Pika6（AudioDrive 锁口型、音轨 44.1kHz 直通）；③ 故事画布已烧好首尾两帧（且这一镜没音频）→ minimax_img_flf_video；④ 其余按所选链走；舞台选了 pi 4步 / pi 2步 / Singularity 就按那条';

  return (
    <NodeShell
      label={String(nodeData?.label || (voice ? '🎙 口播镜头'
        : stage ? '🎤 舞台画布'
        : sceneAct ? '🎬 场景×动作画布'
        : storyChain === 'pika' ? '📖 故事 Pika 画布' : storyChain === 'pi' ? '⚡ 故事 pi 画布'
        : story ? '📖 故事 bot 画布' : duo ? '👥 双人bot导演台' : pika ? '🎞 Pika6 bot 导演台' : 'bot 导演台'))}
      icon={voice ? '🎙' : stage ? '🎤' : sceneAct ? '🎬' : storyChain === 'pi' ? '⚡' : story ? '📖' : duo ? '👥' : pika ? '🎞' : '🎬'}
      accent={voice ? '#c084fc' : stage ? '#e879f9' : sceneAct ? '#f97316' : storyChain === 'pika' ? '#38bdf8' : story ? '#fbbf24' : duo ? '#f472b6' : pika ? '#38bdf8' : '#a78bfa'}
      width={430}>
      <Handle type="target" position={Position.Left} id="in" />
      <Handle type="source" position={Position.Right} id="out" />

      <div className="muted tiny-text" style={{ marginBottom: 6 }}>
        {voice ? `口播镜头：参考图里的人对着镜头说话 —— 勾「随机换背景」就只留人、每镜换一个场景；镜头类型可单选（中景半身 / 全景全身 / 产品特写 / 随机三档轮换）→ 逐镜跑（Pika6 6步 音频驱动口型）`
          : stage ? `人物（图1）+ 舞台背景（图2）→ 每镜排演唱会运镜，舞蹈动作与现场道具勾选后每镜随机入境 → 逐镜生成（${stageChain(workflowId).short}）`
          : sceneAct ? `${SCENE_TEMPLATES.length} 个背景场景（${SCENE_CATEGORIES.length} 类）× ${ACTION_TEMPLATES.length} 个有脸动作（${ACTION_CATEGORIES.length} 类）随机配对，可只在一类里随机 → 人物照参考图的脸演（Pika6 6步）`
          : story ? `写一段故事概要 → 拆镜时自动润色改写到每一镜 → 逐镜生成（${workflowId.includes('piH3') ? 'pi-H3 2步 DWD + Sage' : 'Pika6 6步'}）`
          : duo ? '两位人物交替出镜：逐镜指定图1/图2，按 MP3 时长拆镜，逐镜跑 '
          : pika ? 'Pika H3 Flex 6 步（lcm + ManualSigmas，步数固定）：按 MP3 时长拆镜，逐镜跑 '
          : '按 MP3 真实时长自动拆成多个分镜，逐镜跑 '}
        <b>{workflowId}</b>，最后拼成一条长视频
      </div>

      <div className="bot-stat">
        <span>{audioDur ? `${voice ? '配音' : '音频'} ${audioDur.toFixed(1)}s` : (probeError || '读取时长中…')}</span>
        <span>起点 {start}</span>
        <span>可用 {total}s</span>
        {shots.length > 0 && <span className="bot-stat-hi">{shots.length} 镜 · {shots.reduce((a, s) => a + s.seconds, 0)}s</span>}
      </div>

      <div className="param-grid mt8">
        <label>{voice ? '起点（配音）' : '截取起点（原曲）'}<input value={start} placeholder="0:00 / 1:28" onChange={(e) => setStart(e.target.value)} /></label>
        <label title={voice ? '留空＝从起点一直做到配音结尾；只想做一段就填秒数（如 16）' : '留空＝从起点一直做到歌曲结尾；只想做一段就填秒数（如 16）'}>截取时长（秒，空＝到结尾）
          <input value={useSec} placeholder={remainAll ? `到结尾 ${remainAll}s` : '—'} onChange={(e) => setUseSec(e.target.value)} /></label>
        <label title="AudioCrop 只吃整秒。H3 的帧栅格是 17n+5（24fps）：5 秒会落到 124 帧≈5.17 秒，尾巴多 0.17 秒；8 秒正好 192 帧，尾巴为零。默认 5 秒＝画面更密，拼接时按音频重铺即可">每镜秒数
          <input type="number" min={2} max={20} step={1} value={per}
            onChange={(e) => setPer(Number(e.target.value))} /></label>
        <label title="留空＝按每镜秒数铺满截取时长；手填＝把截取时长均分给这么多镜。没有 60 镜上限，唯一限制是每镜不少于 3 秒（每镜秒数设小于 3 时按每镜秒数）">镜数（空＝自动，不限 60）<input value={count} placeholder={`自动 ${total ? Math.floor(total / Math.max(2, per)) : '—'}`}
          onChange={(e) => setCount(e.target.value)} /></label>
        <label title="ComfyUI 实际像素 = 比值 × 总像素；竖屏 0.92 ≈ 720×1280（720P，默认）、0.6 ≈ 608×1056">清晰度（MP）<input type="number" min={0.1} max={2} step={0.02} value={mp}
          onChange={(e) => setMp(Number(e.target.value))} /></label>
        {stage ? (
          <label title="步数写在所选链的分采样器里（pi 4步 DWD / 2步 DWD / Pika6 6步 / H3 4步），画布上不能改，只能调清晰度">
            采样步数
            <input value={`${stageChain(workflowId).steps} 步（固定，${stageChain(workflowId).short}）`} readOnly /></label>
        ) : (pika || sceneAct || voice) ? (
          <label title="Pika Flex 的 6 步 sigmas 写死在工作流（ManualSigmas）里，不能改步数，只能调清晰度">采样步数
            <input value="6 步（固定）" readOnly /></label>
        ) : (
          <label title="turbo LoRA 原生就是 4 步：4 步 ≈ 8 步一半耗时，画质差异很小">采样步数
            <input type="number" min={1} max={20} step={1} value={steps}
              onChange={(e) => setSteps(Number(e.target.value))} /></label>
        )}
        <label title="某一镜连续失败（显存不足、ComfyUI 重启、轮询断线等）时自动重试几次；仍失败就跳过这一镜、继续下一镜。0＝不重试，失败即跳过">
          失败自动重试（次）
          <input type="number" min={0} max={8} step={1} value={retry}
            onChange={(e) => {
              const v = Math.max(0, Math.min(8, Math.round(Number(e.target.value) || 0)));
              setRetry(v); persist({ retry: v });
            }} /></label>
      </div>

      <div className="bot-speeds">
        <span className="muted tiny-text">速度档</span>
        {((pika || sceneAct || voice) ? [
          { label: '⚡ 极速', s: 6, m: 0.45, tip: '6 步 + 0.45MP，最快，远景/快剪够用' },
          { label: '⚖ 均衡', s: 6, m: 0.6, tip: '6 步 + 0.6MP（默认），8 秒镜约 3 分钟' },
          { label: '🎬 高质', s: 6, m: 0.75, tip: '6 步 + 0.75MP，细节更足、更慢' },
        ] : stage ? [
          { label: '⚡ 0.6MP 草稿', s: 4, m: 0.6, tip: '0.6MP（≈608×1056），先看节奏和运镜，最省时间' },
          { label: '⚖ 720P（默认）', s: 4, m: 0.92, tip: '0.92MP（≈720×1280），720P 成片档，默认' },
          { label: '🎬 1080P', s: 4, m: 1.8, tip: '1.8MP（≈1008×1792），更清晰，耗时约 720P 的 2.5 倍' },
        ] : [
          { label: '⚡ 极速', s: 4, m: 0.45, tip: '4 步 + 0.45MP，最快，远景/快剪够用' },
          { label: '⚖ 均衡', s: 4, m: 0.6, tip: '4 步 + 0.6MP（默认），≈ 8 步的一半耗时' },
          { label: '🎬 高质', s: 8, m: 0.6, tip: '8 步原设定，最慢' },
        ]).map((q) => (
          <button key={q.label} title={q.tip}
            className={`bot-chip${Math.abs(Number(mp) - q.m) < 0.01 && ((pika || sceneAct || stage || voice) || steps === q.s) ? ' on' : ''}`}
            onClick={() => {
              if (!(pika || sceneAct || stage || voice)) setSteps(q.s);
              setMp(q.m);
              persist((pika || sceneAct || stage || voice) ? { megapixels: q.m } : { steps: q.s, megapixels: q.m });
            }}>{q.label}</button>
        ))}
        <span className="muted tiny-text">≈ {Math.floor(perShotSec / 60)}分{perShotSec % 60}秒/镜</span>
      </div>

      {voice ? (
        <>
        <div className="bot-speeds">
          <span className="muted tiny-text">镜头类型</span>
          {([
            { k: 'half', cn: '中景半身', tip: '整条口播都用中景半身：胸口以上，脸和口型占主体，口播主镜' },
            { k: 'full', cn: '全景全身', tip: '整条口播都用全景全身：全身入画，交代人、服装和场地' },
            { k: 'product', cn: '产品特写', tip: '整条都用产品特写：只拍手与产品图2、脸出画（没接产品图会降级成半身）' },
            { k: 'auto', cn: '🎲 随机', tip: '按时间因子在三档间轮换：第1镜必半身、前3镜尽量不重样、之后 50/25/25 加权且相邻不撞' },
          ] as { k: VoKindMode; cn: string; tip: string }[]).map((q) => (
            <button key={q.k} title={q.tip}
              className={`bot-chip${voKindMode === q.k ? ' on' : ''}`}
              style={{ opacity: q.k === 'product' && !prodRef ? 0.55 : 1 }}
              onClick={() => { setVoKindMode(q.k); persist({ voKindMode: q.k }); }}>
              {q.cn}{q.k === 'product' && !prodRef ? '（无产品图）' : ''}
            </button>
          ))}
          {voKindMode === 'auto' && (
            <button className="btn tiny" disabled={!shots.length} onClick={rerollVoKinds}
              title="按时间戳重抽这一批的镜头类型（第1镜仍是半身），区间与种子不动">🎲 重抽三档</button>
          )}
        </div>
        <div className="bot-speeds" style={{ flexWrap: 'wrap' }}>
          <label className="bot-chip" title="勾上＝只留人物：先抠像贴纯灰底，原图的房间/餐桌不进模型；每一镜按时间因子换一个场景，相邻不撞"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer',
              background: voBgOn ? 'rgba(192,132,252,.18)' : undefined, borderColor: voBgOn ? '#c084fc' : undefined }}>
            <input type="checkbox" checked={voBgOn}
              onChange={(e) => { const on = e.target.checked; setVoBgOn(on); persist({ voBgOn: on }); }} />
            🎬 随机换背景
          </label>
          <label className="bot-chip" title="勾上＝半身/全身镜里也要有产品：把图2 一起喂进模型，让主播手里拿着、或摆在身前的台面上；不勾就只有产品特写镜出现产品"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer',
              background: voProdIn ? 'rgba(56,189,248,.18)' : undefined, borderColor: voProdIn ? '#38bdf8' : undefined,
              opacity: prodRef ? 1 : 0.55 }}>
            <input type="checkbox" checked={voProdIn} disabled={!prodRef}
              onChange={(e) => { const on = e.target.checked; setVoProdIn(on); persist({ voProdIn: on }); }} />
            📦 产品入画{prodRef ? '' : '（无产品图）'}
          </label>
          {voBgOn && (
            <>
              <button className={`bot-chip${!voBgCat ? ' on' : ''}`} title="180 条场景全池随机"
                onClick={() => { setVoBgCat(''); persist({ voBgCat: '' }); }}>🌐 全部 {countScenes()}</button>
              <button className={`bot-chip${voBgCat === VOICE_SCENE_WANGYUE ? ' on' : ''}`}
                title="望月仙境（来自舞台画布）：人间古境 / 天宫仙阙 / 星河神坛 三条线，每线 8 层子元素按时间种子逐镜随机，相邻不撞；不吃参考图，靠提示词重建"
                onClick={() => { setVoBgCat(VOICE_SCENE_WANGYUE); persist({ voBgCat: VOICE_SCENE_WANGYUE }); }}>
                🌙 望月仙境 {WANGYUE_LINE_COUNT} 线
              </button>
              {SCENE_CATEGORIES.map((c) => (
                <button key={c.id} title={c.tip} className={`bot-chip${voBgCat === c.id ? ' on' : ''}`}
                  onClick={() => { setVoBgCat(c.id); persist({ voBgCat: c.id }); }}>
                  {c.emoji} {c.name} {countScenes(c.id)}
                </button>
              ))}
              <button className="btn tiny" disabled={!shots.length} onClick={rerollVoBg}
                title="只换背景：镜头类型、区间、种子、机位都不动，按时间戳重抽一批场景">🎲 重抽背景</button>
            </>
          )}
        </div>
        {voBgOn && (
          <div className="muted tiny-text mt4">
            人物会先抠像、贴纯灰底再生成：原图的房间与桌面不会带进来，场景按提示词重建（每镜一个，相邻不撞）。
            {voCutout ? ' 抠像已就绪，换人物图会自动重抠。' : ' 第一次点生成会先抠一次像（几十秒）。'}
            {' '}产品特写镜不看场景，只吃图2。
            {' '}勾了「📦 产品入画」的半身/全身镜也带产品：人拿着或摆在身前，代价是标签多半读不清，认牌子仍靠产品特写镜。
            {' '}选「🌙 望月仙境」＝改用舞台画布那三条线（人间古境 / 天宫仙阙 / 星河神坛），逐镜随机组合。
          </div>
        )}
        </>
      ) : (
      <>
      <div className="bot-speeds">
        <span className="muted tiny-text">运镜风格</span>
        {MOTION_STYLES.map((q) => (
          <button key={q.id} title={q.tip}
            className={`bot-chip${motionStyle === q.id ? ' on' : ''}`}
            onClick={() => { setMotionStyle(q.id); persist({ motionStyle: q.id }); }}>{q.label}</button>
        ))}
        {shots.length > 0 && <span className="muted tiny-text">改后点 🎲 生效</span>}
        {(() => {
          const pool = STYLE_SIZES[motionStyle] || [];
          const wide = pool.filter((n) => /^(大)?全景$/.test(n)).length;
          if (!pool.length) return null;
          return (
            <span className="muted tiny-text"
              title={`本档景别池：${pool.join(' / ')}（同一景别写得越多出现越频繁）`}>
              景别池 {wide}/{pool.length} 是全景
            </span>
          );
        })()}
      </div>

      <div className="bot-speeds">
        <span className="muted tiny-text">动作幅度</span>
        {MOTION_ENERGY.map((q) => (
          <button key={q.v} title={q.tip}
            className={`bot-chip${motionEnergy === q.v ? ' on' : ''}`}
            onClick={() => { setMotionEnergy(q.v); persist({ motionEnergy: q.v }); }}>{q.label}</button>
        ))}
        <span className="muted tiny-text" title="景别、机位、运动三项都在轮换，相邻两镜不会用同一个机位">共 {MOTION_COMBOS} 种机位组合</span>
      </div>
      </>
      )}

      {(pika || sceneAct || stage || voice) ? (
        /* Pika6 / 场景×动作 / 舞台 / 口播画布：人物图来自上游「👤 人物参考图」节点（取先连的那一个） */
        <>
          <div className="duo-refs mt8">
            <div className="duo-ref" style={{ maxWidth: 160 }}>
              <div className="duo-ref-pic">
                <HoverZoom src={ref1 ? mediaUrl(ref1) : undefined} alt="人物参考图" caption={ref1Name}>
                  {ref1
                    ? <img src={mediaUrl(ref1)} alt="人物参考图" title={ref1Name} />
                    : <span className="duo-ref-empty">未连接</span>}
                </HoverZoom>
              </div>
              <div className="duo-ref-cap">
                <b>{stage ? '人物（图1）' : voice ? '出镜人物（图1）' : '人物'}</b>
                <span title={ref1Name}>{ref1 ? ref1Name.slice(-14) : '—'}</span>
              </div>
            </div>
            {voice && (
              <div className="duo-ref" style={{ maxWidth: 160 }}>
                <div className="duo-ref-pic">
                  <HoverZoom src={prodRef ? mediaUrl(prodRef) : undefined} alt="产品参考图" caption={prodRefName}>
                    {prodRef
                      ? <img src={mediaUrl(prodRef)} alt="产品参考图" title={prodRefName} />
                      : <span className="duo-ref-empty">未连接</span>}
                  </HoverZoom>
                </div>
                <div className="duo-ref-cap">
                  <b>产品（图2）</b>
                  <span title={prodRefName}>{prodRef ? prodRefName.slice(-14) : '可选 · 产品特写用'}</span>
                </div>
              </div>
            )}
            {(stage || pika) && (
              <div className="duo-ref" style={{ maxWidth: 160 }}>
                <div className="duo-ref-pic">
                  <HoverZoom src={bgRef ? mediaUrl(bgRef) : undefined} alt="背景参考图" caption={bgRefName}>
                    {bgRef
                      ? <img src={mediaUrl(bgRef)} alt="背景参考图" title={bgRefName} />
                      : <span className="duo-ref-empty">未连接</span>}
                  </HoverZoom>
                </div>
                <div className="duo-ref-cap">
                  <b>{stage ? '舞台（图2）' : '背景（图2）'}</b>
                  <span title={bgRefName}>{bgRef ? bgRefName.slice(-14) : (pika ? '可选 · 锁背景用' : '可选')}</span>
                </div>
              </div>
            )}
          </div>
          <div className="muted tiny-text mt4">
            {ref1 ? '人物参考图就绪' : `把「👤 人物参考图」节点连到本节点（已连 ${refLinked} 个）`}
            {pika && (bgRef
              ? ' · 背景图就绪（勾「🖼 背景锁定」或「人物姿态锁定」时按下面的规则生效）'
              : ' · 想让背景照图走：把「🎨 背景参考图」节点连进来，再勾「🖼 背景锁定」')}
            {voice && (prodRef
              ? (voProdIn ? ' · 产品参考图就绪（产品特写镜＋产品入画镜）' : ' · 产品参考图就绪（只喂产品特写镜）')
              : ' · 产品特写镜没有产品图可用 → 会降级成半身/全身，想拍产品就把「📦 产品参考图」节点接进来')}
            {stage && (stageBgMode === 'wangyue'
              ? ' · 背景＝望月仙境（逐镜生 1080P 背景图＋人物合成，不吃图2）'
              : stageBgMode === 'juwu'
                ? ' · 背景＝巨物仙境（逐镜生背景图＋人物合成，不吃图2）'
                : stageBgMode === 'fuse'
                  ? ' · 背景＝融合仙境（望月×巨物跨家拼装＋人物合成，不吃图2）'
                  : (bgRef
                    ? (stageMode === 'plate' ? ' · 背景＝我的背景图（锁景，人物合进这张图）' : ' · 背景＝我的背景图（造景，只当参考对象）')
                    : ' · 想固定舞台就把「🎨 背景参考图」节点也连进来（不连则按提示词自由生成）'))}
            {voice && voBgOn && (voCutout
              ? ' · 随机换背景已开启（人物已抠像，原图背景不进画面）'
              : ' · 随机换背景已开启：第一次生成会先抠像')}
          </div>
          {pika && (
            <>
              <div className="lib-head mt8">🔒 锁定（Pika 导演台）</div>
              <div className="lib-chips">
                <button className={`bot-chip${poseLock ? ' on' : ''}`} disabled={busy}
                  title="不重摆身体：坐姿、盘腿、站姿都照参考图；手上本来就拿着的麦克风 / 支架麦克风 / 吉他也不动，不新加道具"
                  onClick={() => {
                    const v = !poseLock;
                    setPoseLock(v);
                    persist({ poseLock: v });
                    setNotice(v
                      ? '人物姿态已锁定：坐姿 / 盘腿与手上道具都照人物参考图；已排的镜要重拆或重排才会把这条写进提示词'
                      : '人物姿态锁定已关：身体按提示词自己动');
                  }}>
                  🧍 人物姿态锁定
                </button>
                <button className={`bot-chip${bgLock ? ' on' : ''}`} disabled={busy}
                  title={bgRef
                    ? '用连进来的背景图当唯一场地：人物抠像合进这张图，场景预设改选不生效（两者互斥）'
                    : '还没连「🎨 背景参考图」：勾了也不会合成，先把背景图节点连进来'}
                  onClick={() => {
                    const v = !bgLock;
                    setBgLock(v);
                    persist({ bgLock: v });
                    setNotice(v
                      ? '背景已锁定：只用连进来的背景图当场地，场景预设停用；已排的镜要重拆或重排才生效'
                      : '背景锁定已关：场景预设重新生效');
                  }}>
                  🖼 背景锁定
                </button>
              </div>
              <div className="muted tiny-text mt4">
                <b>姿态</b>{poseLock ? '锁住：坐姿 / 盘腿 + 自带麦克风、吉他照参考图' : '不锁：身体按提示词自己动'}
                {' · '}
                <b>背景</b>{bgLock
                  ? (bgRef ? '锁住：逐镜抠像合进你的背景图（场景预设停用，景别收到近景~中景，模板换成锁景版）' : '已勾但没连背景图 → 这一镜仍按文字场景')
                  : '不锁：按场景预设 / 文字造景'}
                {bgLock && bgRef ? (bgCompTpl
                  ? ' · 提示词整段换成锁景模板：场地只认合成好的图1，景别句里的环境描述已摘掉'
                  : ' · 模板被手改过：退回追加背景锁句（想更稳就把模板恢复默认）') : ''}
              </div>
            </>
          )}
        </>
      ) : duo ? (
        /* 双人版：人物图来自上游「👤 人物参考图」节点，按连线顺序 = 图1 / 图2 */
        <>
          <div className="duo-refs mt8">
            {[{ slot: 1, img: ref1, name: ref1Name }, { slot: 2, img: ref2, name: ref2Name }].map((r) => (
              <div className="duo-ref" key={r.slot}>
                <div className="duo-ref-pic">
                  <HoverZoom src={r.img ? mediaUrl(r.img) : undefined} alt={`图${r.slot}`} caption={r.name}>
                    {r.img
                      ? <img src={mediaUrl(r.img)} alt={`图${r.slot}`} title={r.name} />
                      : <span className="duo-ref-empty">未连接</span>}
                  </HoverZoom>
                </div>
                <div className="duo-ref-cap">
                  <b>图{r.slot}</b>
                  <span title={r.name}>{r.img ? r.name.slice(-12) : '—'}</span>
                </div>
              </div>
            ))}
          </div>
          <div className="row gap8 mt8" style={{ flexWrap: 'wrap', alignItems: 'center' }}>
            <button className="btn tiny" disabled={!ref1 && !ref2}
              title="连线顺序反了就点这里对调图1 / 图2"
              onClick={() => persist({ duoSwap: !duoSwap })}>⇄ 交换图1/图2</button>
            <span className="muted tiny-text">
              {ref1 && ref2 ? '两图就绪 · 拆镜后每镜可切换人物' : `已连 ${refLinked}/2 个「👤 人物参考图」节点`}
            </span>
          </div>
        </>
      ) : (
        /* 单人版：第二张参考图，所有镜头共用，接到 ref_images.ref_image_1 */
        <div className="row gap8 mt8" style={{ flexWrap: 'wrap', alignItems: 'center' }}>
          <span className="muted tiny-text">参考图 2</span>
          <button className="btn tiny" onClick={() => ref2Ref.current?.click()} disabled={refBusy}
            title="可选：所有镜头共用第二张参考图（服装 / 场景），提示词里用 <Picture 2> 指代">
            {refBusy ? '上传中…' : refImage2 ? '更换' : '＋ 加一张'}
          </button>
          {refImage2 && <button className="btn tiny" onClick={clearRef2}>清除</button>}
          {refImage2 && <span className="muted tiny-text" title={refImage2}>{refImage2Name.slice(-18)}</span>}
          <input ref={ref2Ref} type="file" accept="image/*" hidden
            onChange={(e) => { pickRef2(e.target.files?.[0]); e.currentTarget.value = ''; }} />
        </div>
      )}

      <div className="lib-head mt8">🧭 视频生成路径（{canvasLabel}）</div>
      <div className="muted tiny-text" style={{ lineHeight: 1.8 }}>
        <div><b>① 出图</b>　{pathImage}</div>
        <div><b>② 提示词</b>　{pathPrompt}</div>
        <div><b>③ 提交</b>　{pathEngine}</div>
        <div><b>④ 兜底</b>　{pathFallback}</div>
        <div style={{ marginTop: 4, opacity: 0.85 }}>
          其余画布同一套顺序：场景×动作＝锁景 / 造景 + bot+Pika6 · 故事＝首尾帧 FLF 或单帧 ref2v · 口播＝抠像 + bot+Pika6 · Pika / 双人＝参考图直传。
        </div>
      </div>

      <label className="bot-line">画面比例
        <select value={aspect} onChange={(e) => setAspect(e.target.value)}>
          <option value="9:16 (Portrait Widescreen)">9:16 竖屏</option>
          <option value="16:9 (Landscape Widescreen)">16:9 横屏</option>
          <option value="1:1 (Square)">1:1 方形</option>
          <option value="3:4 (Portrait Standard)">3:4 竖版</option>
        </select>
      </label>

      {story && (
        <>
          {storyChain ? (
            <div className="muted tiny-text mt4" title="这条故事画布专用一条模型链；要试另一条请用顶部对应的故事画布按钮">
              模型链固定：<b>{workflowId}</b>（{' '}
              {storyChain === 'pi' ? 'pi-H3 2步 DWD + Sage' : 'Pika6 6步'}，产物前缀 <b>{storyPrefix}</b> ）
            </div>
          ) : (
            <label className="bot-line" title="旧版故事画布：两条链都能选。新的两个故事画布已各自锁链，不必再切换/回滚">
              <b>模型链</b>
              <select value={workflowId} onChange={(e) => {
                const v = e.target.value;
                persist({ workflowId: v, steps: v.includes('DWD4') ? 4 : v.includes('piH3') ? 2 : 6 });
              }}>
                <option value="Minimax+H3+bot+piH3-DWD4">pi-H3 4步 DWD + Sage（舞台画布）</option>
                <option value="Minimax+H3+bot+piH3-DWD2">pi-H3 2步 DWD + Sage（实验，快）</option>
                <option value="Minimax+H3+bot+Pika6">Pika6 6步（原版）</option>
              </select>
            </label>
          )}
          <label className="bot-line" title="写一小段故事就行，拆镜时会自动润色扩写到足够每一镜的长度；每镜故事还能单独手改。也可以直接粘一张分镜表（| 镜号 | 时长 | 画面描述 | 动作描述 |），拆镜时按表里的镜号/秒数/画面逐镜出片，不再按 4 幕随机排">
            <b>故事概要</b>（拆镜时润色改写到每一镜，或直接粘分镜表）
            <textarea rows={8} value={synopsis} placeholder={'例：深夜，一名旅人独自走在雨后的旧街。他在老店门前停下，推开那扇门，与多年未见的老友重逢。\n\n也可以直接粘分镜表：\n| 镜号 | 时长 | 画面描述 | 动作描述 |\n| ---- | ---- | ---- | ---- |\n| 1 | 5s | 清晨卧室，窗帘漏进柔和晨光，床铺安静空着 | 镜头缓缓推进，停在床沿 |\n| 2 | 5s | 女孩躺在被窝里，眼闭着，神态安稳熟睡 | 轻轻翻身，睫毛微动 |'}
              onChange={(e) => { setSynopsis(e.target.value); persist({ synopsis: e.target.value }); }} />
          </label>
          {synopsis.trim().startsWith('|') || /\|\s*镜号/.test(synopsis) ? (
            <div className="muted tiny-text mt4" style={{ color: '#7fe3a1' }}>
              识别到分镜表：镜号＝镜序，时长＝这一镜秒数，画面描述＝场景与人物环境，动作描述＝这一镜身体的表演（这句会顶掉通用动线写进提示词）。
              没写时长就按「每镜秒数」走；列按表头名认，顺序可换，也可以只写 镜号 / 画面描述 / 动作描述 三列。
              空镜（描述里没有人）→ 造景·空镜，只出背景图；躺 / 坐 / 抬臂 / 翻身这类姿态 → 造景·姿态，人物图当参考，场景由模型按描述现搭；站 / 走 → 锁景·首尾帧，先出空背景再合成两帧。
              （造景＝景只在文字里，每镜现搭，跨镜可能不连戏；锁景＝景已落成像素，所有镜都在这个空间里演，跨镜一致。）
            </div>
          ) : null}
          <label className="bot-line" style={{ alignItems: 'flex-start', gap: 8 }}
            title="首尾帧模式：拆镜时把线索写成 4 幕的一条故事，每镜先定「角色动线（从哪个站位走到哪个站位）+ 运镜」，再据此出一张空背景，同一个人按首帧站位/尾帧站位各合成一次，两张图交给 H3 FL2VA（first_frame / last_frame）。同背景同人、只差位移与占比，两帧之间才会平滑过渡；换成两张不同背景会直接硬切（实测）。">
            <input type="checkbox" checked={flf} onChange={(e) => {
              const v = e.target.checked;
              setFlf(v);
              persist({ flf: v });
              setNotice(v
                ? '首尾帧已开：点「拆镜」会按 4 幕故事排每镜的动线与运镜，并生成首帧/尾帧两张图，再走 FL2VA。已排的镜不会自动变，需重新拆镜。'
                : '首尾帧已关：回到单帧参考图 + ref2v 的老路子');
            }} />
            <span>
              <b>🎞 首尾帧出片</b>（动线 + 运镜 → 首帧/尾帧两张图 → FL2VA）
              <span className="muted tiny-text" style={{ display: 'block', marginTop: 2 }}>
                每镜多两步：Qwen 生 1080P 空背景（约 30~60 秒）→ 同一个人按「首帧站位 / 尾帧站位」合成两次。
                链换成 <b>minimax_img_flf_video</b>（两个 LoadImage 分别放首帧、尾帧，H3 fl2va 插值）。
              </span>
            </span>
          </label>
          {flf && storyPlan && (
            <div className="muted tiny-text mt4" title="整条故事按幕分段；改这里的文字不会回写到分镜，分镜请逐镜改">
              <b>整条故事</b>（{storyPlan.acts.map((a) => `${a.cn}${a.placeCn}·${a.to - a.from}镜`).join(' → ')}）
              <div style={{ whiteSpace: 'pre-wrap', marginTop: 4 }}>{storyPlan.story}</div>
            </div>
          )}
          <div className="muted tiny-text mt4">
            {shots.length
              ? `已扩写成 ${shots.length} 镜故事；展开任意一镜可看该镜文字并单独改写`
              : synopsis.trim() ? `概要 ${synopsis.trim().length} 字 → 拆镜后自动扩写到每镜一段` : '先写故事，再按 MP3 拆镜'}
          </div>
        </>
      )}

      {(sceneAct || stage) && (
        <>
          <div className="muted tiny-text mt4" title="舞台画布与故事画布、场景×动作画布的链互不覆盖">
            模型链：<b>{workflowId}</b>（{chainShort(workflowId)}，产物前缀 <b>{storyPrefix}</b> ）
          </div>
          {stage && (
            <label className="bot-line" title="四条链都吃「图1 人物 + 图2 舞台 + 音频驱动口型」；只是速度与侧重不同，切换后已排镜头的区间/种子/运镜不变，只影响生成">
              <b>模型链</b>（可选，按需换）
              <select value={workflowId}
                onChange={(e) => {
                  const v = e.target.value;
                  const ch = stageChain(v);
                  setSteps(ch.steps);
                  persist({ workflowId: v, steps: ch.steps });
                }}>
                {STAGE_CHAINS.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label} · 720P ≈ {fmtSec(stageShotSec(mp, c.id))}/镜
                  </option>
                ))}
              </select>
            </label>
          )}
          {stage && (
            <div className="muted tiny-text mt4">
              {stageChain(workflowId).note}；{mp >= 0.9 && mp <= 0.95 ? '当前 720P（0.92MP ≈ 720×1280）' : `当前 ${mp}MP`}
              单镜 ≈ <b>{fmtSec(perShotSec)}</b>
              {shots.length ? ` · 整片 ${shots.length} 镜 ≈ ${fmtSec(shots.length * perShotSec)}` : ''}
            </div>
          )}
          <div className="lib-head mt8">🎞 出片引擎</div>
          <div className="lib-chips">
            <button className={`bot-chip${videoBackend === 'h3' ? ' on' : ''}`} disabled={busy}
              title="默认链 bot+Pika6（AudioDrive 锁口型、成片音轨直通原曲）：所有画布默认走它；这一镜没有音频时自动落 fl2va+Pika6"
              onClick={() => { setVideoBackend('h3'); persist({ videoBackend: 'h3' }); }}>
              🎛 H3 工作流（默认 · bot+Pika6）
            </button>
            <button className={`bot-chip${videoBackend === 'tela' ? ' on' : ''}`} disabled={busy}
              title="tela（本机 serve）：默认档 fl2va + Pika LoRA，画质实、参考图照抄，但这一档没有「音频→画面」条件层——音轨可以是原曲，嘴形不跟原曲走（要口型请用 H3 工作流的 bot+Pika6，或启动时切 TELA_PROFILE=pika6ref 走 ref2va，本机很慢）"
              onClick={() => { setVideoBackend('tela'); persist({ videoBackend: 'tela' }); }}>
              ⚡ tela（画质对照 · 不锁口型）
            </button>
          </div>
          <div className="muted tiny-text mt4">
            {videoBackend === 'tela'
              ? <>当前＝tela：参考图内联提交，每镜按秒数换算帧数（8 秒＝192 帧，正好在网格上）；720P 5 秒实测约 4 分钟、8 秒约 6~7 分钟。tela 与 ComfyUI 抢显存，开跑前会先让 ComfyUI 卸模型。tela 没有首尾帧端口与音频入口，手型/口型都不跟原曲。</>
              : <>当前＝H3 工作流（ComfyUI，默认）：所有画布默认链是 <b>bot+Pika6</b>（VRGDG AudioDrive 锁口型、成片音轨直通原曲）。这一镜没有音频时自动落 fl2va+Pika6（同权重、99s/3秒）；故事画布烧图后走首尾帧链。</>}
          </div>

          <div className="bot-stat" style={{ marginTop: 8 }}>
            {sceneAct && <span>场景 {SCENE_TEMPLATES.length}（{SCENE_CATEGORIES.length} 类）</span>}
            {stage ? <span>身段 {countActions('vocal')} · 表情 {countActions('face')} · 舞蹈 {countActions('dance')}</span> : <span>动作 {ACTION_TEMPLATES.length}（{ACTION_CATEGORIES.length} 类）</span>}
            {stage && <span>道具 {STAGE_PROPS.length}</span>}
            {stage && <span className="bot-stat-hi">动作 / 表情 / 道具勾上即每镜都有</span>}
            {sceneAct && <span>组合 {SCENE_ACTION_COMBOS}</span>}
            {shots.length > 0 && <span className="bot-stat-hi">已排 {shots.length} 镜</span>}
          </div>

          {sceneAct && (
            <>
              <div className="lib-head mt8">🎲 场景：在哪一类里随机</div>
              <div className="lib-chips">
                <button className={`bot-chip${sceneCat ? '' : ' on'}`} disabled={busy}
                  title="全池随机：所有类别一起抽"
                  onClick={() => { setSceneCat(''); persist({ sceneCat: '' }); }}>
                  🌐 全部 {SCENE_TEMPLATES.length}
                </button>
                {SCENE_CATEGORIES.map((c) => (
                  <button key={c.id} className={`bot-chip${sceneCat === c.id ? ' on' : ''}`} disabled={busy}
                    title={`${c.tip}（选它＝只在这一类里抽场景）`}
                    onClick={() => { setSceneCat(c.id); persist({ sceneCat: c.id }); }}>
                    {c.emoji} {c.name} {countScenes(c.id)}
                  </button>
                ))}
              </div>
            </>
          )}

          {stage ? (
            <>
              <div className="lib-head mt8">🖼 场地（背景）</div>
              <div className="lib-chips">
                <button className={`bot-chip${stageBgMode === 'ref' ? ' on' : ''}`} disabled={busy}
                  title={bgRef
                    ? '用「🎨 背景参考图」节点送进来的那张图当唯一场地：人物抠像后贴进去，场地完全由你的图决定'
                    : '还没连「🎨 背景参考图」。现在选它等于“不指定场地”，只能靠提示词；连上那张图之后回到这里选锁景才会真的用上'}
                  onClick={() => { setStageBgMode('ref'); persist({ stageBgMode: 'ref' }); }}>
                  🎨 我的背景图{bgRef ? '' : '（未连接）'}
                </button>
                <button className={`bot-chip${stageBgMode === 'wangyue' ? ' on' : ''}`} disabled={busy}
                  title="望月仙境：三条场景线（人间古境 / 天宫仙阙 / 星河神坛）× 8 层子元素按时间因子逐镜随机组合，用完即弃"
                  onClick={() => { setStageBgMode('wangyue'); persist({ stageBgMode: 'wangyue' }); }}>
                  🌙 望月仙境
                </button>
                <button className={`bot-chip${stageBgMode === 'juwu' ? ' on' : ''}`} disabled={busy}
                  title="巨物仙境：六条线（通天巨瀑 / 峡谷巨冰月 / 星空浮空天宫 / 白玉盘龙巨柱 / 山嵌仙宫 / 凤凰彩壁），巨物的体量靠像素不靠文字"
                  onClick={() => { setStageBgMode('juwu'); persist({ stageBgMode: 'juwu' }); }}>
                  🏔 巨物仙境
                </button>
                <button className={`bot-chip${stageBgMode === 'fuse' ? ' on' : ''}`} disabled={busy}
                  title="融合仙境：望月三条线 + 巨物六条线拆成同一套元素槽位，同一画面里跨世界观随机拼；主结构决定空间骨架"
                  onClick={() => { setStageBgMode('fuse'); persist({ stageBgMode: 'fuse' }); }}>
                  🧬 融合仙境
                </button>
              </div>

              <div className="lib-head mt8">落地方式（同一个场地，锁进像素还是只写词）</div>
              <div className="lib-chips">
                <button className={`bot-chip${stageMode === 'plate' ? ' on' : ''}`}
                  title="锁景：先把场地落成一张 1080P 图（我的背景图直接用，仙境来源现生成），人物抠像合成进去，只把这张合成图交给模型。场地、透视、材质全锁在像素里，跨镜一致"
                  onClick={() => { setStageMode('plate'); persist({ stageMode: 'plate', stageComposite: true }); }}>
                  📷 锁景（合成进画面）
                </button>
                <button className={`bot-chip${stageMode === 'prompt' ? ' on' : ''}`}
                  title="造景：只给模型人物图，场地全靠提示词里那句场景描述现搭。快、构图自由，代价是同一个场地跨镜长得不完全一样"
                  onClick={() => { setStageMode('prompt'); persist({ stageMode: 'prompt', stageComposite: false }); }}>
                  ✍ 造景（只写进提示词）
                </button>
              </div>
              <div className="bot-stat mt4" title="这是本节点当前组合的真实行为，不是宣传语">
                → 每镜：{stagePlanText}
              </div>
              <div className="lib-head mt8">🎛 背景陈设</div>
              <label className="bot-check" title="勾上＝提示词里写一句「身后同一舞台有一支正在演奏的现场乐队」（鼓手、吉他、贝斯、键盘，乐手虚化不抢脸）；不勾＝换成空舞台句。这是提示词层、不改像素：锁景时你的背景图里本来就有乐队，勾掉也去不掉">
                <input type="checkbox" checked={stageBand}
                  onChange={(e) => {
                    const v = e.target.checked;
                    setStageBand(v);
                    persist({ stageBand: v });
                  }} />
                🎸 背景乐队（身后同一舞台演奏）
              </label>
              <label className="bot-check" title="勾上＝提示词里写「舞台后方有一面 LED 大屏 / 屏幕墙」；不勾＝把各版 LED 墙的写法整段换成哑光布景板，避免屏上出现文字或杂乱画面。同样是提示词层：锁景时以你的背景图为准">
                <input type="checkbox" checked={stageScreen}
                  onChange={(e) => {
                    const v = e.target.checked;
                    setStageScreen(v);
                    persist({ stageScreen: v });
                  }} />
                🖥 背景大屏（LED 墙 / 屏幕）
              </label>
              <div className="lib-head mt8">🎸 乐器（自弹自唱）</div>
              <div className="lib-chips">
                {STAGE_INSTRUMENTS.map((it) => (
                  <button key={it.id} className={`bot-chip${stageInstrument === it.id ? ' on' : ''}`} disabled={busy}
                    title={it.note}
                    onClick={() => { setStageInstrument(it.id); persist({ stageInstrument: it.id }); }}>
                    {it.label}
                  </button>
                ))}
              </div>
              <div className="muted tiny-text mt4">
                默认「继承参考图」：素材抱着琴就保琴、空手就空手。勾上吉他档后，下面那排「麦克风形态」自动让位
                ——手要按弦，麦克风只能是支架，由乐器句自带；手部句也会从「保持原手位」换成「双手在琴上」的演奏句
                （不换会同时要求两件事，模型折中的结果就是多出一把琴）。
                {stageInstrument !== 'inherit' ? ' 当前：双手在琴上，「举手举麦」这类动作已从身段池剔掉。' : ''}
              </div>
              <div className="lib-head mt8">🎤 麦克风形态（默认继承参考图）</div>
              <div className="lib-chips">
                {STAGE_MICS.map((m) => (
                  <button key={m.id} className={`bot-chip${stageMic === m.id ? ' on' : ''}`} disabled={busy}
                    title={m.note}
                    onClick={() => { setStageMic(m.id); persist({ stageMic: m.id }); }}>
                    {m.label}
                  </button>
                ))}
              </div>
              <div className="muted tiny-text mt4">
                提示词只能「要」一个形态，改不到像素里已有的东西：素材本来就拿着麦、架着支架麦时，
                <b>继承参考图</b> 最稳；只有要让素材换形态、或抠像把支架剔掉后想补回来，才选下面几档。
                {stageKeepProps ? ' 已勾「保留原图道具」，抠像不剔支架，这几档只是再加一句提示词加强。' : ''}
                {stageMic !== 'inherit' && stageMode === 'plate'
                  ? ' 现在走锁景：支架若被抠像剔掉，模型会按提示词自己补一根，位置和比例与素材不会完全一致。'
                  : ''}
                {stageInstrument !== 'inherit' ? ' ⚠ 乐器档已生效，这里选什么都不写进提示词（双手在琴上，麦由乐器句的支架承担）。' : ''}
              </div>
              <div className="muted tiny-text mt4">
                改这三项不重排分镜：已排镜直接点 ▶ 重跑就按新设置改写提示词；要整片统一就点「🎲 重排动作」或重新拆镜。
                {stageMode === 'plate'
                  ? ' 锁景时场地来自合成像素，这两项只能改提示词对场地的描述，能不能真去掉取决于背景图里有没有。'
                  : ''}
              </div>
              {stageBgMode === 'ref' ? (
                <div className="muted tiny-text mt4">
                  我的背景图：{bgRef ? <b>已连接</b> : <b>未连接</b>}
                  {bgRef
                    ? (stageMode === 'plate'
                      ? '。锁景时把人物抠像贴进这张图，场地 100% 来自你的图（实测唯一可靠）。'
                      : '。造景时它只作「参考对象」，模型仍可能自己编场地——要它就真的上镜，切「📷 锁景」。')
                    : '。现在等于“不指定场地”，靠提示词自由生成；连一张「🎨 背景参考图」节点进来才会真的用上。'}
                </div>
              ) : stageBgMode === 'wangyue' ? (
                <div className="muted tiny-text mt4">
                  望月仙境：<b>不使用</b>「🎨 背景参考图」——{WANGYUE_SCENES.length} 条场景线 ×{WANGYUE_SCENES[0].layers.length} 层子元素，
                  按时间种子逐镜重拼 → 锁景时先用 Qwen2.1-Turbo 出一张 <b>1080P 空景图</b>（16 步曲线，约 30~90 秒/新场景，同图有缓存）
                  → 人物抠像合成。背景里<b>没有一个人</b>，人只来自图1
                </div>
              ) : stageBgMode === 'juwu' ? (
                <div className="muted tiny-text mt4">
                  巨物仙境：{JUWU_SCENES.length} 条线 ×{JUWU_SCENES[0].layers.length} 层元素组件，逐镜按时间因子重拼 → 锁景时先出一张<b>空的巨物背景图</b>（1080P＋16 步曲线，约 30~90 秒/新场景，同图有缓存）
                  → 人物抠像合成。背景里刻意<b>没有一个人</b>，人只来自图1；第一镜会多花一分钟，之后同素材不重复
                </div>
              ) : (
                <div className="muted tiny-text mt4">
                  融合仙境：{FUSION_LINES.length} 条线拆成 10 个元素槽位，同一画面里跨世界观抽签（如「白玉盘龙巨柱 × 天宫仙阙」）
                  → 锁景时 Qwen2.1-Turbo 出 <b>1080P 空景图</b> → 人物抠像合成
                  <div className="row gap8 mt8 nodrag">
                    <span className="muted tiny-text" style={{ whiteSpace: 'nowrap' }}>混搭度</span>
                    <input className="size-slider nodrag" type="range" min={0} max={100} step={5}
                      value={Math.round(fuseMix * 100)}
                      title="每一层元素跨世界观抽的概率：0＝只用主结构那一家的元素（纯粹单家世界观），100＝能跨的全跨"
                      onChange={(e) => {
                        const v = Math.max(0, Math.min(100, Number(e.target.value))) / 100;
                        setFuseMix(v);
                        persist({ fuseMix: v });
                      }} />
                    <span className="muted tiny-text" style={{ width: 42, textAlign: 'right' }}>{Math.round(fuseMix * 100)}%</span>
                    <button className="btn tiny ghost" title="恢复默认 45%"
                      onClick={() => { setFuseMix(0.45); persist({ fuseMix: 0.45 }); }}>重置</button>
                  </div>
                  <div style={{ marginTop: 4 }}>
                    {fuseMix <= 0.02
                      ? '当前＝完全不混：主结构那一家从头到尾，等于「随机望月」或「随机巨物」'
                      : fuseMix >= 0.98
                        ? '当前＝极限混搭：除了平台地面与天体，其余层几乎全部跨家，画面最奇但最容易失控'
                        : `当前每镜约 ${Math.round(fuseMix * 10)}/10 层跨家；平台地面与天体几乎不跨（三次方衰减），不会出现「天宫浮在无云深空」`}
                  </div>
                </div>
              )}

              <div className="lib-head mt8">🎛 合成细节{stageMode === 'plate' ? '' : '（当前不合成，这里没有生效项）'}</div>
              {stageMode === 'plate' ? (
                <>
                  <label className="bot-check" title="勾上＝人物素材自带麦架、支架麦、乐器架时，合成不做抠像、改成整图贴入（只做左右/顶部羽化），支架不会整根消失。代价：原图底色会带一点进画面，只适合棚拍纯色底的定妆照；真实场景照请关掉">
                    <input type="checkbox" checked={stageKeepProps}
                      onChange={(e) => { setStageKeepProps(e.target.checked); persist({ stageKeepProps: e.target.checked }); }} />
                    🎤 保留原图道具（麦架 / 支架 / 乐器，不抠像）
                  </label>
                  <label className="bot-check" title="勾上＝先让 Qwen 改图把人物定妆照改成舞台侧逆光，再抠像合成（每个角色只跑一次，约 2 分钟，之后全片复用同一张）。代价：改图会轻微重画衣料，勾了先出一张看脸和衣服再决定">
                    <input type="checkbox" checked={stageRelight}
                      onChange={(e) => { setStageRelight(e.target.checked); persist({ stageRelight: e.target.checked }); }} />
                    💡 舞台光重打光（实验：换光向，可能轻微改衣料）
                  </label>
                  <div className="muted tiny-text mt4">
                    合成默认已经做了<b>预乘缩放、哑光修边、边缘去污、环境色偏、亮侧轮廓光、脚底落影、统一颗粒</b>，这两项是额外的两道。
                    「保留道具」适合素材自带独立立杆；「重打光」只在需要全片统一光向时才开，白纱这类半透材质会被改层数。
                  </div>
                </>
              ) : (stageBgMode === 'ref' && bgRef) ? (
                <>
                  <label className="bot-check" title="勾上＝把背景图在参考位再注入一次（ref_image_2），模型更愿意照着它摆场地；不勾＝只当普通第二张图用一次。不增加耗时">
                    <input type="checkbox" checked={stageBgBoost}
                      onChange={(e) => { setStageBgBoost(e.target.checked); persist({ stageBgBoost: e.target.checked }); }} />
                    🏟 背景图双注入（造景模式下唯一能让背景更“像”的旋钮）
                  </label>
                  <div className="muted tiny-text mt4">
                    造景不烧像素，背景图只能当参考对象：勾上双注入能提高“像”的概率，但场地仍可能被模型改写。
                    想要<b>100% 是你的图</b>，只能切「📷 锁景」——这一步没有捷径。
                  </div>
                </>
              ) : (
                <div className="muted tiny-text mt4">
                  造景模式：场地只写进提示词，不做抠像合成，所以「保留原图道具」「重打光」都没有生效对象。
                </div>
              )}
              <div className="lib-head mt8">🎙 演唱形式</div>
              <div className="lib-chips">
                {([
                  ['solo', '🎤 单人演唱', '一个人唱：图1 传单人定妆照，景别池不限制'],
                  ['duet', '👥 双人对唱', '两个人轮流唱：图1 传两人并排素材，左边一句、右边一句各配一个动作，景别压到中全景为主'],
                  ['chorus', '🎶 双人合唱', '两个人并肩同向、同一拍同时开口、同一套动作；图1 同样要两人并排，景别同样压到中全景为主'],
                ] as const).map(([id, cn, tip]) => (
                  <button key={id} className={`bot-chip${stageVocal === id ? ' on' : ''}`} title={tip}
                    onClick={() => {
                      setStageVocal(id);
                      persist({ stageVocal: id, stageDuet: id !== 'solo' });
                      if (shots.length) replanStage(stageActsOn, stagePropsOn);
                    }}>
                    {cn}
                  </button>
                ))}
              </div>
              <div className="muted tiny-text mt4">
                {stageVocal === 'solo'
                  ? '当前＝单人演唱（默认）。'
                  : stageVocal === 'duet'
                    ? '当前＝双人对唱：每镜两人同框，左一句右一句各配一个动作，合成按列直方图给左右各打一枚落影与一道轮廓光。图1 建议两人间距留一个拳头的空，别贴边。'
                    : '当前＝双人合唱：两人并肩同向、同时开口、同一套动作；合成端与对唱同一套（左右各一枚落影）。图1 同样要两人并排素材。'}
                {stageVocal !== 'solo' ? ' 近景会裁掉一个人，所以景别池自动切到中全景为主。' : ''}
              </div>
              {styleSection}
              <div className="lib-head mt8">📷 歌手机位（拆镜时在勾选的里逐镜随机，最近三镜不撞；改勾选＝只换机位，景别与运动不动）</div>
              <div className="lib-chips">
                {STAGE_CAMERAS.map((nm) => {
                  const on = stageCamSel.includes(nm);
                  const piece = MOTION_ANGLE.find((p) => p.name === nm);
                  return (
                    <button key={nm} className={`bot-chip${on ? ' on' : ''}`}
                      disabled={busy || (on && stageCamSel.length === 1)}
                      title={`${piece?.text || nm}${on ? '（已勾选，切镜时会抽到）' : '（未勾选，切镜时不会抽到）'}`}
                      onClick={() => {
                        const next = on ? stageCamSel.filter((x) => x !== nm) : [...stageCamSel, nm];
                        setStageCamSel(next);
                        persist({ stageCamSel: next });
                        if (shots.length) rerollCameras();
                      }}>
                      {on ? '✓' : '＋'} {nm}
                    </button>
                  );
                })}
                <button className="bot-chip" disabled={busy || stageCamSel.length === STAGE_CAMERAS.length}
                  title="把九个歌手机位全部勾上" onClick={() => {
                    const next = [...STAGE_CAMERAS];
                    setStageCamSel(next);
                    persist({ stageCamSel: next });
                    if (shots.length) rerollCameras();
                  }}>全选</button>
              </div>
              <div className="lib-head mt8">🎲 动作 / 道具 / 表情（各自勾选，勾上即每镜都随机抽一条）</div>
              <label className="bot-check" title="勾上＝每一镜都随机排一个舞台动作；不勾＝全程只有演唱律动，不排动作">
                <input type="checkbox" checked={stageActsOn}
                  onChange={(e) => {
                    const v = e.target.checked;
                    setStageActsOn(v);
                    persist({ stageActsOn: v });
                    if (shots.length) replanStage(v, stagePropsOn);
                  }} />
                {actionCat === 'dance' ? '💃 舞蹈律动' : actionCat === 'vocal' ? '🎙 歌手身段' : '🎭 舞台动作'}（{countActions(actionCat || 'vocal+dance')} 条）
              </label>
              <div className="lib-chips">
                {['vocal', 'dance'].map((id) => {
                  const c = ACTION_CATEGORIES.find((x) => x.id === id);
                  if (!c) return null;
                  return (
                    <button key={id} className={`bot-chip${actionCat === id ? ' on' : ''}`} disabled={busy}
                      title={`${c.tip}（选它＝动作只在这一类里抽，已排镜头会按新类别重排）`}
                      onClick={() => {
                        setActionCat(id);
                        persist({ actionCat: id });
                        if (shots.length) replanStage(stageActsOn, stagePropsOn);
                      }}>
                      {c.emoji} {c.name} {countActions(id)}
                    </button>
                  );
                })}
                <button className={`bot-chip${actionCat ? '' : ' on'}`} disabled={busy}
                  title="两类混着抽：微动作与舞蹈都可能出现"
                  onClick={() => {
                    setActionCat('');
                    persist({ actionCat: '' });
                    if (shots.length) replanStage(stageActsOn, stagePropsOn);
                  }}>
                  🌐 两类混抽 {countActions('vocal') + countActions('dance')}
                </button>
              </div>
              <label className="bot-check" title="勾上＝每一镜都随机来一件现场道具（荧光棒、舞台烟雾、冷焰火…）；不勾＝全程干净舞台">
                <input type="checkbox" checked={stagePropsOn}
                  onChange={(e) => {
                    const v = e.target.checked;
                    setStagePropsOn(v);
                    persist({ stagePropsOn: v });
                    if (shots.length) replanStage(stageActsOn, v);
                  }} />
                🎪 现场道具（{STAGE_PROPS.length} 件）
              </label>
              <label className="bot-check" title="勾上＝每一镜都叠一个表情变化（眉眼、嘴唇、鼻息、喉头，50 条）；与上面的歌手身段同时选中、同镜叠用，两个池各自用时间种子随机、互不重复。不勾＝只做身段不换表情">
                <input type="checkbox" checked={stageFaces}
                  onChange={(e) => {
                    const v = e.target.checked;
                    setStageFaces(v);
                    persist({ stageFaces: v });
                    if (shots.length) replanStage(stageActsOn, stagePropsOn, seed0, v);
                  }} />
                😶 表情控制（{countActions(FACE_ACTION_CAT)} 条）
              </label>
              {stage && stageFaces && shots.length > 0 && (
                <div className="lib-chips">
                  <button className="bot-chip" disabled={busy} title="整批重排表情：动作与道具不动，一条一轮不重复" onClick={rerollStageFaces}>
                    🎲 重排表情
                  </button>
                </div>
              )}
              <div className="lib-head mt8">⚙ 生成质量（与场地无关，整条链都吃）</div>
              <label className="bot-check" title="勾上＝参考图按短边 2048 处理（ref_image_size=max），人物脸与舞台细节更保真，但每镜明显更慢；不勾＝默认 match，够用且快。锁景时它作用的是合成图">
                <input type="checkbox" checked={stageRefMax}
                  onChange={(e) => { setStageRefMax(e.target.checked); persist({ stageRefMax: e.target.checked }); }} />
                🔍 参考图高保真（慢）
              </label>
            </>
          ) : (
            <>
              {styleSection}
              <div className="lib-head mt8">🎲 动作：在哪一类里随机</div>
              <div className="lib-chips">
                <button className={`bot-chip${actionCat ? '' : ' on'}`} disabled={busy}
                  title="全池随机：所有类别一起抽"
                  onClick={() => { setActionCat(''); persist({ actionCat: '' }); }}>
                  🌐 全部 {ACTION_TEMPLATES.length}
                </button>
                {ACTION_CATEGORIES.map((c) => (
                  <button key={c.id} className={`bot-chip${actionCat === c.id ? ' on' : ''}`} disabled={busy}
                    title={`${c.tip}（选它＝只在这一类里抽动作）`}
                    onClick={() => { setActionCat(c.id); persist({ actionCat: c.id }); }}>
                    {c.emoji} {c.name} {countActions(c.id)}
                  </button>
                ))}
              </div>
            </>
          )}

          {sceneAct && (
            <>
              <div className="lib-head mt8">🧱 场地（背景）· 落地方式</div>
              <div className="lib-chips">
                <button className={`bot-chip${sceneMode === 'prompt' ? ' on' : ''}`}
                  title="造景：人物图直喂，场景句只写进提示词，模型每镜自己搭。快、构图自由，代价是同一个「老书房」跨镜长得不一样"
                  onClick={() => { setSceneMode('prompt'); persist({ sceneMode: 'prompt' }); }}>
                  ✍ 造景（只写进提示词）
                </button>
                <button className={`bot-chip${sceneMode === 'plate' ? ' on' : ''}`}
                  title="锁景：按本镜场景卡先出一张 1080P 空景图，再把人物抠像合成进去，场地（地面、墙体、景深、光）锁在像素里，跨镜一致"
                  onClick={() => { setSceneMode('plate'); persist({ sceneMode: 'plate' }); }}>
                  📷 锁景（合成进画面）
                </button>
              </div>
              <div className="muted tiny-text mt4">
                {sceneMode === 'prompt'
                  ? '当前＝造景：场景只写进提示词，不烧图、不合成；同一场景跨镜会略有差异。'
                  : '当前＝锁景：每个新场景多一次约 40 秒空景出图（同场景句有缓存，第二镜起直接命中），场地跨镜一致。'}
              </div>
              <div className="lib-head mt8">🎙 演唱形式</div>
              <div className="lib-chips">
                {([
                  ['solo', '🎤 单人演唱', '一个人演：图1 传单人素材，景别按场景下限走'],
                  ['duet', '👥 双人对唱', '图1 传两人并排合影；开场句改「左边一位、右边一位」，每镜左右各配一个动作，景别强制中景/中全景/全景'],
                  ['chorus', '🎶 双人合唱', '图1 同样两人并排；两人并肩同向、同一拍同时开口、做同一套动作，景别同样强制中全景为主'],
                ] as const).map(([id, cn, tip]) => (
                  <button key={id} className={`bot-chip${sceneVocal === id ? ' on' : ''}`} title={tip}
                    onClick={() => {
                      setSceneVocal(id);
                      persist({ sceneVocal: id, sceneDuet: id !== 'solo' });
                      if (shots.length) setNotice('演唱形式已记录：已排好的分镜不会自动变，点「🧩 拆镜并配对场景×动作」重排一次才会换动作与景别。直接点 ▶ 重跑也会按当前形式改写提示词。');
                    }}>
                    {cn}
                  </button>
                ))}
              </div>
              <div className="muted tiny-text mt4">
                {sceneVocal === 'solo'
                  ? '默认＝单人演唱。传两个人并排的合影却不切到双人，模型会把第二个人当「多余元素」，只画一个。'
                  : sceneVocal === 'duet'
                    ? '当前＝双人对唱：开场句改成「图1 里站着两位歌手，左边一位、右边一位」，动作拆成左右各一条，景别池切到中景 / 中全景 / 全景。图1 必须是两人并排的一张图，两人之间留一个拳头的空、别贴边。'
                    : '当前＝双人合唱：两人并肩同向、同时开口、同一套动作；景别池同样切到中景 / 中全景 / 全景，图1 同样要两人并排。'}
              </div>
            </>
          )}

          <div className="muted tiny-text mt4">
            {stage ? (
              <>
                规则：每镜固定 <b>一套演唱运镜</b>——主力是<b>缓拉揭示、半弧环绕、平行横移、环绕缓推</b>，
                段落收尾用<b>摇臂上升、后拉带升</b>，留白用<b>静止凝视</b>，现场感用<b>前景掠过</b>。
                <b>跳切已摘掉</b>（整片本来就每 8 秒一硬切，镜内再切一次等于 4 秒一刀，模型也做不到真切点）；
                <b>荷兰倾斜</b>降为低频（约 1/8 镜次），只在前半段斜、末拍回正，不再整镜斜着端。
                这两条都会自动改写模板里「单镜不切」「不要倾斜」的约束，不用手改提示词。
                <b>舞台动作</b>和<b>现场道具</b>勾上就<b>每镜都有</b>，
                相邻两镜不撞同一件；不勾就整片干净，只有主唱在唱。
                动作默认只用<b>歌手身段</b>（{countActions('vocal')} 条微动作：重心左右换、手指打拍、单臂缓抬…），
                脚不离地、手始终在腰线以上、不做位移；想要副歌爆点可以切到<b>舞蹈律动</b>，或两类混抽。
                <b>表情控制</b>（{countActions(FACE_ACTION_CAT)} 条）是独立的一份池，和身段<b>同时勾选</b>时每镜各抽一条叠进同一句提示词，
                两个池各用自己的时间种子、互不重复；只勾表情就是“人不动、只换脸”。
                人物始终是图1那张脸；{stageMode === 'prompt'
                  ? <>场地由提示词里的<b>场景句</b>现搭（造景，不烧背景图）</>
                  : <>站在<b>合成好并锁进像素</b>的场地上唱（锁景）</>}
                ，身后乐队一直在演奏（乐手只做虚化背景，不抢脸）。
                {shots.length ? ' 勾选变化会立刻重排已排镜头；只想换动作就点「🎲 重排动作」。' : ' 选好勾选再点「拆镜并排动作+道具」。'}
              </>
            ) : (
              <>
                规则：每镜取 <b>一个场景</b> + <b>一个动作</b> 配对；类别只影响「从哪抽」，
                <b>全部</b>＝全池随机，选某一类＝只在这一类里随机。同一轮内场景与动作各只出现一次，
                相邻两镜不撞景也不撞招，同一条组合整片不重复。人物永远是参考图里那张脸，在每个模板场景里演一次模板动作。
                每镜按场景卡景别下限：普通场景不低于半身中景，地标/巨构不低于中全景或全景。
                {sceneMode === 'plate'
                  ? <> 当前＝<b>锁景</b>：每镜先把该场景落成一张空景图再合成人物，同一场景跨镜长得一样。</>
                  : <> 当前＝<b>造景</b>：场景只写进提示词，同一个场景跨镜会略有差异。</>}
                {shots.length ? ' 改完类别点「🎲 重新配对」才生效。' : ' 选好类别再点「拆镜并配对场景×动作」。'}
              </>
            )}
          </div>
          <div className="row gap8 mt8">
            <button className="btn" onClick={() => setShowLib((v) => !v)}
              title="按类别列出全部模板：点任意一条名字，提示条会给出中文描述与写进提示词的英文">
              {showLib ? '▾ 收起模板库' : stage ? `▸ 展开模板库（歌手身段+舞蹈 ${countActions('vocal') + countActions('dance')} / 道具 ${STAGE_PROPS.length}）` : `▸ 展开模板库（${SCENE_TEMPLATES.length} 场景 / ${ACTION_TEMPLATES.length} 动作）`}
            </button>
            {showLib && <span className="muted tiny-text">点名字看中文描述 + 英文提示词</span>}
          </div>
          {showLib && (
            <>
              {sceneAct && (
                <>
                  <div className="lib-head mt8">🏞 场景 {SCENE_TEMPLATES.length} 个 · 按类别</div>
                  {SCENE_CATEGORIES.map((c) => (
                    <div key={c.id}>
                      <div className="muted tiny-text mt4">{c.emoji} <b>{c.name}</b>（{countScenes(c.id)}）· {c.tip}</div>
                      <div className="lib-list">
                        {scenesOf(c.id).map((s, i) => (
                          <button key={s.id} className="bot-chip" title={s.text}
                            onClick={() => setNotice(`场景「${c.name}」${i + 1}. ${s.name}：${s.text}｜${s.en}`)}>
                            {i + 1}. {s.name}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </>
              )}
              <div className="lib-head mt8">🎙 动作 {stage ? countActions('vocal') + countActions('dance') + countActions('face') : ACTION_TEMPLATES.length} 个（每个都带脸）· {stage ? '歌手身段 + 表情控制 + 舞蹈律动' : '按类别'}</div>
              {(stage ? ACTION_CATEGORIES.filter((c) => c.id === 'vocal' || c.id === 'dance' || c.id === 'face') : ACTION_CATEGORIES).map((c) => (
                <div key={c.id}>
                  <div className="muted tiny-text mt4">{c.emoji} <b>{c.name}</b>（{countActions(c.id)}）· {c.tip}</div>
                  <div className="lib-list">
                    {actionsOf(c.id).map((a, i) => (
                      <button key={a.id} className="bot-chip" title={a.text}
                        onClick={() => setNotice(`动作「${c.name}」${i + 1}. ${a.name}：${a.text}｜${a.en}`)}>
                        {i + 1}. {a.name}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
              {stage && (
                <>
                  <div className="lib-head mt8">🎪 现场道具 {STAGE_PROPS.length} 件 · 勾上即每镜一件</div>
                  <div className="lib-list">
                    {STAGE_PROPS.map((p, i) => (
                      <button key={p.id} className="bot-chip" title={p.en}
                        onClick={() => setNotice(`道具 ${i + 1}. ${p.name}｜${p.en}`)}>
                        {i + 1}. {p.name}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </>
          )}
        </>
      )}

      {!storyLike && <div className="scene-presets mt8" style={pika && bgLock ? { opacity: 0.45 } : undefined}>
        <span className="muted tiny-text">
          场景预设{pika && bgLock ? '（背景已锁定，这里不生效）' : ''}
        </span>
        <button className="bot-chip" title="每次随机抽一个场景" disabled={pika && bgLock}
          onClick={() => { const v = pickRandomScene(); setScene(v); persist({ scene: v }); }}>🎲 随机</button>
        {SCENE_PRESETS.map((p) => (
          <button key={p.id} className={`bot-chip${matchScenePreset(scene)?.id === p.id ? ' on' : ''}`}
            disabled={pika && bgLock}
            title={p.en ? `${p.desc}\n\n${p.en}` : p.desc}
            onClick={() => { setScene(p.desc); persist({ scene: p.desc }); }}>{p.name}</button>
        ))}
      </div>}
      <label className="bot-line" title={stage
        ? '舞台画布占位符：{story} 本镜「动作 + 现场道具」整段（英文）/ {motion} 整套运镜（英文）/ {size} 景别 / {angle} 机位 / {move} 镜头运动。全套提示词必须是英文（中文会被 H3 当台词念出来）'
        : sceneAct
        ? '场景×动作占位符：{story} 本镜的「场景 + 动作」整段（英文）/ {motion} 整套运镜（英文）/ {size} 景别 / {angle} 机位 / {move} 镜头运动。这套提示词按规范必须全英文（中文会被 H3 当台词念出来）'
        : story
          ? '故事版占位符：{story} 本镜扩写后的故事段落 / {motion} 整套运镜 / {size} 景别 / {angle} 机位 / {move} 镜头运动'
          : '可用占位符：{motion} 整套运镜 / {scene} 当前场景 / {size} 景别 / {angle} 机位 / {move} 镜头运动。想完全自己写机位就只留 {size} 和 {angle}'}>
        {stage ? (
          <>提示词模板（<code>{'{story}'}</code> 本镜动作与道具、<code>{'{motion}'}</code> 整套运镜，也可拆用 <code>{'{size}'}</code> <code>{'{angle}'}</code> <code>{'{move}'}</code>）</>
        ) : sceneAct ? (
          <>提示词模板（<code>{'{story}'}</code> 本镜场景与动作、<code>{'{motion}'}</code> 整套运镜，也可拆用 <code>{'{size}'}</code> <code>{'{angle}'}</code> <code>{'{move}'}</code>）</>
        ) : story ? (
          <>提示词模板（<code>{'{story}'}</code> 本镜故事、<code>{'{motion}'}</code> 整套运镜，也可拆用 <code>{'{size}'}</code> <code>{'{angle}'}</code> <code>{'{move}'}</code>）</>
        ) : (
          <>提示词模板（<code>{'{scene}'}</code> 场景、<code>{'{motion}'}</code> 整套运镜，也可拆用 <code>{'{size}'}</code> <code>{'{angle}'}</code> <code>{'{move}'}</code>）</>
        )}
        <textarea rows={3} value={tpl} onChange={(e) => setTpl(e.target.value)} />
      </label>

      <div className="row gap8 mt8" style={{ flexWrap: 'wrap' }}>
        <button className="btn" onClick={() => split()} disabled={!audioDur || busy}>
          {stage ? '🧩 拆镜并排动作+道具' : sceneAct ? '🧩 拆镜并配对场景×动作' : story ? '🧩 拆镜并改写故事' : '🧩 按 MP3 拆分镜'}</button>
        {shots.length > 0 && (
          <button className="btn" onClick={rerollMotions} disabled={busy}
            title="保留每镜的区间与种子，只重新分配景别/机位/运动；已生成的片段不会失效，可只重跑不喜欢的镜">🎲 重排运镜</button>
        )}
        {stage && stageActsOn && shots.length > 0 && (
          <button className="btn" onClick={rerollStageActs} disabled={busy}
            title="保留每镜的区间、种子、运镜与道具，只重新分配舞蹈动作；相邻两镜不撞招">🎲 重排动作</button>
        )}
        {sceneAct && shots.length > 0 && (
          <button className="btn" onClick={rerollPairs} disabled={busy}
            title="保留每镜的区间、种子与运镜，只把这一批「场景 × 动作」重新配对（整批不撞已用过的组合）">🎲 重新配对</button>
        )}
        {shots.length > 0 && (
          <button className="btn" onClick={resetSongLink} disabled={busy || !assets.audio?.path}
            title="断开本曲指纹与已生成分镜的关联：清掉这首歌的出片记录，标绿的分镜回到未生成状态（不删 outputs 里的视频文件）">🔗 重置关联</button>
        )}
        {shots.length > 0
          ? <span className="muted tiny-text">
              基准种子 {seed0} · {steps} 步/{mp}MP · 共 ≈ {estLabel}
            </span>
          : total > 0 && <span className="muted tiny-text">≈ {Math.max(1, Math.floor(total / Math.max(2, per)))} 镜 × {Math.max(2, per)}s</span>}
        {!!songKey && (
          <span className="muted tiny-text"
            title="按音频内容算的指纹：同一首歌重新导入 / 换文件名，指纹不变，已出片的分镜会自动标绿接回来">
            ♪ 本曲 {songKey} · 已记录 {Object.keys(songIdx).length} 镜
          </span>
        )}
      </div>

      {shots.length > 0 && (
        <div className="bot-list">
          {shots.map((s, i) => (
            <div className={`bot-shot ${s.status}${s.reused ? ' reused' : ''}`} key={`${s.n}-${s.start}`}>
              <div className="bot-shot-head">
                <span className={`bot-dot ${s.status}`} />
                <b className="bot-shot-title">{s.label}</b>
                <span className="bot-shot-time">{s.start}–{s.end} · {s.seconds}s</span>
                <button className="bot-mini" title="展开/收起提示词"
                  onClick={() => setOpen(open === i ? null : i)}>✎</button>
                <button className="bot-mini" title="只重跑这一镜（用当前参数重新提交，不接续上次的任务）"
                  disabled={busy} onClick={() => runShots([i], true)}>▶</button>
                <button className="bot-mini" title="从这一镜开始，依次生成后面所有还没生成的镜（已完成的跳过；按住 Shift 点击＝连已完成的也整段重跑）"
                  disabled={busy} onClick={(e) => runFrom(i, e.shiftKey)}>⏭</button>
              </div>
              {duo && (
                <div className="bot-shot-meta">
                  <span className="muted tiny-text">本镜人物</span>
                  <button className={`bot-chip${(s.person || 1) === 1 ? ' on' : ''}`}
                    disabled={busy} title="本镜用人物图 1 出镜"
                    onClick={() => updateAt(i, { person: 1 })}>👤 图1</button>
                  <button className={`bot-chip${s.person === 2 ? ' on' : ''}`}
                    disabled={busy} title="本镜用人物图 2 出镜"
                    onClick={() => updateAt(i, { person: 2 })}>👤 图2</button>
                  <span className="muted tiny-text">切换后点该镜 ▶ 重跑生效</span>
                </div>
              )}
              {s.status === 'running' && (
                <>
                  <div className="bot-bar"><i style={{ width: `${Math.round((s.progress || 0) * 100)}%` }} /></div>
                  <div className="bot-shot-meta">
                    <span title={s.startedAt ? `提交于 ${new Date(s.startedAt).toLocaleTimeString('zh-CN')}` : ''}>
                      ⏱ 已跑 {s.startedAt ? fmtDur((Date.now() - s.startedAt) / 1000) : fmtDur((elapsedAvg || 0) * (s.progress || 0))}
                      {elapsedAvg > 0 && ` · 均 ${fmtDur(elapsedAvg)}/镜`}
                    </span>
                  </div>
                  {!!s.tries && (
                    <div className="bot-shot-meta warn">
                      ↻ 已尝试 {s.tries} 次 · 自动重试中（最多 {retry} 次，超了就跳过这一镜）
                      {s.error ? ` · 上次：${s.error}` : ''}
                    </div>
                  )}
                </>
              )}
              {s.status === 'paused' && (
                <div className="bot-shot-meta">
                  ⏸ 上次中断{(s.progress || 0) > 0 ? `（约 ${Math.round((s.progress || 0) * 100)}%）` : ''} · 点「继续生成」接着跑
                </div>
              )}
              {s.status === 'done' && (
                <div className="bot-shot-meta">
                  {s.reused ? '♻ 本曲已出片' : '✅'} {s.elapsed ? `⏱ ${fmtDur(s.elapsed)} · ` : ''}{s.name || '已完成'}
                  {s.url && <a href={mediaUrl(s.url)} target="_blank" rel="noreferrer">预览</a>}
                  {s.reused && <span className="muted tiny-text" title="来自同曲指纹索引：这首歌之前跑过这一镜，直接接回来了；点该镜 ▶ 会用当前参数重新生成">同指纹复用</span>}
                </div>
              )}
              {s.status === 'error' && <div className="bot-shot-meta err">{s.error}</div>}
              {s.status === 'skipped' && (
                <div className="bot-shot-meta err">
                  ⏭ {s.error} · 点这一镜的 ▶ 单独重跑，或点「继续生成」只补这几镜
                </div>
              )}
              {open === i && (
                <>
                  <div className="bot-shot-assets" title="拆镜时自动把画布上的素材快照进每一镜；这里换图/换音频只影响本镜，点该镜 ▶ 即用新素材重跑">
                    <div className="muted tiny-text">本镜素材（自动绑定，可单独改）</div>
                    <div className="bot-shot-meta">
                      <span title={s.refImage || ''}>👤 {s.refImageName || (s.refImage ? '已绑定人物图' : '跟随画布')}</span>
                      <button className="bot-mini" disabled={busy} title="只给本镜换人物图"
                        onClick={() => openAssetPick(i, 'image')}>换图</button>
                      {!!s.refImage && <button className="bot-mini" disabled={busy} title="清除本镜绑定，回退到画布当前人物图"
                        onClick={() => clearShotAsset(i, 'image')}>跟随画布</button>}
                    </div>
                    <div className="bot-shot-meta">
                      <span title={s.audio || ''}>♪ {s.audioName || (s.audio ? '已绑定音频' : '跟随画布 MP3')}</span>
                      <button className="bot-mini" disabled={busy} title="只给本镜换音频（截取区间仍是本镜的时间段）"
                        onClick={() => openAssetPick(i, 'audio')}>换音频</button>
                      {!!s.audio && <button className="bot-mini" disabled={busy} title="清除本镜绑定，回退到画布当前 MP3"
                        onClick={() => clearShotAsset(i, 'audio')}>跟随画布</button>}
                    </div>
                  </div>
                  {sceneAct && (
                    <div className="bot-shot-motion" style={{ flexWrap: 'wrap' }}>
                      <span className="muted tiny-text">场景</span>
                      <button className="bot-chip on" title={s.story || ''} style={{ cursor: 'default' }}>{s.sceneName || '—'}</button>
                      <span className="muted tiny-text">动作</span>
                      <button className="bot-chip on" title={s.story || ''} style={{ cursor: 'default' }}>{s.actionName || '—'}</button>
                      <button className="bot-mini" title="只重抽这一镜的场景与动作（区间、种子、运镜不变）"
                        disabled={busy} onClick={() => rerollPairAt(i)}>🎲</button>
                    </div>
                  )}
                  {stage && (
                    <div className="bot-shot-motion" style={{ flexWrap: 'wrap' }}>
                      <span className="muted tiny-text">动作</span>
                      {s.actionName
                        ? <button className="bot-chip on" title={s.story || ''} style={{ cursor: 'default' }}>{s.actionName}</button>
                        : <span className="bot-chip" title="这一镜没有排动作（动作没勾，或表情控制单独开着）" style={{ cursor: 'default', opacity: 0.65 }}>无（演唱 hold）</span>}
                      {!!s.propName && (
                        <>
                          <span className="muted tiny-text">道具</span>
                          <button className="bot-chip on" title="现场道具：勾上即每镜一件，相邻不重复" style={{ cursor: 'default' }}>{s.propName}</button>
                        </>
                      )}
                      {!!s.actionName && (
                        <button className="bot-mini" title="只重抽这一镜的舞蹈动作（表情、道具、区间、种子、运镜都不变）"
                          disabled={busy} onClick={() => rerollStageAt(i)}>🎲</button>
                      )}
                      {!!s.faceName && (
                        <>
                          <span className="muted tiny-text">表情</span>
                          <button className="bot-chip on" title="表情控制：与身段同镜叠用，两个池各自随机" style={{ cursor: 'default' }}>{s.faceName}</button>
                          <button className="bot-mini" title="只重抽这一镜的表情（动作、道具、运镜都不变）"
                            disabled={busy} onClick={() => rerollStageFaceAt(i)}>🎲</button>
                        </>
                      )}
                    </div>
                  )}
                  {stage && !!s.refImage2 && (
                    <div className="bot-shot-meta">
                      <span title={s.refImage2}>🎨 {s.refImage2Name || '已绑定背景舞台图'}</span>
                    </div>
                  )}
                  {stage && !!s.stageBase && (
                    <div className="bot-shot-meta">
                      <span title={s.stageBase}>🖼 已合成进背景（这一镜用的是合成图）</span>
                    </div>
                  )}
                  {stage && !!s.wkSceneName && (
                    <div className="bot-shot-meta">
                      <span title={s.wkSceneText}>🌙 望月仙境 · {s.wkSceneName}</span>
                      {s.wyBg ? (
                        <>
                          {' '}<a href={`/media/outputs/${encodeURIComponent(s.wyBg.split(/[\\/]/).pop() || '')}`}
                            target="_blank" rel="noreferrer" title="这一镜生成的那张空景图（人物是后面合成进去的）">看背景图</a>
                        </>
                      ) : null}
                    </div>
                  )}
                  {stage && !!s.fuMixName && (
                    <div className="bot-shot-meta">
                      <span title={s.fuSceneText}>🧬 融合仙境 · {s.fuMixName}</span>
                      {s.fuBg ? (
                        <>
                          {' '}<a href={`/media/outputs/${encodeURIComponent(s.fuBg.split(/[\\/]/).pop() || '')}`}
                            target="_blank" rel="noreferrer" title="这一镜生成的那张空景图（人物是后面合成进去的）">看背景图</a>
                        </>
                      ) : null}
                    </div>
                  )}
                  {stage && !!s.jwSceneName && (
                    <div className="bot-shot-meta">
                      <span title={s.jwSceneText}>🏔 巨物仙境 · {s.jwSceneName}</span>
                      {s.jwuBg ? (
                        <>
                          {' '}<a href={`/media/outputs/${encodeURIComponent(s.jwuBg.split(/[\\/]/).pop() || '')}`}
                            target="_blank" rel="noreferrer" title="这一镜生成的那张空背景图（人物是后面合成进去的）">看背景图</a>
                        </>
                      ) : null}
                    </div>
                  )}
                  {(sceneAct || stage) && !!s.videoStyleName && (
                    <div className="bot-shot-meta">
                      <span title={s.videoStyleId}>🎞 {s.videoStyleName}</span>
                    </div>
                  )}
                  {!!s.ffAct && (
                    <div className="bot-shot-meta" title="来自分镜表「动作描述」列：✍ 已落成英文写进提示词的 Movement 段；🎥 只是运镜词，进了 Camera 段；✍? 词表没认出这个动作，原文保留但没进提示词">
                      <span className="muted tiny-text">表动作</span>
                      <span>{s.ffActKind === 'cam' ? '🎥' : s.ffActKind === 'none' ? '✍?' : '✍'} {s.ffAct}</span>
                      {s.ffActKind === 'cam' && <span className="muted tiny-text">（运镜，写进 Camera）</span>}
                      {s.ffActKind === 'none' && <span className="tiny-text" style={{ color: '#ff9a9a' }}>未识别 · 没进提示词</span>}
                    </div>
                  )}
                  {storyLike && (
                    <label className="bot-line" title={stage
                      ? '这一镜的「舞台动作 + 现场道具」整段（英文，按 02 §0 提示词必须全英文）；改这里只影响本镜，重排运镜/动作都不会覆盖'
                      : sceneAct
                      ? '这一镜的「场景 + 动作」整段（英文，按 02 §0 提示词必须全英文）；改这里只影响本镜，重排运镜也不会覆盖'
                      : '这一镜由故事概要润色扩写而来；改这里只影响本镜，重排运镜也不会覆盖'}>
                      <span className="muted tiny-text">{stage ? '本镜动作与道具（英文，可单独改写）' : sceneAct ? '本镜场景×动作（英文，可单独改写）' : '本镜故事（可单独改写）'}</span>
                      <textarea className="bot-shot-prompt" rows={3} value={s.story || ''}
                        onChange={(e) => {
                          const v = e.target.value;
                          // 提示词里能定位到旧故事就原地替换，定位不到就只存故事（生成时用 prompt）
                          const oldStory = s.story || '';
                          const prompt = oldStory && s.prompt.includes(oldStory)
                            ? s.prompt.replace(oldStory, v) : s.prompt;
                          updateAt(i, { story: v, prompt });
                        }} />
                    </label>
                  )}
                  <div className="bot-shot-motion">
                    <span className="muted tiny-text">运镜</span>
                    <span className="bot-motion-name">{s.motionLabel || s.motion || '—'}</span>
                    {stage && !!s.camName && (
                      <span className="muted tiny-text" title="本镜机位（切镜时在「机位池」里随机，最近三镜不撞）">📷 {s.camName}</span>
                    )}
                    {s.degraded === 'bg-fail' && (
                      <span className="tiny-text" style={{ color: '#e5484d' }}
                        title="背景合成失败：这一镜用的是「原人物图 + 文字场景」，不是你的背景图。修好后重跑这一镜即可">
                        ⚠ 背景未合成
                      </span>
                    )}
                    {s.degraded === 'ff-fail' && (
                      <span className="tiny-text" style={{ color: '#e5484d' }}
                        title="首尾帧没合成出来：这一镜实际提交的是单帧参考图，不是首尾帧。重跑这一镜或换场景句再试">
                        ⚠ 首尾帧未合成
                      </span>
                    )}
                    <button className="bot-mini" title="换这一镜的景别与机位（区间和种子不变）"
                      disabled={busy} onClick={() => rerollShot(i)}>🎲</button>
                  </div>
                  <textarea className="bot-shot-prompt" rows={4} value={s.prompt}
                    onChange={(e) => updateAt(i, { prompt: e.target.value })} />
                </>
              )}
            </div>
          ))}
          <input ref={assetRef} type="file" hidden
            accept={assetPick?.kind === 'audio' ? 'audio/mpeg,audio/mp4,audio/wav,.mp3,.m4a,.wav' : 'image/*'}
            onChange={(e) => { onSwapAsset(e.target.files?.[0]); e.currentTarget.value = ''; }} />
        </div>
      )}

      <div className="row gap8 mt8" style={{ flexWrap: 'wrap' }}>
        <button className="btn primary" style={{ flex: 1 }}
          onClick={() => runShots(pendingIdx)}
          disabled={busy || !shots.length || readyToStitch}>
          {busy
            ? (attaching ? '↻ 接续上次的镜头…' : `生成中 ${doneCount}/${shots.length}…${skippedCount ? ` · 已跳过 ${skippedCount}` : ''}`)
            : !shots.length ? '先拆分镜'
              : readyToStitch ? '全部镜头已生成'
                : doneCount > 0
                  ? `⏵ 继续生成（剩 ${pendingIdx.length} 镜${skippedCount ? ` · 含跳过 ${skippedCount}` : ''}${nextPending ? ` · 从镜${nextPending.n}` : ''}）`
                  : `▶ 逐镜生成 ${shots.length} 镜`}
        </button>
        {busy && <button className="btn" onClick={stop}>⏹ 停止</button>}
      </div>

      {shots.length > 0 && (timedShots.length > 0 || busy) && (
        <div className="bot-stat mt8" title="单镜耗时取服务端回填的实际生成时间（含排队与音频切段）；预计剩余＝已完成镜的平均耗时 × 剩余镜数">
          ⏱ 耗时
          {timedShots.length > 0 && <span className="bot-stat-hi">已出片 {timedShots.length} 镜 · 累计 {fmtDur(elapsedSum)} · 平均 {fmtDur(elapsedAvg)}/镜</span>}
          {runningShot && runningShot.startedAt && <span>当前镜 已跑 {fmtDur((Date.now() - runningShot.startedAt) / 1000)}</span>}
          {leftCount > 0 && etaSec > 0 && <span>剩余 {leftCount} 镜 ≈ 还需 {fmtDur(etaSec)}</span>}
          {busy && !etaSec && runningShot && <span className="muted tiny-text">跑完第一镜后就能给出剩余预计</span>}
        </div>
      )}

      {shots.length > 0 && !readyToStitch && doneCount > 0 && (
        <div className="muted tiny-text mt8">
          断点续跑：已完成的 {doneCount} 镜不会重跑；中断/失败的镜先尝试接回原任务，接不回来才重新生成。
        </div>
      )}
      {shots.length > 0 && (
        <div className="muted tiny-text mt4">
          健壮性：单镜失败会退避 {retry ? `自动重试 ${retry} 次` : '不重试'}（换种子重提），仍失败就跳过这一镜继续下一镜；
          跳过的镜补齐后再合成，避免成片音画错位。
        </div>
      )}
      {notice && <div className="bot-notice">{notice}</div>}

      <label className="bot-check">
        <input type="checkbox" checked={autoStitch} onChange={(e) => setAutoStitch(e.target.checked)} />
        全部镜头完成后自动合成一条长视频
      </label>

      <div className="param-grid mt8">
        <label>片名（可空）<input value={title} placeholder="留空自动取 MP3 文件名" onChange={(e) => setTitle(e.target.value)} /></label>
        <label>淡入淡出<input type="number" min={0} max={2} step={0.1} value={fade}
          onChange={(e) => setFade(Number(e.target.value))} /></label>
        <label style={{ gridColumn: '1 / -1' }}>输出名<input value={outputName} onChange={(e) => setOutputName(e.target.value)} /></label>
      </div>

      <button className="btn wide mt8" disabled={stitching || busy || !shots.some((s) => s.status === 'done')}
        onClick={() => doStitch(shots)}>
        {stitching ? '合成中…' : `🎞 合成 ${shots.filter((s) => s.status === 'done').length} 段长视频`}
      </button>

      {error && <div className="err">{error}</div>}

      {result && (
        <div className="output-box">
          <video key={outputUrl} src={outputUrl} controls playsInline />
          <div className="muted tiny-text">
            {result.width}×{result.height} · {result.duration.toFixed(2)}s · {result.clips.length} 段 · {result.elapsed}s
          </div>
          <a className="btn wide" href={outputUrl} download>下载长视频</a>
        </div>
      )}
    </NodeShell>
  );
}

/** 单人版（原 bot 导演台）*/
export const BotStageNode = () => <BotStageNodeInner duo={false} />;
/** 双人版：两张人物图交替出镜，逐镜可切换人物 */
export const DuoStageNode = () => <BotStageNodeInner duo />;
/** Pika6 版：Pika H3 Flex fl2va + lcm + 6 步 ManualSigmas（步数固定，只调分辨率） */
export const PikaStageNode = () => <BotStageNodeInner pika />;
/** 旧故事版节点：保留已保存画布的兼容性，模型链由节点数据决定 */
export const StoryStageNode = () => <BotStageNodeInner story />;
/** 故事 Pika 画布：Pika6 6 步，产物前缀 storypika */
export const StoryPikaStageNode = () => <BotStageNodeInner story storyChain="pika" />;
/** 故事 pi 画布：pi-H3 2 步 DWD + Sage，产物前缀 storypi */
export const StoryPiStageNode = () => <BotStageNodeInner story storyChain="pi" />;
/** 舞台画布：人物图 + 背景舞台图，演唱会运镜 + 舞台动作 + 偶发现场道具（原故事 pi 画布改造） */
export const StageCanvasStageNode = () => <BotStageNodeInner stage />;
/** 场景×动作画布：克隆故事 Pika 画布（Pika6 6 步），把故事扩写换成「6 类 × 30 景 / 6 类 × 30 动作」随机配对 */
export const SceneActStageNode = () => <BotStageNodeInner sceneAct />;
/** 口播画布：人物对着镜头说话，镜头只在 中景半身 / 全景全身 / 产品特写 三档间切换（Pika6 6 步音频驱动口型） */
export const VoiceStageNode = () => <BotStageNodeInner voice />;

export function StitchNode() {
  const nodeId = useNodeId();
  const nodeData = useCanvas((s) => (nodeId ? s.nodes.find((n: any) => n.id === nodeId)?.data : undefined));
  const nodes = useCanvas((s) => s.nodes);
  const edges = useCanvas((s) => s.edges);
  const wfResults = useCanvas((s) => s.wfResults);
  const assets = useCanvas((s) => s.assets);
  const setNodeData = useCanvas((s) => s.setNodeData);

  const [manual, setManual] = useState<string[]>([]);
  const [outputs, setOutputs] = useState<{ name: string; url: string }[]>([]);
  const [pick, setPick] = useState('');
  const [start, setStart] = useState(String(nodeData?.start ?? '0:00'));
  const { title, onChange: setTitle } = useAutoTitle(nodeId, nodeData?.title, nodeData?.titleEdited);
  const [fade, setFade] = useState(Number(nodeData?.fade ?? 0.6));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<StitchResult | null>(null);

  useEffect(() => { api.outputs().then((d) => setOutputs(d.files)).catch(() => {}); }, []);

  // 连线顺序即拼接顺序；只收「已经有成功输出」的镜头节点。
  // 若上游是 bot 导演台，则按分镜顺序展开它已经跑完的多段，而不是只取一段。
  const auto = edges
    .filter((e: any) => e.target === nodeId)
    .flatMap((e: any) => {
      const src = nodes.find((n: any) => n.id === e.source);
      const staged = Array.isArray(src?.data?.shots) ? src.data.shots : [];
      const expanded = staged
        .filter((s: any) => s?.url && s.status === 'done')
        .map((s: any) => ({
          url: s.url as string, name: s.name || `镜${s.n}`, from: `${src?.data?.label || e.source} · 镜${s.n}`,
          // 带上本镜的原曲区间：拼接端按区间切音轨，才不会因为 H3 帧数网格（5s→124帧）越拼越偏
          start: s.start as string | undefined, seconds: s.seconds as number | undefined,
        }));
      if (expanded.length) return expanded;
      const r = wfResults[e.source];
      return r ? [{
        url: r.url as string, name: r.name as string,
        from: (src?.data?.label || e.source) as string,
      }] : [];
    });
  const clips = auto.length
    ? auto
    : manual.map((u) => ({ url: u, name: u.split('/').pop() || u, from: '手动挑选' }));

  const addManual = () => {
    if (!pick) return;
    const f = outputs.find((o) => o.url === pick);
    setManual((m) => (m.includes(pick) ? m : [...m, pick]));
    setPick('');
    if (f) setError('');
  };

  const run = async () => {
    if (!clips.length) { setError('没有可拼的片段：先跑镜头节点，或在下方挑选已有 MP4'); return; }
    if (!assets.audio) { setError('缺少歌曲 MP3（素材节点）'); return; }
    setBusy(true); setError(''); setResult(null);
    try {
      const r = await api.stitch({
        clips: clips.map((c) => ({ url: c.url, start: (c as any).start, seconds: (c as any).seconds })),
        audio: assets.audio.path, start, title, fade,
        outputName: String(nodeData?.outputName || '拼接成片'),
      });
      setResult(r);
      if (nodeId) setNodeData(nodeId, { start, title, fade });
    } catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  };

  const outputUrl = result?.url ? mediaUrl(result.url) : '';

  return (
    <NodeShell label={String(nodeData?.label || '拼接成片')} icon="🎞" accent="#34d399" width={348}>
      <Handle type="target" position={Position.Left} id="in" />
      <div className="muted tiny-text" style={{ marginBottom: 6 }}>
        把连进来的镜头按顺序拼成一条，铺原曲、可选片名与淡入淡出
      </div>

      <div className="stitch-list">
        {clips.map((c, i) => (
          <div className="stitch-item" key={`${c.url}-${i}`}>
            <span className="stitch-idx">{i + 1}</span>
            <span className="stitch-name" title={`${c.from} · ${c.name}`}>{c.name}</span>
            {!auto.length && (
              <button className="stitch-del" title="从列表移除"
                onClick={() => setManual((m) => m.filter((_, k) => k !== i))}>✕</button>
            )}
          </div>
        ))}
        {!clips.length && <div className="muted tiny-text">暂无片段：运行左侧镜头节点后会自动出现在这里</div>}
      </div>

      {!auto.length && (
        <>
          <div className="row gap8 mt8">
            <select value={pick} onChange={(e) => setPick(e.target.value)} style={{ flex: 1, minWidth: 0 }}>
              <option value="">挑选已有 MP4…</option>
              {outputs.map((o) => <option key={o.url} value={o.url}>{o.name}</option>)}
            </select>
            <button className="btn" onClick={addManual} disabled={!pick}>加入</button>
            {manual.length > 0 && <button className="btn" title="清空手动片段" onClick={() => setManual([])}>清空</button>}
          </div>
        </>
      )}
      {auto.length > 0 && (
        <div className="muted tiny-text">{auto.length} 段来自连线（按连线顺序），想换片段请断开对应连线；从导演台连过来的镜头会带上每镜原曲区间，音轨按区间切，不会越拼越偏</div>
      )}
      {!auto.length && manual.length > 0 && (
        <div className="muted tiny-text">手动挑选的片段没有原曲区间，只能按片段时长顺序铺整曲：每镜比原曲多出约 0.17 秒时会累计错位</div>
      )}

      <div className="param-grid mt8">
        <label>原曲起点<input value={start} placeholder="1:28" onChange={(e) => setStart(e.target.value)} /></label>
        <label>淡入淡出<input type="number" min={0} max={2} step={0.1} value={fade}
          onChange={(e) => setFade(Number(e.target.value))} /></label>
        <label style={{ gridColumn: '1 / -1' }}>片名（可空）<input value={title} placeholder="留空自动取 MP3 文件名" onChange={(e) => setTitle(e.target.value)} /></label>
      </div>

      <button className="btn primary wide mt8" onClick={run} disabled={busy || !clips.length}>
        {busy ? '拼接中…' : clips.length ? `拼接 ${clips.length} 段成片` : '等待镜头输出'}
      </button>

      {error && <div className="err">{error}</div>}
      {result && (
        <div className="output-box">
          <video key={outputUrl} src={outputUrl} controls playsInline />
          <div className="muted tiny-text">
            {result.width}×{result.height} · {result.duration.toFixed(2)}s · {result.clips.length} 段 · {result.elapsed}s
          </div>
          <a className="btn wide" href={outputUrl} download>下载成片</a>
        </div>
      )}
    </NodeShell>
  );
}

export const nodeTypes = {
  image: ImageNode,
  refimage: RefImageNode,
  videoref: VideoRefNode,
  audio: AudioNode,
  voiceover: VoiceoverNode,
  lyrics: LyricsNode,
  analyze: AnalyzeNode,
  storyboard: StoryboardNode,
  keyframe: KeyframeNode,
  generate: GenerateNode,
  export: ExportNode,
  workflow: WorkflowNode,
  stitch: StitchNode,
  botstage: BotStageNode,
  duostage: DuoStageNode,
  pikastage: PikaStageNode,
  storystage: StoryStageNode,
  storypikastage: StoryPikaStageNode,
  storypistage: StoryPiStageNode,
  stagecanvasstage: StageCanvasStageNode,
  sceneactstage: SceneActStageNode,
  voicestage: VoiceStageNode,
};

// Keep a tiny helper used by the App for the timeline strip.
export function sectionColor(section: string) {
  return SECTION_COLOR[section] || '#94a3b8';
}

