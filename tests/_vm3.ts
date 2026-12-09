import { ACTIONS_VOCAL } from '../src/scenact/actions.vocal';
import { actionsOf, countActions } from '../src/scenact';

const fail: string[] = [];
const ids = new Map<string, number>();
let minSeg = 99;

for (const a of ACTIONS_VOCAL) {
  ids.set(a.id, (ids.get(a.id) || 0) + 1);
  if (a.cat !== 'vocal') fail.push(`${a.id} cat=${a.cat}`);
  if (!a.id.startsWith('vo-')) fail.push(`${a.id} 前缀非 vo-`);
  if (!a.name || a.name.length > 6) fail.push(`${a.id} name 长度 ${a.name.length}`);
  // 六段式：至少 5 个分号
  const seg = (a.en.match(/;/g) || []).length;
  minSeg = Math.min(minSeg, seg);
  if (seg < 5) fail.push(`${a.id} 分段只有 ${seg}`);
  // 麦克风相关一律不该出现（舞台画布已删麦克风选项）
  if (/mic|microphone/i.test(a.en)) fail.push(`${a.id} en 含 mic`);
  // 双人措辞会污染合唱改写
  if (/Both singers|two singers|the singer on the left/i.test(a.en)) fail.push(`${a.id} en 含双人措辞`);
  // 铁律：脚不位移
  if (!/(feet planted|feet never moving|no step|without a step|feet flat|foot flat|ball of the foot|the sole meets the floor|stays planted)/i.test(a.en)) {
    fail.push(`${a.id} 缺落地约束`);
  }
  // 铁律：脸朝镜头
  if (!/(camera|lens)/i.test(a.en)) fail.push(`${a.id} 缺朝镜头`);
  // 不得自称转身背对
  if (/turns her back|away from the camera|her back to the (lens|camera)/i.test(a.en)) fail.push(`${a.id} 疑似背对镜头`);
}

for (const [id, n] of ids) if (n > 1) fail.push(`id 重复 ${id} × ${n}`);

const all = actionsOf('vocal');
const mixed = actionsOf('vocal+dance');

console.log(`vocal 条数: ${ACTIONS_VOCAL.length} / actionsOf=${all.length} / countActions=${countActions('vocal')}`);
console.log(`最小分段数: ${minSeg}`);
console.log(`vocal+dance: ${mixed.length}`);
console.log(`必填项断言: ${fail.length === 0 ? 'ALL GREEN' : 'FAIL'}`);
if (fail.length) { console.log(fail.join('\n')); process.exit(1); }
if (ACTIONS_VOCAL.length < 36) { console.log('条数未达翻倍目标'); process.exit(1); }
if (all.length !== ACTIONS_VOCAL.length) { console.log('actionsOf 与库不一致'); process.exit(1); }
