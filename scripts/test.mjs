/**
 * 回归测试入口：把 tests/ 下的断言脚本逐个 bundle 成 mjs 再跑。
 *
 * 这些断言是最早修机位、身段/表情、道具、提示词规则时现场写的，之前躺在 workspace/ 里：
 * 那个目录被 .gitignore 掉，干净 clone 上 `npm test` 会因为找不到脚本直接失败，
 * 等于测试只存在于我这台机器。现在搬进 tests/ 并纳入版本管理。
 *
 * 用法：npm test          （全跑）
 *      npm test -- vm6    （只跑名字里带 vm6 的）
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const only = process.argv.slice(2).filter((a) => !a.startsWith('-'));
const files = readdirSync('tests')
  .filter((f) => /^_vm\d*\.ts$/.test(f))
  .filter((f) => (only.length ? only.some((o) => f.includes(o)) : true))
  .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));

if (!files.length) {
  console.error('没找到可跑的测试脚本（tests/_vm*.ts）');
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
      join('tests', f), '--bundle', '--platform=node', '--format=esm', `--outfile=${out}`,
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
