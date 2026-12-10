# 工作流种子（画布选项对应的 4 个标准 ComfyUI 工作流）

这些文件都是 **ComfyUI UI 格式**（`nodes / links / groups / config / extra`，`version 0.4`），
可以直接拖进 ComfyUI 界面打开、改、另存；MVCanvas 启动时会挑缺的那几个铺到
`~/ComfyUI-Installs/ComfyUI/ComfyUI/user/default/workflows/`，不覆盖你改过的同名文件。

**全画布默认链＝`Minimax+H3+bot+Pika6`**（舞台画布的「模型链」下拉也以它为第一项）。这一镜没有音频时，
前端与服务端都会自动落 `video_pika_h3_fl2va_pika6`（同权重、只摘 AudioDrive），因为 AudioDrive 必须有音频喂。

## 四个主选项 + 两条补充

| 文件 | 画布里的选项 | 节点 | 槽位 | 真机实测（736×1280 / 124 帧） |
| ---- | ---- | ---- | ---- | ---- |
| `video_pika_h3_fl2va_pika6.json` | **无音频时的默认**（fl2va+Pika6 快链，摘掉 AudioDrive） | 29 | 图 ×1（`#137`），无音频 | **99s**（3 秒镜） |
| `video_pika_h3_flex_ref2va.json` | 单图参考生视频（ref2va 权重，慢一档，画质对照） | 22 | 图 ×2（`#149` `#150`），无音频 | 168s（3 秒镜） |
| `minimax_img_flf_video.json` | 首尾帧（故事画布「pika」分支烧图后走这条） | 32 | 图 ×2（`#22` 首帧 / `#25` 尾帧） | 480×864 约 99s |
| `Minimax+H3+bot+Pika6.json` | **有音频时的默认**（原曲驱动口型） | 33 | 图 ×1（`#137`）+ 音频 ×1（`#171`） | **184s**，音轨 44.1kHz 直通 |
| `Minimax+H3+bot+piH3-DWD2.json` | pi-H3 4 步链（故事画布「pi」分支） | 34 | 图 ×1 + 音频 ×1 | 4 步，比 6 步快 |
| `Minimax+H3+FLF+Pika6.json` | 补充：首尾帧 + 口型（两帧之间还要跟唱时用） | 34 | 图 ×2（`#137` 首 / `#208` 尾）+ 音频 ×1 | 待实测 |
| `Minimax+H3+bot.json` | 补充：Singularity ref2va v2 权重的 bot 链（换一个画风基准） | 33 | 图 ×1 + 音频 ×1 | 待实测 |

两条补充的定位：

- **`Minimax+H3+FLF+Pika6`**：同时有「首帧 + 尾帧 + 音频」三种输入，`MiniMaxH3ImageToVideo` 走 fl2va 权重，
  两端锚点之间插值，`VRGDG_MiniMaxH3AudioDrive` 再叠口型 —— 适合动线明确又要跟唱的镜。
- **`Minimax+H3+bot`**：结构跟 bot+Pika6 同源，但 UNET 是 `Minimax-h3_Singularity_ref2va_v2_int8`，
  面部更"干净"偏偶像感，适合换脸基准或做 A/B 对比。

## 关键差别

- `fl2va_pika6`：由 `Minimax+H3+bot+Pika6` 摘掉「音频驱动」四节点（`LoadAudio` / `VRGDG_AudioCrop` / `VRGDG_MiniMaxH3AudioDrive` / `SoundFlow_GetLength`）得到，`#136.LATENT` 直连 `SamplerCustomAdvanced`，其余（fl2va pruned 权重 + Pika LoRA + 6 步曲线）原样保留。3 秒镜 99s、5 秒镜 ~150s，比 ref2va 快约 40%。
- `ref2va`：权重 `pika_h3_flex_ref2va_v1_bf16` + 6 步 lcm。同样条件下比 fl2va 慢 1.8–1.9 倍（序列越长越吃显存），且**没有音频入口** —— 传 mp3 也不会驱动口型，音轨由模型自己生成（32kHz）。
- `flf`：`MiniMaxH3ImageToVideo` 的 `first_frame` / `last_frame` 两个 LoadImage，两帧必须同人同背景，中间插值。
- `bot+Pika6`：`MiniMaxH3ReferenceToVideo`（fl2va 权重）→ `VRGDG_MiniMaxH3AudioDrive` 锁口型 → `VHS_VideoCombine.audio` 直接吃 `LoadAudio`，所以**成片音轨 = 原曲切片**（44.1kHz，包络 r=1.000）。
- `bot+piH3-DWD2`：同一条 AudioDrive 结构，采样换成 pi-H3 4 步适配器。

## 音频侧的两个坑（已在服务端兜住）

1. `VRGDG_AudioCrop` 默认取段 `0:11~0:21`。喂进去的如果是已经切好的镜段（5s），会被裁成 0 长度，
   报 `cannot reshape tensor of 0 elements`。服务端会按 `audioSeconds` 改写成 `0:00~镜长+0.5s`。
2. H3 的音频条件只吃 2–15 秒，整首歌直接喂会被拒。服务端按 `audioStart / audioSeconds` 先 ffmpeg 切片，再传。

## 怎么铺回去

```powershell
# 只补缺（默认，启动时自动跑一次）
Invoke-RestMethod http://127.0.0.1:8788/api/workflows/seed -Method Post -Body '{}' -ContentType 'application/json'

# 强制覆盖同名文件（线上改坏了、要拉回基准时）
Invoke-RestMethod http://127.0.0.1:8788/api/workflows/seed -Method Post -Body '{"force":true}' -ContentType 'application/json'
```
