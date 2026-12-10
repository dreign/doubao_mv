import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ReactFlow, ReactFlowProvider, Background, Controls, MiniMap, MarkerType,
  useReactFlow, type Connection, type IsValidConnection,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { nodeTypes, sectionColor } from './nodes';
import { useCanvas, missingAssets, type NodeKind } from './store';
import { api, pollJob } from './api';
import type { JobState } from './types';
import './styles.css';

const ALLOWED: Record<NodeKind, NodeKind[]> = {
  image: ['analyze', 'botstage'], refimage: ['duostage', 'pikastage', 'storystage', 'storypikastage', 'storypistage', 'sceneactstage', 'stagecanvasstage', 'voicestage', 'workflow'],
  videoref: ['workflow'],
  audio: ['analyze', 'botstage', 'duostage', 'pikastage', 'storystage', 'storypikastage', 'storypistage', 'sceneactstage', 'stagecanvasstage', 'voicestage'],
  voiceover: ['voicestage', 'sceneactstage', 'stagecanvasstage', 'pikastage', 'botstage', 'duostage', 'analyze', 'stitch'],
  lyrics: ['analyze'],
  analyze: ['storyboard'], storyboard: ['keyframe'], keyframe: ['generate'],
  generate: ['export'], export: [], workflow: ['stitch'], stitch: [],
  botstage: ['stitch'], duostage: ['stitch'], pikastage: ['stitch'], storystage: ['stitch'],
  storypikastage: ['stitch'], storypistage: ['stitch'], sceneactstage: ['stitch'], stagecanvasstage: ['stitch'], voicestage: ['stitch'],
};

