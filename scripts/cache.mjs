/**
 * 中间产物清理：outputs/ 里的合成缓存只增不减，实测跑到 846 个文件 / 3.2 GB。
 *
 * 只清「能一键重建」的派生物，绝不碰成片、素材、用户上传的背景：
 *   stage_base_*  合成图（人物+背景，换画幅/换背景都会重新生成）
 *   cut_*         抠像图（按人物图哈希，换素材自然作废）
 *   *.mask.png    合成遮罩（跟合成图一一对应）
 *   vocut_*       口播灰底抠像
 *   relitp_*      定妆照重打光结果（跟人物图一一对应）
 *
 * 用法：
 *   npm run cache:stats                 看占用
 *   npm run cache:purge -- --days 7     预览（默认不删）
 *   npm run cache:purge -- --days 7 --yes   真删
 */
import { readdirSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

const DIR = 'workspace/outputs';
const args = process.argv.slice(2);
const cmd = args[0] || 'stats';
const days = Number(args.includes('--days') ? args[args.indexOf('--days') + 1] : 7) || 7;
const yes = args.includes('--yes');

const PATTERNS = [
  { label: '合成图 stage_base', re: /^stage_base_.*\.png$/ },
  { label: '合成遮罩 mask', re: /^stage_base_.*\.mask\.png$/ },
  { label: '抠像 cut_', re: /^cut_[0-9a-f]+\.png$/ },
  { label: '口播抠像 vocut_', re: /^vocut_[0-9a-f]+\.png$/ },
  { label: '重打光 relitp_', re: /^relitp_[0-9a-f]+\.png$/ },
];

const files = readdirSync(DIR).filter((f) => statSync(join(DIR, f)).isFile());
const stat = (f) => {
  const s = statSync(join(DIR, f));
  return { f, size: s.size, mtime: s.mtimeMs };
};
const all = files.map(stat);
const total = all.reduce((a, b) => a + b.size, 0);
const hit = (f) => PATTERNS.find((p) => p.re.test(f));

console.log(`outputs/ 共 ${all.length} 个文件，${(total / 1024 / 1024).toFixed(0)} MB\n`);

if (cmd === 'stats') {
  for (const p of PATTERNS) {
    const list = all.filter((x) => p.re.test(x.f));
    const mb = list.reduce((a, b) => a + b.size, 0) / 1024 / 1024;
    console.log(`${p.label.padEnd(16)} ${String(list.length).padStart(5)} 个   ${mb.toFixed(0).padStart(6)} MB`);
  }
  const known = all.filter((x) => hit(x.f)).reduce((a, b) => a + b.size, 0);
  console.log(`\n可清理部分合计 ${(known / 1024 / 1024).toFixed(0)} MB（不包含成片与素材）`);
  process.exit(0);
}

if (cmd !== 'purge') {
  console.error(`未知命令 ${cmd}，只支持 stats / purge`);
  process.exit(1);
}

const cutoff = Date.now() - days * 86400 * 1000;
const victim = all.filter((x) => hit(x.f) && x.mtime < cutoff);
const freeMB = victim.reduce((a, b) => a + b.size, 0) / 1024 / 1024;

console.log(`${days} 天前的中间产物：${victim.length} 个，${freeMB.toFixed(0)} MB`);
if (!victim.length) process.exit(0);

if (!yes) {
  console.log('\n预览模式（不删）。确认后加 --yes 真正删除。');
  for (const v of victim.slice(0, 15)) console.log(`  ${v.f}  ${v.mtime ? new Date(v.mtime).toISOString().slice(0, 10) : ''}`);
  if (victim.length > 15) console.log(`  …另有 ${victim.length - 15} 个`);
  process.exit(0);
}

let gone = 0;
for (const v of victim) {
  try { unlinkSync(join(DIR, v.f)); gone++; } catch (e) { console.warn('删除失败', v.f, e.message); }
}
console.log(`\n已删除 ${gone} 个，释放约 ${freeMB.toFixed(0)} MB`);
