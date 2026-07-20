// 纯逻辑单测：node 内置 assert，零依赖。运行: node cloudfunctions/planRoute/test/geo.test.js
const assert = require('assert');
const { haversineKm, distanceToRouteKm, classifyDetour, filterAndGradeWaypoints, planTier, mapLimit } = require('../geo.js');

const pending = [];
function run(name, fn) {
  try {
    const r = fn();
    if (r && typeof r.then === 'function') {
      pending.push(r.then(() => console.log('PASS ' + name),
        (e) => { console.error('FAIL ' + name + ': ' + e.message); process.exitCode = 1; }));
    } else {
      console.log('PASS ' + name);
    }
  } catch (e) {
    console.error('FAIL ' + name + ': ' + e.message);
    process.exitCode = 1;
  }
}

// 1. haversineKm：北京→上海约 1067km，误差 ±40km
run('haversineKm 北京-上海约1067km', () => {
  const km = haversineKm({ latitude: 39.9, longitude: 116.4 }, { latitude: 31.2, longitude: 121.5 });
  assert.ok(Math.abs(km - 1067) < 40, '实际 ' + km);
});

// 2. haversineKm：同点为 0
run('haversineKm 同点为0', () => {
  const p = { latitude: 30, longitude: 120 };
  assert.ok(haversineKm(p, p) < 1e-6);
});

// 3. distanceToRouteKm：点落在路线顶点上 ≈ 0
run('distanceToRouteKm 点在路线上约0', () => {
  const route = [{ latitude: 30, longitude: 120 }, { latitude: 31, longitude: 121 }, { latitude: 32, longitude: 122 }];
  assert.ok(distanceToRouteKm({ latitude: 31, longitude: 121 }, route) < 1e-6);
});

// 4. distanceToRouteKm：取最近顶点（约 5.5km，介于 3~8）
run('distanceToRouteKm 取最近顶点', () => {
  const route = [{ latitude: 30, longitude: 120 }, { latitude: 31, longitude: 121 }];
  const d = distanceToRouteKm({ latitude: 31.05, longitude: 121 }, route);
  assert.ok(d > 3 && d < 8, '实际 ' + d);
});

// 5. distanceToRouteKm：空路线 = Infinity
run('distanceToRouteKm 空路线', () => {
  assert.strictEqual(distanceToRouteKm({ latitude: 30, longitude: 120 }, []), Infinity);
});

// 6. classifyDetour：8 / 50 边界
run('classifyDetour 边界 8/50', () => {
  assert.strictEqual(classifyDetour(0), 'onroute');
  assert.strictEqual(classifyDetour(8), 'onroute');
  assert.strictEqual(classifyDetour(8.1), 'detour');
  assert.strictEqual(classifyDetour(50), 'detour');
  assert.strictEqual(classifyDetour(50.1), 'toofar');
});

// 7. filterAndGradeWaypoints：onroute 保留，detourKm=0
run('grade onroute 保留', () => {
  const route = [{ latitude: 30, longitude: 120 }, { latitude: 31, longitude: 121 }];
  const out = filterAndGradeWaypoints([{ name: 'A', latitude: 30, longitude: 120, mustSee: false }], route);
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].detourKm, 0);
});

// 8. filterAndGradeWaypoints：detour 非 mustSee 剔除（约 20km）
run('grade detour 非mustSee剔除', () => {
  const route = [{ latitude: 30, longitude: 120 }];
  const out = filterAndGradeWaypoints([{ name: 'B', latitude: 30.18, longitude: 120, mustSee: false }], route);
  assert.strictEqual(out.length, 0);
});

// 9. filterAndGradeWaypoints：detour + mustSee 保留并标 detourKm（约 20km）
run('grade detour mustSee保留标注', () => {
  const route = [{ latitude: 30, longitude: 120 }];
  const out = filterAndGradeWaypoints([{ name: 'C', latitude: 30.18, longitude: 120, mustSee: true }], route);
  assert.strictEqual(out.length, 1);
  assert.ok(out[0].detourKm >= 15 && out[0].detourKm <= 25, '实际 ' + out[0].detourKm);
});

// 10. filterAndGradeWaypoints：toofar 剔除（约 111km）
run('grade toofar剔除', () => {
  const route = [{ latitude: 30, longitude: 120 }];
  const out = filterAndGradeWaypoints([{ name: 'D', latitude: 31, longitude: 120, mustSee: true }], route);
  assert.strictEqual(out.length, 0);
});

// 11. filterAndGradeWaypoints：坐标缺��剔除
run('grade 坐标缺失剔除', () => {
  const route = [{ latitude: 30, longitude: 120 }];
  const out = filterAndGradeWaypoints([{ name: 'E', mustSee: true }], route);
  assert.strictEqual(out.length, 0);
});

// ============ 里程自适应：planTier + 参数化阈值 ============

// 12. planTier：短途（<600km）保持现状 7采样/8点/8km/50km
run('planTier 短途现状', () => {
  const t = planTier(300000); // 距离单位为米
  assert.strictEqual(t.corridorSamples, 7);
  assert.strictEqual(t.waypointLimit, 8);
  assert.strictEqual(t.onrouteKm, 8);
  assert.strictEqual(t.detourMaxKm, 50);
  assert.strictEqual(t.useGuide, true, '短途应调联网攻略');
  assert.strictEqual(t.coverEachCounty, true, '短途应强制每个途经县尽量推一个点');
});

