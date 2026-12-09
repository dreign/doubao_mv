/**
 * 回归测试入口：把 workspace/_vm*.ts 这批断言脚本逐个 bundle 成 mjs 再跑。
 *
 * 这些脚本是当初修机位、身段/表情、道具时现场写的，一直躺在 workspace 里靠手跑，
 * 改 src/motion.ts 或动作库时没有任何人会自动提醒你「上一轮的断言挂了」。
 * 接进 npm test 之后，任何一次改动都能一条命令确认老行为没被撞坏。
 *
 * 用法：npm test            （全跑）
 *      npm test -- _vm6    （只跑名字里带 _vm6 的）
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const only = process.argv.slice(2).filter((a) => !a.startsWith('-'));
const files = readdirSync('workspace')
  .filter((f) => /^_vm\d*\.ts$/.test(f))
  .filter((f) => (only.length ? only.some((o) => f.includes(o)) : true))
  .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));

if (!files.length) {
  console.error('没找到可跑的测试脚本（workspace/_vm*.ts）');
  process.exit(1);
}

const isWin = process.platform === 'win32';
const esbuild = join('node_modules', '.bin', isWin ? 'esbuild.cmd' : 'esbuild');
const outDir = mkdtempSync(join(tmpdir(), 'mvtest-'));

let bad = 0;
for (const f of files) {
  const out = join(outDir, f.replace(/\.ts$/, '.mjs'));
  const t0 = Date.now();
  try {
    execFileSync(esbuild, [
      join('workspace', f), '--bundle', '--platform=node', '--format=esm', `--outfile=${out}`,
    ], { stdio: ['ignore', 'pipe', 'pipe'], shell: isWin });
    execFileSync(process.execPath, [out], { stdio: ['ignore', 'pipe', 'pipe'] });
    console.log(`✓ ${f}  (${Date.now() - t0}ms)`);
  } catch (e) {
    bad++;
    console.log(`✗ ${f}`);
    const child = e.stdout?.toString?.() || '';
    const err = e.stderr?.toString?.() || '';
    if (child) console.log(child.trimEnd().split('\n').slice(-12).join('\n'));
    if (err) console.log(err.trimEnd().split('\n').slice(-12).join('\n'));
  }
}

rmSync(outDir, { recursive: true, force: true });
console.log(bad ? `\n${bad}/${files.length} 个脚本失败` : `\n全部通过（${files.length} 个脚本）`);
process.exit(bad ? 1 : 0);
