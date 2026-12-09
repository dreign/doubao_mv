import { ACTIONS_FACE } from '../src/scenact/actions.face';
import { ACTIONS_VOCAL } from '../src/scenact/actions.vocal';
import { actionsOf, countActions } from '../src/scenact';
import { planStageFaces } from '../src/stagecanvas';

const fail: string[] = [];
const all = [...ACTIONS_VOCAL, ...ACTIONS_FACE];

if (ACTIONS_VOCAL.length !== 50) fail.push(`vocal=${ACTIONS_VOCAL.length} ≠ 50`);
if (ACTIONS_FACE.length !== 50) fail.push(`face=${ACTIONS_FACE.length} ≠ 50`);

const ids = new Map<string, number>();
const names = new Map<string, string>();
for (const a of all) {
  ids.set(a.id, (ids.get(a.id) || 0) + 1);
  if (names.has(a.name)) fail.push(`名称重复：${a.name}（${names.get(a.name)} / ${a.id}）`);
  names.set(a.name, a.id);
  if (a.cat !== 'vocal' && a.cat !== 'face') fail.push(`${a.id} cat=${a.cat}`);
  if (a.cat === 'vocal' && !a.id.startsWith('vo-')) fail.push(`${a.id} 身段前缀应为 vo-`);
  if (a.cat === 'face' && !a.id.startsWith('ex-')) fail.push(`${a.id} 表情前缀应为 ex-`);
  const seg = (a.en.match(/;/g) || []).length;
  if (seg < 5) fail.push(`${a.id} 分段只有 ${seg}`);
  if (/mic|microphone/i.test(a.en)) fail.push(`${a.id} 含 mic`);
  if (/Both singers|two singers/i.test(a.en)) fail.push(`${a.id} 含双人措辞`);
  if (!/(camera|lens)/i.test(a.en)) fail.push(`${a.id} 缺朝镜头`);
  if (!/(feet planted|feet never moving|no step|without a step|feet flat|foot flat|ball of the foot|the sole meets the floor|stays planted|planted the whole time)/i.test(a.en)) {
    fail.push(`${a.id} 缺落地约束`);
  }
}
for (const [id, n] of ids) if (n > 1) fail.push(`id 重复 ${id} × ${n}`);

const f60 = planStageFaces(60, 987654321);
const uniq = new Set(f60.map((f) => f.id)).size;
const adj = f60.some((f, i) => i > 0 && f.id === f60[i - 1].id);

console.log(`vocal=${ACTIONS_VOCAL.length} face=${ACTIONS_FACE.length} actionsOf(face)=${countActions('face')} actionsOf(vocal)=${countActions('vocal')}`);
console.log(`60 镜表情条数=${f60.length} 去重=${uniq} 相邻撞=${adj}`);
console.log(`合并池=${actionsOf().length}，vocal+dance=${actionsOf('vocal+dance').length}`);
console.log(fail.length ? 'FAIL\n' + fail.join('\n') : 'ALL GREEN');
if (fail.length) process.exit(1);
if (uniq < 40 || adj) { console.log('表情随机不合格'); process.exit(1); }