// 13. planTier：中途（600~1500km）放大
run('planTier 中途放大', () => {
  const t = planTier(1000000); // 1000km
  assert.strictEqual(t.waypointLimit, 12);
  assert.strictEqual(t.onrouteKm, 15);
  assert.strictEqual(t.detourMaxKm, 100);
  assert.ok(t.corridorSamples > 7, '采样应随里程放大, 实际 ' + t.corridorSamples);
  assert.strictEqual(t.useGuide, false, '中长途跳过联网攻略，省时给AI正文');
  assert.strictEqual(t.coverEachCounty, true, '中途途经县不多，仍强制每县尽量一个');
});

// 14. planTier：长途（>1500km，如新疆）最大档，采样封顶 20（降密度省时防限流）
run('planTier 长途最大档', () => {
  const t = planTier(3500000); // 3500km
  assert.strictEqual(t.waypointLimit, 20);
  assert.strictEqual(t.onrouteKm, 30);
  assert.strictEqual(t.detourMaxKm, 200);
  assert.ok(t.corridorSamples <= 20, '采样上限20(长途降密度省时防限流), 实际 ' + t.corridorSamples);
  assert.ok(t.corridorSamples >= 15, '长途采样应较大, 实际 ' + t.corridorSamples);
  assert.strictEqual(t.useGuide, false, '长途跳过联网攻略，省时给AI正文');
  assert.strictEqual(t.coverEachCounty, false, '长途途经县多，只挑重点不强制每县');
});

// 15. classifyDetour：可传自定义阈值（长途 30/200）
run('classifyDetour 自定义阈值', () => {
  assert.strictEqual(classifyDetour(20, 30, 200), 'onroute');
  assert.strictEqual(classifyDetour(30, 30, 200), 'onroute');
  assert.strictEqual(classifyDetour(30.1, 30, 200), 'detour');
  assert.strictEqual(classifyDetour(200, 30, 200), 'detour');
  assert.strictEqual(classifyDetour(200.1, 30, 200), 'toofar');
});

// 16. classifyDetour：不传阈值时默认 8/50（向后兼容）
run('classifyDetour 默认兼容', () => {
  assert.strictEqual(classifyDetour(8), 'onroute');
  assert.strictEqual(classifyDetour(8.1), 'detour');
  assert.strictEqual(classifyDetour(50.1), 'toofar');
});

// 17. filterAndGradeWaypoints：传长途阈值时，20km 非mustSee 也算顺路保留
run('grade 长途阈值放宽保留', () => {
  const route = [{ latitude: 30, longitude: 120 }];
  // 约20km，短途会被剔（detour非mustSee），长途30km阈值内算onroute
  const out = filterAndGradeWaypoints([{ name: 'F', latitude: 30.18, longitude: 120, mustSee: false }], route, 30, 200);
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].detourKm, 0, 'onroute 应为0');
});

// 18. filterAndGradeWaypoints：传长途阈值时，111km mustSee 仍保留并标注
run('grade 长途阈值111km保留', () => {
  const route = [{ latitude: 30, longitude: 120 }];
  const out = filterAndGradeWaypoints([{ name: 'G', latitude: 31, longitude: 120, mustSee: true }], route, 30, 200);
  assert.strictEqual(out.length, 1);
  assert.ok(out[0].detourKm >= 105 && out[0].detourKm <= 118, '实际 ' + out[0].detourKm);
});

// 19. filterAndGradeWaypoints：不传阈值时默认 8/50（向后兼容）
run('grade 默认阈值兼容', () => {
  const route = [{ latitude: 30, longitude: 120 }];
  const out = filterAndGradeWaypoints([{ name: 'H', latitude: 30.18, longitude: 120, mustSee: false }], route);
  assert.strictEqual(out.length, 0, '默认8km阈值下20km应被剔');
});

// ============ mapLimit：分批并发（防高德 QPS 限流）============

// 20. mapLimit：结果按原顺序返回
run('mapLimit 顺序与结果', async () => {
  const items = [1, 2, 3, 4, 5, 6, 7];
  const out = await mapLimit(items, 3, async (n) => n * 10);
  assert.deepStrictEqual(out, [10, 20, 30, 40, 50, 60, 70]);
});

// 21. mapLimit：峰值并发不超过 limit
run('mapLimit 并发不超限', async () => {
  let cur = 0, peak = 0;
  const items = [1, 2, 3, 4, 5, 6, 7, 8, 9];
  await mapLimit(items, 3, async () => {
    cur++; peak = Math.max(peak, cur);
    await new Promise((r) => setTimeout(r, 10));
    cur--;
    return 1;
  });
  assert.ok(peak <= 3, '峰值并发应≤3, 实际 ' + peak);
});

// 22. mapLimit：空数组返回空
run('mapLimit 空数组', async () => {
  assert.strictEqual((await mapLimit([], 3, async (x) => x)).length, 0);
});

// 23. mapLimit：limit 大于长度也正常
run('mapLimit 大limit', async () => {
  const out = await mapLimit([1, 2], 10, async (n) => n + 1);
  assert.deepStrictEqual(out, [2, 3]);
});

// 等所有 async 用例完成
Promise.all(pending).then(() => {
  console.log('EXIT=' + (process.exitCode || 0));
});
