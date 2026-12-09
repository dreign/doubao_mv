import { planStageBeats, planStageProps } from '../src/stagecanvas';

const n = 10;
const seed = 123456789;
const b = planStageBeats(n, seed, 'vocal', true, true);
const acts = b.map((x) => x.act?.id || '-');
const props = b.map((x) => x.prop?.id || '-');
console.log('每镜都有动作:', acts.every((a) => a !== '-'));
console.log('每镜都有道具:', props.every((p) => p !== '-'));
const adjAct = acts.some((a, i) => i > 0 && a === acts[i - 1]);
const adjProp = props.some((p, i) => i > 0 && p === props[i - 1]);
console.log('相邻撞动作:', adjAct, '相邻撞道具:', adjProp);
console.log('动作:', acts.join(' | '));
console.log('道具:', props.join(' | '));

const off = planStageBeats(n, seed, 'vocal', false, false);
console.log('全关为空:', off.every((x) => !x.act && !x.prop));
const onlyAct = planStageBeats(n, seed, 'vocal', true, false);
console.log('只动作:', onlyAct.every((x) => x.act && !x.prop));
const onlyProp = planStageBeats(n, seed, 'vocal', false, true);
console.log('只道具:', onlyProp.every((x) => !x.act && x.prop));

// 道具池轮转：20 件池，30 镜内前 20 镜不重复
const p30 = planStageProps(30, seed);
const first20 = p30.slice(0, 20).map((p) => p?.id);
console.log('前20镜道具互不相同:', new Set(first20).size === 20);

if (!acts.every((a) => a !== '-') || !props.every((p) => p !== '-') || adjAct || adjProp) {
  console.log('FAIL'); process.exit(1);
}
console.log('ALL GREEN');
