/**
 * 拼接音画对齐回归（口型错位的根因就在这一层）。
 *
 * 背景：H3 只能出 17k+5 帧，5 秒镜 = 124 帧 = 5.167s，而每镜原曲区间是 5.000s。
 * 旧实现按「视频真实时长」累加、音轨整曲连续铺 → 每镜多 0.167s，23 镜末段错约 3.8s，口型越往后越偏。
 * 修法：拼接端吃每镜的原曲区间（{url,start,seconds}），视频按区间裁、音轨按区间切再拼。
 *
 * 断言：
 *  1) 源码契约：stitch.cjs 有 trim=duration / asplit / atrim，且区间模式下不吃 -ss 整体偏移；
 *  2) 调用契约：导演台 doStitch 传 seconds/start；api.ts 支持对象片段；
 *  3) 真拼一次（本机有样本时）：3 镜 × 5s → 15.000s，音轨与视频等长。
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const root = process.cwd();
const require_ = createRequire(pathToFileURL(path.join(root, 'package.json')).href);
const { stitch } = require_(path.join(root, 'server/stitch.cjs'));

let bad = 0;
const fails: string[] = [];
const ok = (cond: boolean, msg: string) => { if (!cond) { bad++; fails.push('✗ ' + msg); } };
const stitchSrc = fs.readFileSync(path.join(root, 'server/stitch.cjs'), 'utf8');
const nodeSrc = fs.readFileSync(path.join(root, 'src/nodes/index.tsx'), 'utf8');
const apiSrc = fs.readFileSync(path.join(root, 'src/api.ts'), 'utf8');

// 1. 源码契约
ok(/trim=duration=/.test(stitchSrc), 'stitch 没有按区间裁视频');
ok(/asplit=/.test(stitchSrc), 'stitch 没有把原曲分流给每镜');
ok(/atrim=start=/.test(stitchSrc) || /atrim=start=\$/.test(stitchSrc), 'stitch 没有按区间切音轨');
ok(/ranged/.test(stitchSrc), 'stitch 没有区分「带区间」与「旧模式」');
ok(/if \(ranged\) \{\s*args\.push\('-i', audioFile\)/.test(stitchSrc.replace(/\r/g, '')), '区间模式仍在用 -ss 整体偏移（会让每段音轨取错位置）');

// 2. 调用契约
ok(/seconds: s\.seconds/.test(nodeSrc), 'doStitch 没有传每镜秒数');
ok(/start: s\.start \|\| start/.test(nodeSrc), 'doStitch 没有传每镜原曲起点');
ok(/Array<string \| \{ url: string/.test(apiSrc), 'api.ts 的 clips 仍只接受字符串');

// 3. 真拼一次
const OUT = path.join(root, 'workspace/outputs');
const AUDIO = path.join(root, 'workspace/assets/audio_1796889136328_八零后.m4a');
const FILES = ['stagecanvas_S22_8ebc05.mp4', 'stagecanvas_S23_ef8980.mp4', 'stagecanvas_S24_370fca.mp4'];
const haveAll = fs.existsSync(AUDIO) && FILES.every((f) => fs.existsSync(path.join(OUT, f)));
if (haveAll) {
  const r = stitch({
    clips: FILES.map((f, i) => ({ url: f, start: i * 5, seconds: 5 })),
    audio: AUDIO, start: 0, fade: 0, title: '', outputName: 'unittest_stitch_ranged', outputsDir: OUT,
  });
  const p = require_(path.join(root, 'server/bins.cjs')).probeMedia(r.output);
  ok(Math.abs(r.duration - 15) < 0.05, `总时长期望 15s，实际 ${r.duration}s`);
  ok(Math.abs((p.duration || 0) - r.duration) < 0.06, `成片音频/视频长度不一致：${p.duration} vs ${r.duration}`);
  try { fs.unlinkSync(r.output); } catch { /* 清理失败不影响判定 */ }
} else {
  console.log('（跳过真拼断言：本机没有样本镜头或原曲）');
}

if (bad) {
  console.error(`\n${bad} 项未通过：\n${fails.join('\n')}`);
  process.exit(1);
}
console.log('拼接音画对齐：全部通过');
