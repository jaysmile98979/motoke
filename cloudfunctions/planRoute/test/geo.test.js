// 纯逻辑单测：node 内置 assert，零依赖。运行: node cloudfunctions/planRoute/test/geo.test.js
const assert = require('assert');
const { haversineKm, distanceToRouteKm, classifyDetour, filterAndGradeWaypoints } = require('../geo.js');

function run(name, fn) {
  try { fn(); console.log('PASS ' + name); }
  catch (e) { console.error('FAIL ' + name + ': ' + e.message); process.exitCode = 1; }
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

// 11. filterAndGradeWaypoints：坐标缺失剔除
run('grade 坐标缺失剔除', () => {
  const route = [{ latitude: 30, longitude: 120 }];
  const out = filterAndGradeWaypoints([{ name: 'E', mustSee: true }], route);
  assert.strictEqual(out.length, 0);
});