/** 时间轴缩略视频：默认展示首帧，悬停播放、移出暂停，避免所有镜头同时解码 */
function TimelineVideo({ src }: { src: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  return (
    <video ref={ref} src={src} muted playsInline preload="metadata"
      onMouseEnter={() => { const v = ref.current; if (v) { v.currentTime = 0; v.play().catch(() => {}); } }}
      onMouseLeave={() => { const v = ref.current; if (v) { v.pause(); v.currentTime = 0; } }} />
  );
}

function Canvas() {
  const nodes = useCanvas((s) => s.nodes);
  const edges = useCanvas((s) => s.edges);
  const onNodesChange = useCanvas((s) => s.onNodesChange);
  const onEdgesChange = useCanvas((s) => s.onEdgesChange);
  const addNode = useCanvas((s) => s.addNode);
  const shots = useCanvas((s) => s.shots);
  const selectedShot = useCanvas((s) => s.selectedShot);
  const setSelectedShot = useCanvas((s) => s.setSelectedShot);
  const jobs = useCanvas((s) => s.jobs);
  const activeJobId = useCanvas((s) => s.activeJobId);
  const setJob = useCanvas((s) => s.setJob);
  const keyframes = useCanvas((s) => s.keyframes);
  const shotVideos = useCanvas((s) => s.shotVideos);
  const timelineView = useCanvas((s) => s.timelineView);
  const setTimelineView = useCanvas((s) => s.setTimelineView);
  /** 导演台镜像的镜头：分镜台没拆分镜时，底部时间轴改显示它 */
  const stageNodeId = useCanvas((s) => s.stageNodeId);
  const stageShots = useCanvas((s) => s.stageShots);
  /** 右侧任务信息：每镜提交给 ComfyUI / tela 的记录（参数、任务号、进度、报错） */
  const taskLog = useCanvas((s) => s.taskLog);
  const clearTasks = useCanvas((s) => s.clearTasks);
  const { fitView } = useReactFlow();

  const [health, setHealth] = useState<any>(null);
  const [toast, setToast] = useState<{ msg: string; action?: { label: string; run: () => void } } | null>(null);
  const [busy, setBusy] = useState(false);
  const [presetBusy, setPresetBusy] = useState(false);
  /** 分镜台与导演台都有镜头时，时间轴默认看分镜台，可手动切成导演台 */
  const [preferStage, setPreferStage] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const toastTimer = useRef<number | undefined>(undefined);

  const notify = (msg: string, action?: { label: string; run: () => void }) => {
    window.clearTimeout(toastTimer.current);
    setToast({ msg, action });
    toastTimer.current = window.setTimeout(() => setToast(null), action ? 6500 : 4200);
  };

  const [tela, setTela] = useState<any>(null);

  useEffect(() => {
    api.health().then(setHealth).catch(() => setHealth({ comfy: false, ffmpeg: false }));
    // tela 是懒启动的：这里只读状态（不触发拉起），让右侧环境区能看出「档位对不对、serve 有没有在跑」
    api.telaStatus().then(setTela).catch(() => setTela(null));
    const tt = window.setInterval(() => {
      api.telaStatus().then(setTela).catch(() => {});
    }, 8000);
    // 刷新后恢复的素材可能文件已被清理，校验并清除失效项
    const assets = useCanvas.getState().assets;
    if (assets.image || assets.audio || assets.lyrics) {
      api.verifyAssets(assets)
        .then((valid) => useCanvas.getState().hydrateAssets(valid))
        .catch(() => {});
    }
    return () => window.clearInterval(tt);
  }, []);

  useEffect(() => {
    if (!activeJobId) return;
    const timer = setInterval(async () => {
      try {
        const j = await api.job(activeJobId);
        setJob(activeJobId, j);
      } catch { /* ignore transient */ }
    }, 1500);
    return () => clearInterval(timer);
  }, [activeJobId, setJob]);

  /** 删除节点/连线：只改 store，撤销提示由 lastDeleted 的 effect 统一给出 */
  const deleteElements = (nodeIds: string[], edgeIds: string[]) => {
    const s = useCanvas.getState();
    const goneNodes = s.nodes.filter((n: any) => nodeIds.includes(n.id));
    const goneEdges = s.edges.filter((e: any) => edgeIds.includes(e.id));
    if (!goneNodes.length && !goneEdges.length) return;
    s.removeNodes(goneNodes.map((n: any) => n.id), goneEdges.map((e: any) => e.id));
  };

  const deleteSelection = () => {
    const s = useCanvas.getState();
    const nodeIds = s.nodes.filter((n: any) => n.selected).map((n: any) => n.id);
    const edgeIds = s.edges.filter((e: any) => e.selected).map((e: any) => e.id);
    if (!nodeIds.length && !edgeIds.length) { notify('先点选要删除的节点（可框选多个）'); return; }
    deleteElements(nodeIds, edgeIds);
  };

  // 任何入口（节点 ✕ / Delete 键 / 工具栏按钮）删除后，都用同一套撤销提示
  const lastDeleted = useCanvas((s) => s.lastDeleted);
  useEffect(() => {
    if (!lastDeleted) return;
    const names = lastDeleted.nodes.map((n: any) => n.data?.label || n.id);
    const text = names.length
      ? `已删除 ${names.length} 个节点${names.length <= 3 ? `：${names.join('、')}` : ''}`
      : `已删除 ${lastDeleted.edges.length} 条连线`;
    notify(text, {
      label: '撤销',
      run: () => { useCanvas.getState().undoDelete(); notify('已撤销删除'); },
    });
  }, [lastDeleted]);

  // Delete / Backspace 删除选中，Ctrl(Cmd)+Z 撤销；在输入框里打字时不拦截
  useEffect(() => {
    const isTyping = (t: EventTarget | null) => {
      const el = t as HTMLElement | null;
      if (!el || !el.tagName) return false;
      return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable;
    };
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target)) return;
      const s = useCanvas.getState();
      if (e.key === 'Delete' || e.key === 'Backspace') {
        const nodeIds = s.nodes.filter((n: any) => n.selected).map((n: any) => n.id);
        const edgeIds = s.edges.filter((edge: any) => edge.selected).map((edge: any) => edge.id);
        if (!nodeIds.length && !edgeIds.length) return;
        e.preventDefault();
        deleteElements(nodeIds, edgeIds);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && s.lastDeleted) {
        e.preventDefault();
        s.undoDelete();
        notify('已撤销删除');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const isValidConnection: IsValidConnection = useCallback((conn: Connection | any) => {    const src = nodes.find((n: any) => n.id === conn.source)?.data?.kind as NodeKind | undefined;
    const tgt = nodes.find((n: any) => n.id === conn.target)?.data?.kind as NodeKind | undefined;
    return !!src && !!tgt && ALLOWED[src]?.includes(tgt);
  }, [nodes]);

  const onConnect = useCallback((conn: Connection) => {
    const src = nodes.find((n: any) => n.id === conn.source)?.data?.kind;
    const color = src === 'analyze' ? '#a78bfa' : src === 'storyboard' ? '#f472b6'
      : src === 'keyframe' ? '#fb923c' : src === 'generate' ? '#34d399' : '#60a5fa';
    useCanvas.setState((s: any) => ({
      edges: [...s.edges, { ...conn, id: `e-${Date.now()}`, animated: true, style: { stroke: color }, markerEnd: { type: MarkerType.ArrowClosed, color } }],
    }));
  }, [nodes]);

  const saveCanvas = () => {
    const s = useCanvas.getState();
    const payload = JSON.stringify({ nodes: s.nodes, edges: s.edges, assets: s.assets, params: s.params, analysis: s.analysis, shots: s.shots }, null, 2);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([payload], { type: 'application/json' }));
    a.download = `mv-canvas-${Date.now()}.json`; a.click();
    URL.revokeObjectURL(a.href);
    notify('画布已导出');
  };

  const loadCanvas = async (file?: File) => {
    if (!file) return;
    try {
      const d = JSON.parse(await file.text());
      useCanvas.setState((s: any) => ({
        nodes: d.nodes || s.nodes, edges: d.edges || s.edges,
      }));
      useCanvas.getState().restoreState({
        assets: d.assets || undefined, params: d.params || undefined,
        analysis: d.analysis || undefined, shots: d.shots || undefined,
      });
      notify('画布已加载');
      setTimeout(() => fitView({ padding: 0.15, duration: 500 }), 100);
    } catch (e: any) { notify(`加载失败：${e.message}`); }
  };

  /** 新建画布：用服务端预设（真实素材路径 + 逐镜参数）替换当前画布 */
  const newCanvas = async (presetId: string) => {
    if (presetBusy) return;
    if (useCanvas.getState().nodes.length
      && !window.confirm('新建画布会替换当前画布（想保留请先「保存画布」导出 JSON）。继续？')) return;
    setPresetBusy(true);
    try {
      const p = await api.preset(presetId);
      useCanvas.getState().applyPreset(p);
      const miss = (p.missing || []).join('、');
      notify(miss ? `画布已载入，但缺少素材：${miss}` : `已生成新画布：${p.name}`);
      // 节点首次渲染后高度才测量出来，稍等再 fit 一次，否则底部镜头会被切在视口外
      setTimeout(() => fitView({ padding: 0.12, duration: 500 }), 500);
      setTimeout(() => fitView({ padding: 0.12, duration: 400 }), 1400);
    } catch (e: any) { notify(`载入画布失败：${e.message}`); }
    finally { setPresetBusy(false); }
  };

  const runAll = async () => {
    const s = useCanvas.getState();
    const missing = missingAssets(s.assets, ['image', 'audio']);
    if (missing) { notify(missing); return; }
    setBusy(true);
    try {
      notify(s.params.useLyrics ? '① 分析节拍与歌词…' : '① 分析节拍（不使用歌词）…');
      const analysis = await api.analyze({
        image: s.assets.image!.path, audio: s.assets.audio!.path,
        lyrics: s.params.useLyrics ? (s.assets.lyrics?.path || null) : null,
        duration: 0, maxShots: s.params.maxShots, shotSeconds: 5,
        scene: s.params.scene, useLyrics: s.params.useLyrics, seed: s.params.seed,
      });
      useCanvas.getState().setAnalysis(analysis);
      useCanvas.getState().setParam('duration', analysis.songDuration || analysis.duration);
      const shots = useCanvas.getState().shots;

      notify(`② 生成 ${shots.length} 张分镜首帧图…`);
      const kfRes = await api.keyframes({
        image: s.assets.image!.path, shots,
        params: { ...useCanvas.getState().params },
      });
      const kfJobId = kfRes.jobId;
      setJob(kfJobId, { id: kfJobId, status: 'pending', stage: '首帧图排队中', progress: 0, logs: [] });
      useCanvas.getState().setKeyframeJob(kfJobId);
      const kfDone = await pollJob(kfJobId, (j) => setJob(kfJobId, j));
      if (!kfDone || kfDone.status !== 'done') throw new Error(kfDone?.error || '首帧图生成失败');
      const kfData = await api.keyframesResult(kfJobId);
      const finalParams = useCanvas.getState().params;
      useCanvas.getState().setKeyframes(kfData.keyframes, {
        width: kfData.width || finalParams.width,
        height: kfData.height || finalParams.height,
      });

      notify(`③ 基于首帧图生成 ${shots.length} 个镜头…`);
      const { jobId } = await api.generate({
        jobId: kfJobId,
        image: s.assets.image!.path, audio: s.assets.audio!.path,
        lyrics: s.params.useLyrics ? (s.assets.lyrics?.path || null) : null,
        shots, params: { ...useCanvas.getState().params },
        lyricsData: s.params.useLyrics ? (analysis.lyrics || []) : [],
        scene: s.params.scene, useLyrics: s.params.useLyrics,
      });
      setJob(jobId, { id: jobId, status: 'pending', stage: '排队中', progress: 0, logs: [] });
      useCanvas.getState().setActiveJob(jobId);
      const gen = await pollJob(jobId, (j) => setJob(jobId, j));
      if (!gen || gen.status !== 'done') throw new Error(gen?.error || '镜头生成失败');
      notify('④ 合成最终 MV…');
      const comp = await api.compose({
        jobId, audio: s.assets.audio!.path,
        lyricsData: s.params.useLyrics ? (analysis.lyrics || []) : [],
        params: { ...useCanvas.getState().params }, useLyrics: s.params.useLyrics,
      });
      const finished = await pollJob(comp.jobId, (j) => setJob(comp.jobId, j));
      if (!finished || finished.status !== 'done') throw new Error(finished?.error || '合成失败');
      notify('完成！右侧可播放/下载 MV');
    } catch (e: any) { notify(`失败：${e.message}`); }
    finally { setBusy(false); }
  };

  const job: JobState | undefined = activeJobId ? jobs[activeJobId] : undefined;
  const logs = job?.logs || [];
  const selectedCount = nodes.filter((n: any) => n.selected).length + edges.filter((e: any) => e.selected).length;
  /** 分镜台没拆分镜、但导演台已经拆过：时间轴改显示导演台的镜头 */
  const bothSources = shots.length > 0 && stageShots.length > 0;
  const useStage = stageShots.length > 0 && (shots.length === 0 || preferStage);
  const stageDone = stageShots.filter((s) => s.status === 'done').length;
  const tlCount = useStage ? stageShots.length : shots.length;
  /** 当前选中的镜头：分镜台按 index、导演台按 n，和底部时间轴正在显示的那份保持一致 */
  const pickedShot = useStage
    ? stageShots.find((s) => s.n === selectedShot)
    : shots.find((s) => s.index === selectedShot);
  const pickedVideo = (pickedShot as any)?.prompt || '';
  const pickedFrame = !useStage ? ((pickedShot as any)?.framePrompt || '') : '';
  const pickedMeta = useStage
    ? (pickedShot as any)?.label || ''
    : [(pickedShot as any)?.section, (pickedShot as any)?.scene, (pickedShot as any)?.lyric].filter(Boolean).join(' · ');
  const copyPrompt = async (text: string) => {
    try { await navigator.clipboard.writeText(text); notify('提示词已复制'); }
    catch { notify('复制失败，请手动选中'); }
  };

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand"><span className="brand-mark">MV</span><div><b>无限画布 · MV 工作台</b><small>ComfyUI MiniMax H3 · 本地生成</small></div></div>
        <div className="toolbar">
          <select defaultValue="" onChange={(e) => { if (e.target.value) { addNode(e.target.value as NodeKind); e.target.value = ''; } }}>
            <option value="">＋ 添加节点</option>
            <option value="image">人物参考图</option><option value="refimage">👤 人物参考图（双人用）</option>
            <option value="videoref">🎞 动作参考视频</option><option value="audio">歌曲 MP3</option>
            <option value="voiceover">🎙 口播稿（Breeze-TTS-2）</option>
            <option value="lyrics">歌词</option><option value="analyze">节拍分析</option>
            <option value="storyboard">分镜台</option><option value="keyframe">首帧图</option>
            <option value="generate">H3 生成</option>
            <option value="export">合成导出</option>
            <option value="workflow">其他工作流</option>
            <option value="stitch">拼接成片</option>
            <option value="botstage">bot 导演台</option>
            <option value="duostage">👥 双人bot导演台</option>
            <option value="pikastage">🎞 Pika6 bot 导演台</option>
            <option value="storypikastage">📖 故事 Pika 画布</option>
            <option value="sceneactstage">🎬 场景×动作画布</option>
            <option value="voicestage">🎙 口播镜头（半身/全身/产品特写）</option>
            <option value="stagecanvasstage">🎤 舞台画布</option>
            <option value="storystage">📖 故事 bot 画布（旧）</option>
          </select>
          <button className="btn" onClick={() => newCanvas('storyboard')} disabled={presetBusy}
            title="载入默认分镜台流程：① 参考图 + ② MP3 → ④ 节拍分析 → ⑤ 分镜台 → ⑥ 首帧图 → ⑦ 逐镜生成 → ⑧ 合成（也可直接点「⚡ 一键生成 MV」）">
            {presetBusy ? '载入中…' : '📽 分镜台流程'}
          </button>
          <button className="btn" onClick={() => newCanvas('motion-transfer')} disabled={presetBusy}
            title="载入动作迁移画布：人物参考图 + 动作参考视频 → MiniMax H3 动作迁移工作流 → 视频输出（只迁移动作，不换人和背景）">
            {presetBusy ? '载入中…' : '🎭 动作迁移画布'}
          </button>
          <button className="btn" onClick={() => newCanvas('bot-mv-auto')} disabled={presetBusy}
            title="载入 bot 导演台画布：按 MP3 时长自动拆分镜，逐镜跑完自动合成一条长视频（整首歌约 1 小时 GPU）">
            {presetBusy ? '载入中…' : '🧭 bot 导演台'}
          </button>
          <button className="btn" onClick={() => newCanvas('bot-duo')} disabled={presetBusy}
            title="载入双人bot导演台：上传两张人物图，逐镜指定图1/图2交替出镜，可手动切换；按 MP3 时长拆镜并合成">
            {presetBusy ? '载入中…' : '👥 双人bot导演台'}
          </button>
          <button className="btn" onClick={() => newCanvas('bot-pika6')} disabled={presetBusy}
            title="载入 Pika6 bot 导演台：Pika H3 Flex fl2va + lcm + 6 步 ManualSigmas，音频驱动口型；步数固定，只调清晰度">
            {presetBusy ? '载入中…' : '🎞 Pika6 bot 导演台'}
          </button>
          <button className="btn" onClick={() => newCanvas('story-pika')} disabled={presetBusy}
            title="载入故事 Pika 画布：故事概要 → 拆镜扩写到每镜 → 逐镜生成。固定 Pika6 6 步（fl2va + lcm + ManualSigmas），产物前缀 storypika">
            {presetBusy ? '载入中…' : '📖 故事 Pika 画布'}
          </button>
          <button className="btn" onClick={() => newCanvas('scene-act')} disabled={presetBusy}
            title="载入场景×动作画布：180 个背景场景（6 类，每类 30）× 180 个有脸动作（6 类，每类 30）随机配对，可在单个类别里随机，也可全池随机；人物照参考图的脸演；固定 Pika6 6 步，产物前缀 sceneact">
            {presetBusy ? '载入中…' : '🎬 场景×动作画布'}
          </button>
          <button className="btn" onClick={() => newCanvas('voiceover-canvas')} disabled={presetBusy}
            title="载户口播画布：🎙 口播稿多行（去掉 MP3 入口）→ Breeze-TTS-2 音色库（13 音色，含带货女声）+ 情绪 + 语速 + 固定 seed → 生成可试听 MP3 → 自动挂成画布音频 → 口播镜头按它拆分镜：人物对着镜头说话，镜头类型可单选 中景半身 / 全景全身 / 产品特写 / 随机三档；可勾「随机换背景」只留人物、逐镜换场景（已去掉场景×动作）">
            {presetBusy ? '载入中…' : '🎙 口播画布'}
          </button>
          <button className="btn" onClick={() => newCanvas('stage-canvas')} disabled={presetBusy}
            title="载入舞台画布（原故事 pi 画布改造）：人物图 + 舞台背景图 → 每镜排演唱会运镜，舞蹈动作与现场道具勾选后每镜都有（观众荧光棒、舞台烟雾、冷焰火…）；人物开口唱、身后乐队一直在演奏。固定 pi-H3 4 步 DWD + Sage，产物前缀 stagecanvas">
            {presetBusy ? '载入中…' : '🎤 舞台画布'}
          </button>
          <button className="btn" onClick={() => fitView({ padding: 0.15, duration: 500 })}>适应画布</button>
          <button className="btn" onClick={deleteSelection} disabled={!selectedCount}
            title="删除选中的节点/连线（快捷键 Delete 或 Backspace）">✕ 删除选中{selectedCount ? ` (${selectedCount})` : ''}</button>
          <button className="btn" onClick={saveCanvas}>保存画布</button>
          <button className="btn" onClick={() => fileRef.current?.click()}>加载画布</button>
          <input ref={fileRef} type="file" accept=".json" hidden onChange={(e) => loadCanvas(e.target.files?.[0])} />
          <button className="btn primary" onClick={runAll} disabled={busy}>{busy ? '流程运行中…' : '⚡ 一键生成 MV'}</button>
        </div>
        <div className="health">
          <span className={health?.comfy ? 'dot ok' : 'dot bad'} title="ComfyUI">C</span>
          <span className={health?.ffmpeg ? 'dot ok' : 'dot bad'} title="ffmpeg">F</span>
          <span className="muted tiny-text">{health?.comfy ? '就绪' : 'ComfyUI 未连接'}</span>
        </div>
      </header>

      <div className="main">
        <div className="canvas-wrap">
          <ReactFlow
            nodes={nodes} edges={edges}
            onNodesChange={onNodesChange} onEdgesChange={onEdgesChange}
            onConnect={onConnect} isValidConnection={isValidConnection}
            nodeTypes={nodeTypes} fitView
            deleteKeyCode={null}
            defaultEdgeOptions={{ animated: true, markerEnd: { type: MarkerType.ArrowClosed } }}
            minZoom={0.2} maxZoom={2}
            proOptions={{ hideAttribution: true }}
          >
            <Background gap={22} size={1.2} color="#d8dee9" />
            <Controls showInteractive={false} />
            <MiniMap pannable zoomable nodeColor={(n: any) => {
              const k = n.data?.kind;
              return k === 'export' ? '#34d399' : k === 'stitch' ? '#34d399' : k === 'generate' ? '#f97316'
                : k === 'keyframe' ? '#fb923c' : k === 'storyboard' ? '#f472b6'
                : k === 'botstage' ? '#a78bfa'
                : k === 'duostage' ? '#f472b6'
                : k === 'pikastage' ? '#38bdf8'
                : k === 'storystage' ? '#fbbf24'
                : k === 'storypikastage' ? '#38bdf8'
                : k === 'storypistage' ? '#fbbf24'
                : k === 'sceneactstage' ? '#f97316'
                : k === 'stagecanvasstage' ? '#e879f9'
                : k === 'voicestage' ? '#c084fc'
                : k === 'voiceover' ? '#a78bfa'
                : k === 'refimage' ? '#f9a8d4'
                : k === 'videoref' ? '#38bdf8'
                : k === 'workflow' ? '#818cf8' : '#93c5fd';
            }} />
          </ReactFlow>
        </div>

        <aside className="sidepanel">
          {pickedShot ? (
            <div className="pick-panel">
              <div className="panel-title row" style={{ justifyContent: 'space-between', marginBottom: 6 }}>
                <span>分镜 #{String((pickedShot as any).n ?? (pickedShot as any).index).padStart(2, '0')} · 提示词</span>
                <button className="btn tiny ghost" title="收起" onClick={() => setSelectedShot(null)}>✕</button>
              </div>
              {pickedMeta && <div className="pick-meta">{pickedMeta}</div>}
              <div className="pick-sub">🎞 视频提示词</div>
              <div className="pick-prompt">{pickedVideo || <span className="muted tiny-text">（空）</span>}</div>
              <button className="btn tiny ghost pick-copy" onClick={() => copyPrompt(pickedVideo)}>复制视频提示词</button>
              {pickedFrame && (
                <>
                  <div className="pick-sub">🖼 首帧图提示词</div>
                  <div className="pick-prompt">{pickedFrame}</div>
                  <button className="btn tiny ghost pick-copy" onClick={() => copyPrompt(pickedFrame)}>复制首帧图提示词</button>
                </>
              )}
            </div>
          ) : (
            <div className="pick-panel pick-empty">点击分镜台镜头卡片或底部时间轴的任意一镜，这里显示该镜提示词。</div>
          )}
          <div className="panel-title mt16 row" style={{ justifyContent: 'space-between' }}>
            <span>任务信息 <span className="muted tiny-text">{taskLog.length ? `${taskLog.length} 条` : ''}</span></span>
            {taskLog.length > 0 && <button className="btn tiny ghost" title="清空右侧这些提交记录（不影响镜头与已出的片）" onClick={clearTasks}>清空</button>}
          </div>
          {taskLog.length === 0 ? (
            <div className="muted tiny-text">还没有提交过。点任意一镜的 ▶，这里会出现：发给谁（ComfyUI 工作流 / tela）、任务号、帧数与尺寸、种子、参考图张数、进度、耗时，以及失败原因。</div>
          ) : (
            <div className="tasklist">
              {taskLog.map((t) => (
                <div key={t.id} className={`taskrow st-${t.status}`}>
                  <div className="taskrow-head">
                    <span className={`badge ${t.status === 'running' ? 'running' : t.status === 'done' ? 'done' : t.status === 'error' ? 'error' : 'queued'}`}>
                      {t.status === 'queued' ? '排队' : t.status === 'running' ? '运行中' : t.status === 'done' ? '完成' : '失败'}
                    </span>
                    <b>{t.label}</b>
                    <span className="task-engine">{t.engine === 'tela' ? 'tela' : 'ComfyUI'}</span>
                    {t.progress !== undefined && t.status === 'running' && (
                      <span className="muted tiny-text">{Math.round((t.progress || 0) * 100)}%</span>
                    )}
                  </div>
                  <div className="task-meta">
                    {t.route && <span title="ComfyUI 工作流 / tela 档位">{t.route}</span>}
                    {t.frames ? <span>{t.frames} 帧</span> : null}
                    {t.size && <span>{t.size}</span>}
                    {t.seed !== undefined && <span>seed {t.seed}</span>}
                    {t.seconds ? <span>{t.seconds}s</span> : null}
                    {t.refs !== undefined && <span>{t.refs} 图</span>}
                    {t.audio && <span>音频 {t.audio}</span>}
                    {t.elapsed !== undefined && <span className="bot-stat-hi">{Math.round(t.elapsed)}s</span>}
                  </div>
                  {t.jobId && (
                    <button className="task-id" title="点一下复制任务号，可直接拿去查服务端状态"
                      onClick={() => { navigator.clipboard?.writeText(t.jobId!); notify(`已复制任务号 ${t.jobId}`); }}>
                      {t.jobId}
                    </button>
                  )}
                  {t.note && <div className="task-note">{t.note}</div>}
                  {t.error && <div className="task-error" title={t.error}>{t.error}</div>}
                </div>
              ))}
            </div>
          )}

          <div className="panel-title mt16">任务日志</div>
          {job ? (
            <>
              <div className="job-head"><span className={`badge ${job.status}`}>{job.status}</span><span className="muted tiny-text">{job.stage}</span></div>
              <div className="logbox">
                {logs.length ? logs.slice(-120).map((l, i) => <div key={i} className="logline">{l}</div>)
                  : <div className="muted tiny-text">等待任务启动…</div>}
              </div>
            </>
          ) : <div className="muted">尚未开始任务。可在「分镜台」调整提示词后点击生成。</div>}
          <div className="panel-title mt16">环境</div>
          <div className="env-list">
            <div><span>ComfyUI</span><b>{health?.comfy ? '已连接' : '未连接'}</b></div>
            <div title={tela?.profileNote ? `档位说明：${tela.profileNote}` : undefined}><span>tela</span><b>
              {tela
                ? `${tela.serve?.up ? 'serve 在跑' : '未启动'} · ${tela.profile || '—'}${tela.steps ? ` ${tela.steps} 步` : ''}${tela.serve?.busy ? ` · 生成中 ${tela.serve.busy}` : ''}${tela.serve?.queue ? ` · 排队 ${tela.serve.queue}` : ''}`
                : '未连接'}
            </b></div>
            <div><span>ffmpeg</span><b>{health?.ffmpeg ? '可用' : '缺失'}</b></div>
            <div><span>输出目录</span><b className="tiny-text">{health?.outputDir || '—'}</b></div>
          </div>
        </aside>
      </div>

      <footer className="timeline">
        <div className="timeline-head">
          <div className="timeline-title">
            时间轴 <span className="muted tiny-text">{tlCount} 镜</span>
            {bothSources ? (
              <span className="tl-srcs">
                <button className={`tl-view ${!useStage ? 'on' : ''}`} onClick={() => setPreferStage(false)}>分镜台 {shots.length}</button>
                <button className={`tl-view ${useStage ? 'on' : ''}`} onClick={() => setPreferStage(true)}>导演台 {stageShots.length}</button>
              </span>
            ) : useStage && <span className="tl-src">导演台</span>}
          </div>
          <div className="timeline-views">
            {useStage ? (
              <span className="muted tiny-text">
                {stageDone}/{stageShots.length} 已完成{stageNodeId ? ' · 点缩略图定位导演台' : ''}
              </span>
            ) : (
              <>
                <span className="muted tiny-text">显示</span>
                {([['auto', '自动'], ['keyframe', '首帧图'], ['video', '视频']] as const).map(([v, label]) => (
                  <button key={v} className={`tl-view ${timelineView === v ? 'on' : ''}`} onClick={() => setTimelineView(v)}>{label}</button>
                ))}
              </>
            )}
          </div>
        </div>
        <div className="timeline-track">
          {useStage && stageShots.map((s) => (
            <div key={`${s.nodeId}-${s.n}`} className={`tl-shot st-${s.status} ${selectedShot === s.n ? 'active' : ''}`}
              style={{ flexGrow: Math.max(1, s.seconds) }}
              title={`#${s.n} ${s.start}-${s.end}s · ${s.label || '导演台镜头'}${s.status === 'done' ? ' · 已完成' : s.status === 'running' ? ` · 生成中 ${Math.round((s.progress || 0) * 100)}%` : s.status === 'skipped' ? ' · 连续失败已跳过（可单独重跑）' : ''}`}
              onClick={() => {
                setSelectedShot(s.n);
                if (stageNodeId) fitView({ nodes: [{ id: stageNodeId }], duration: 500, padding: 1.4 });
              }}>
              <div className="tl-thumb">
                {s.url ? <TimelineVideo src={s.url} /> : <span className="tl-ph">#{s.n}</span>}
                {s.status === 'running' && <div className="tl-prog"><i style={{ width: `${Math.round((s.progress || 0) * 100)}%` }} /></div>}
                {s.status === 'paused' && <span className="tl-flag">⏸</span>}
                {s.status === 'error' && <span className="tl-flag err">!</span>}
                {s.status === 'skipped' && <span className="tl-flag skip">⏭</span>}
              </div>
              <div className="tl-meta">
                <span>#{s.n}</span>
                {s.label && <small>{s.label.slice(0, 6)}</small>}
              </div>
            </div>
          ))}
          {!useStage && shots.map((s) => {
            const videoUrl = shotVideos[s.index - 1];
            const kfUrl = keyframes.find((k) => k.index === s.index)?.url;
            const showVideo = timelineView === 'video' ? !!videoUrl : timelineView === 'keyframe' ? false : !!videoUrl;
            const showKf = timelineView === 'keyframe' ? !!kfUrl : timelineView === 'video' ? false : !videoUrl && !!kfUrl;
            return (
              <div key={s.id} className={`tl-shot ${selectedShot === s.index ? 'active' : ''}`}
                style={{ borderColor: sectionColor(s.section), flexGrow: Math.max(1, s.frames) }}
                title={`#${s.index} ${s.start.toFixed(1)}-${s.end.toFixed(1)}s · ${s.lyric || '无歌词'}`}
                onClick={() => setSelectedShot(s.index)}>
                <div className="tl-thumb">
                  {showVideo ? <TimelineVideo src={videoUrl!} /> : showKf ? <img src={kfUrl} alt={`首帧 ${s.index}`} loading="lazy" />
                    : <span className="tl-ph">#{s.index}</span>}
                </div>
                <div className="tl-meta" style={{ background: sectionColor(s.section) }}>
                  <span>#{s.index}</span>
                  {s.lyric && <small>{s.lyric.slice(0, 6)}</small>}
                </div>
              </div>
            );
          })}
          {!shots.length && !stageShots.length && (
            <span className="muted tiny-text">在「bot 导演台」拆分镜，或在分镜台分析生成后，这里会按节拍显示镜头；生成完成显示缩略图</span>
          )}
        </div>
      </footer>

      {toast && (
        <div className="toast">
          <span>{toast.msg}</span>
          {toast.action && (
            <button className="toast-action" onClick={() => { toast.action!.run(); setToast(null); }}>
              {toast.action.label}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export default function App() {
  return <ReactFlowProvider><Canvas /></ReactFlowProvider>;
}

