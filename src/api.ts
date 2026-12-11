import type { AssetKind, JobState, SceneGroup, Shot, WorkflowInfo, WorkflowNodeInfo, WorkflowRun } from './types';

async function request<T = any>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
  });
  const text = await res.text();
  let data: any;
  try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }
  if (!res.ok || data.error) throw new Error(data.error || `HTTP ${res.status}: ${text.slice(0, 300)}`);
  return data as T;
}

export const api = {
  health: () => request<any>('/api/health'),

  /** video 只供「动作参考视频」节点使用，不进入全局 assets（AssetKind 仍只有图/音/歌词） */
  upload: async (kind: AssetKind | 'video', file: File) => {
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
      reader.onerror = () => reject(new Error('读取文件失败'));
      reader.readAsDataURL(file);
    });
    return request<{ name: string; path: string; url: string }>('/api/upload', {
      method: 'POST',
      body: JSON.stringify({ kind, name: file.name, data }),
    });
  },

  saveText: (kind: 'lyrics', text: string) =>
    request<{ name: string; path: string; url: string }>('/api/save-text', {
      method: 'POST', body: JSON.stringify({ kind, text }),
    }),

  verifyAssets: (assets: Record<string, { path: string } | null>) =>
    request<Record<string, boolean>>('/api/assets/verify', {
      method: 'POST', body: JSON.stringify({ assets }),
    }),

  analyze: (payload: { image: string | null; audio: string | null; lyrics: string | null; duration: number; maxShots: number; shotSeconds: number; scene?: string; useLyrics?: boolean; seed?: number }) =>
    request<{ duration: number; songDuration?: number; sceneEn?: string; sceneGroups?: SceneGroup[]; onsets: number; lyrics: { t: number; text: string }[]; shots: Shot[] }>('/api/analyze', {
      method: 'POST', body: JSON.stringify(payload),
    }),

  /** 逐镜首帧图；传 resume=true 时复用该 job 已生成的首帧（断点续跑） */
  keyframes: (payload: { jobId?: string; image: string; shots: any[]; params: Record<string, unknown>; resume?: boolean }) =>
    request<{ jobId: string }>('/api/keyframes', { method: 'POST', body: JSON.stringify(payload) }),

  keyframesResult: (jobId: string) =>
    request<{ keyframes: { index: number; file: string; url: string; inputName: string }[]; count: number; width?: number; height?: number }>(
      `/api/keyframes/${encodeURIComponent(jobId)}`),

  generate: (payload: {
    jobId?: string;
    image: string | null; audio: string | null; lyrics: string | null;
    shots: Shot[]; params: Record<string, unknown>; lyricsData: { t: number; text: string }[]; scene?: string; useLyrics?: boolean;
    /** 断点续跑：jobId 对应目录里已有的镜头文件直接复用，只补缺失的 */
    resume?: boolean;
  }) => request<{ jobId: string }>('/api/generate', { method: 'POST', body: JSON.stringify(payload) }),

  compose: (payload: { jobId: string; audio: string; lyricsData: { t: number; text: string }[]; params: Record<string, unknown>; useLyrics?: boolean }) =>
    request<{ jobId: string }>('/api/compose', { method: 'POST', body: JSON.stringify(payload) }),

  job: (id: string) => request<JobState>(`/api/job/${encodeURIComponent(id)}`),
  jobs: () => request<{ jobs: JobState[] }>('/api/jobs'),
  outputs: () => request<{ files: { name: string; url: string; size: number }[] }>('/api/outputs'),

  // ---- 通用工作流（自动扫描 ComfyUI workflows 目录）----
  workflows: (refresh = false) =>
    request<{ dirs: string[]; workflows: WorkflowInfo[]; comfy: boolean }>(
      `/api/workflows${refresh ? '?refresh=1' : ''}`),

  runWorkflow: (payload: {
    workflowId: string; image?: string | null; image2?: string | null; audio?: string | null;
    video?: string | null;
    prompt?: string; seed?: number; width?: number; height?: number;
    /** 本镜帧数（按秒数 ×24 已对齐 17k+5）；工作流里的 length/秒数槽会自动落值 */
    frames?: number;
    patch?: Record<string, Record<string, unknown>> | null; outputName?: string;
    /** 把 image2 再注入一次（ref_image_2），提高背景/舞台参考权重 */
    image2Twice?: boolean;
    /** H3 ref2v 参考图保真档位：match（默认，快）/ max（短边 2048，更保真但更慢） */
    refImageSize?: 'match' | 'max';
    /** 原曲驱动口型：从 audio 的第几秒切、切多长（服务端用 ffmpeg 切段后喂 LoadAudio） */
    audioStart?: number; audioSeconds?: number;
  }) => request<{ runId: string }>('/api/workflows/run', { method: 'POST', body: JSON.stringify(payload) }),

  /** 舞台画布：把人物合成进背景图，返回合成图路径（同一套素材服务端有缓存）；fgScale=人物占画面高度比例 */
  stageComposite: (payload: { person: string; bg: string; width: number; height: number; fgScale?: number; relight?: boolean; xoff?: number; keepProps?: boolean }) =>
    request<{ path: string; url: string; cached: boolean }>('/api/stage/composite', {
      method: 'POST', body: JSON.stringify(payload),
    }),

  /** 舞台画布「巨物仙境」：按组件描述生一张空背景图（服务端有缓存） */
  stageBackdrop: (payload: {
    prompt: string; negative?: string; seed: number; width: number; height: number;
    megapixels?: number; sigmas?: string; prefix?: string;
  }) =>
    request<{ path: string; url: string; cached: boolean; file: string }>('/api/stage/backdrop', {
      method: 'POST', body: JSON.stringify(payload),
    }),

  /** 口播画布：只抠人物贴纯灰底（去掉原图背景，场景交给提示词随机） */
  cutoutPerson: (payload: { person: string; width: number; height: number }) =>
    request<{ path: string; url: string; cached: boolean }>('/api/stage/cutout', {
      method: 'POST', body: JSON.stringify(payload),
    }),

  workflowRun: (id: string) => request<WorkflowRun>(`/api/workflows/run/${encodeURIComponent(id)}`),

  /** 某个工作流的全部可编辑节点参数（可视化表单数据源） */
  workflowNodes: (id: string) =>
    request<{ id: string; name: string; nodes: WorkflowNodeInfo[]; total: number }>(
      `/api/workflows/${encodeURIComponent(id)}/nodes`),

  uploads: () => request<{ files: { name: string; path: string; url: string; kind: string; mtime: number }[] }>('/api/uploads'),

  /** 探测媒体真实时长（导演台按 MP3 时长拆分镜时用） */
  probe: (path: string) => request<{
    file: string; name: string; duration: number; size: number;
    video: { codec: string; width: number; height: number; fps: string } | null;
    audio: { codec: string } | null;
  }>(`/api/probe?path=${encodeURIComponent(path)}`),

  /** 画布预设（服务端用真实素材路径组装节点/连线） */
  preset: (id: string) => request<any>(`/api/presets/${encodeURIComponent(id)}`),

  /** 同曲出片索引：按音频内容指纹记住「这首歌第几镜已经出过片」，重新拆镜时可直接标绿复用。
   *  同一首歌的多个副本（重新导入 / 改名）指纹一致，算同一首。 */
  songShots: (audio: string) => request<{
    songKey: string; songName: string; updatedAt: number;
    shots: Record<string, { url: string; name: string; start?: string; end?: string; sceneId?: string; actionId?: string; at?: number }>;
  }>(`/api/song-shots?song=${encodeURIComponent(audio)}`),

  saveSongShots: (audio: string, shots: { n: number; url?: string; name?: string; start?: string; end?: string; sceneId?: string; actionId?: string }[]) =>
    request<{ songKey: string; count: number; changed: number }>('/api/song-shots', {
      method: 'POST', body: JSON.stringify({ audio, shots }),
    }),

  clearSongShots: (audio: string) =>
    request<{ songKey: string; removed: number }>(`/api/song-shots?song=${encodeURIComponent(audio)}`, { method: 'DELETE' }),

  // ---- tela 引擎（本机 serve：Minimax H3 FL2VA + 4 步 turbo，OpenAI 兼容 /v1/videos）----
  /** 出片后端状态：serve 是否在跑、GPU/显存/队列 */
  telaStatus: () => request<any>('/api/tela/status'),
  /** 确保 tela serve 常驻（首载几十秒） */
  telaEnsure: () => request<{ up: boolean; status: any }>('/api/tela/ensure', { method: 'POST' }),
  /** 让 ComfyUI 交还显存（tela 与 ComfyUI 不能同时占卡） */
  telaFreeComfy: () => request<any>('/api/tela/free-comfy', { method: 'POST' }),
  /** tela 自己回收显存（之后下一镜要重新加载权重） */
  telaFree: () => request<any>('/api/tela/free', { method: 'POST' }),
  /** 跑一镜：立即返回 runId，前端轮询 telaRun。frames 必须落在 17k+5 网格（服务端会 snap） */
  telaRender: (payload: {
    prompt: string; image?: string | null; image2?: string | null;
    width?: number; height?: number; frames?: number; fps?: number; seed?: number;
    /** 拼块名：给了就会把成片另存一份 workspace/jobs/<jobDir>/shots/<name>.mp4 */
    jobDir?: string; name?: string;
    /** 原曲口型：给了音频就切出本镜对应的一段，作为音频 ref 内联提交（服务端自动 audio=forced） */
    audioPath?: string | null; audioStart?: number; audioSeconds?: number;
  }) => request<{ runId: string; width: number; height: number; frames: number }>(
    '/api/tela/render', { method: 'POST', body: JSON.stringify(payload) }),

  telaRun: (id: string) => request<{
    id: string; status: 'running' | 'done' | 'error'; stage?: string; progress?: number;
    spec?: any; error?: string;
    result?: { file: string; url: string; frames: number; seconds: number; width: number; height: number; elapsed: number; jobId: string };
  }>(`/api/tela/run/${encodeURIComponent(id)}`),

  /** 拼接成片：多段镜头 concat + 铺原曲起点 + 可选片名/淡入淡出 */
  stitch: (payload: {
    clips: Array<string | { url: string; start?: string | number; seconds?: number }>;
    audio: string; start: string | number;
    fade?: number; title?: string; outputName?: string;
  }) => request<{
    name: string; output: string; url: string; width: number; height: number;
    duration: number; clips: string[]; start: number; elapsed: number;
  }>('/api/stitch', { method: 'POST', body: JSON.stringify(payload) }),
};

export const pollJob = async (id: string, onUpdate: (job: JobState) => void, stop: () => boolean = () => false) => {
  for (let i = 0; i < 2400; i++) {
    if (stop()) return;
    try {
      const job = await api.job(id);
      onUpdate(job);
      if (job.status === 'done' || job.status === 'error') return job;
    } catch {
      // transient
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  return null;
};
