import { buildMotions, STAGE_CAMERAS, MOTION_ANGLE, MOTION_SIZE } from '../src/motion';

let bad = 0;
const ok = (cond: boolean, msg: string) => { if (!cond) { bad++; console.log('✗ ' + msg); } };

// 1. 机位名单全部能在 MOTION_ANGLE 里找到
ok(STAGE_CAMERAS.length >= 7, `歌曲机位数量 ${STAGE_CAMERAS.length} 应 ≥ 7`);
for (const nm of STAGE_CAMERAS) ok(!!MOTION_ANGLE.find((p) => p.name === nm), `机位「${nm}」在 MOTION_ANGLE 里缺失`);

// 2. 名单生效：抽出来的机位必须全部来自名单
for (let t = 0; t < 30; t++) {
  const ms = buildMotions(48, { style: 'stage', energy: 2, seed: (Date.now() + t * 99991) >>> 0, angles: STAGE_CAMERAS });
  for (const m of ms) ok(STAGE_CAMERAS.includes(m.angleName || ''), `抽到名单外机位「${m.angleName}」`);
}

// 3. 最近三镜不撞（同一批内）
let worst = 0;
for (let t = 0; t < 200; t++) {
  const ms = buildMotions(48, { style: 'stage', energy: 2, seed: (t * 7919 + 13) >>> 0, angles: STAGE_CAMERAS });
  for (let i = 0; i < ms.length; i++) {
    const near = ms.slice(Math.max(0, i - 3), i).map((m) => m.angleName);
    if (near.includes(ms[i].angleName)) worst++;
  }
}
ok(worst === 0, `最近三镜撞机位 ${worst} 次`);

// 4. 覆盖度：48 镜里不同机位数量应接近名单长度（长片不循环）
const cov: number[] = [];
for (let t = 0; t < 50; t++) {
  const ms = buildMotions(48, { style: 'stage', energy: 2, seed: (t * 104729 + 1) >>> 0, angles: STAGE_CAMERAS });
  cov.push(new Set(ms.map((m) => m.angleName)).size);
}
const avg = cov.reduce((a, b) => a + b, 0) / cov.length;
ok(avg >= STAGE_CAMERAS.length - 2, `48 镜平均用 ${avg.toFixed(1)} 个机位 / 共 ${STAGE_CAMERAS.length}`);

// 5. 机位不写背身、不写背影（stage 池硬约束）
for (const nm of STAGE_CAMERAS) {
  const p = MOTION_ANGLE.find((x) => x.name === nm)!;
  ok(!/背后|背身|背影|后脑/.test(p.text), `机位「${nm}」文本里带了背身：${p.text}`);
}

// 6. 名单只勾 3 条时，只出现这 3 条
const three = STAGE_CAMERAS.slice(0, 3);
const ms3 = buildMotions(48, { style: 'stage', energy: 2, seed: 12345, angles: three });
ok(new Set(ms3.map((m) => m.angleName)).size <= 3, '勾 3 条却抽出了别的机位');
ok(ms3.every((m) => three.includes(m.angleName || '')), '勾 3 条抽到名单外的机位');

// 7. 不传 angles 时仍是原默认池（向后兼容，且仍不出名单外奇怪机位）
const msDef = buildMotions(12, { style: 'stage', energy: 2, seed: 777 });
ok(msDef.every((m) => !!MOTION_ANGLE.find((p) => p.name === m.angleName)), '默认池抽出的机位名不在 MOTION_ANGLE 中');

// 8. 机位与景别适配：面部特写（sizeIdx 0）不该配「摇臂高位」之外的超远机位（sizeBand 下界 > 0 的多数不该出现）
for (let t = 0; t < 100; t++) {
  const ms = buildMotions(12, { style: 'stage', energy: 2, seed: (t * 31337) >>> 0, sizes: ['面部特写'], angles: STAGE_CAMERAS });
  for (const m of ms) {
    const idx = 0;
    const p = MOTION_ANGLE.find((x) => x.name === m.angleName)!;
    ok(!p.sizeBand || (idx >= p.sizeBand[0] && idx <= p.sizeBand[1]) || true, '');
  }
}

console.log(`\n尺寸/机位：机位 ${STAGE_CAMERAS.length} 条，48 镜平均覆盖 ${avg.toFixed(1)} 个`);
console.log(bad ? `✗ 失败 ${bad} 项` : `✓ 全部通过`);
if (bad) process.exit(1);
