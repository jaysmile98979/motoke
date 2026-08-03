// pages/route-detail/route-detail.js —— 路线详情逻辑（功能1核心）
const { callFunction } = require('../../utils/cloud.js');
const app = getApp();

// —— 推荐点详情前端本地缓存 ——
// key 带版本段：以后 detail 结构变了就 bump DETAIL_VERSION，旧缓存自然不命中。
const DETAIL_VERSION = 1;
function spotCacheKey(kind, name) {
  return 'spotDetail:v' + DETAIL_VERSION + ':' + (kind || 'scenery') + '_' + name;
}
function readSpotCache(kind, name) {
  try {
    const v = wx.getStorageSync(spotCacheKey(kind, name));
    return v && v.detail ? v.detail : null;
  } catch (e) { return null; }
}
function writeSpotCache(kind, name, detail) {
  try { wx.setStorageSync(spotCacheKey(kind, name), { detail, ts: Date.now() }); }
  catch (e) { /* 存满/异常忽略，下次重新生成 */ }
}
// 弹层封面 emoji（无真实图片，用类型区分）
const DETAIL_EMOJI = { scenery: '🏔️', food: '🍜', town: '🏘️', gas: '⛽' };
const FAVORITE_LIMIT = 20;

// 路线在地图上的配色
const ROUTE_COLORS = ['#e94560', '#3a9e6e', '#3a7bd5'];

// 两点球面距离（米）
function haversine(a, b) {
  const R = 6371000;
  const rad = Math.PI / 180;
  const dLat = (b.latitude - a.latitude) * rad;
  const dLng = (b.longitude - a.longitude) * rad;
  const s = Math.sin(dLat / 2) ** 2 +
    Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

function fmtKm(m) {
  return m >= 1000 ? (m / 1000).toFixed(1) + ' km' : Math.round(m) + ' m';
}

// 归一化停靠点类型：新契约 kind(scenery/food/town/gas) → 前端 type
function normType(p) {
  const k = p.kind || p.type;
  return k === 'food' ? 'food' : k === 'gas' ? 'gas' : k === 'town' ? 'town' : 'scenery';
}

// 构建“沿途经过型”停靠点：投影到路线上，按沿途先后排序，算出每段里程
// 返回：[{ name, desc, type, latitude, longitude, legText, approx }]
function buildWaypoints(route) {
  const points = route.points || [];
  if (!points.length) return [];

  // 预计算每个路线点到起点的累计里程
  const cum = [0];
  for (let i = 1; i < points.length; i++) {
    cum[i] = cum[i - 1] + haversine(points[i - 1], points[i]);
  }

  // 新契约用 waypoints；兼容老收藏快照的 scenery/food
  const src = (route.waypoints && route.waypoints.length)
    ? route.waypoints
    : [].concat(route.scenery || [], route.food || []);

  // approx 点（坐标退到所属区县中心的沿途点）也保留——前端卡片会标「大致位置」，
  // 不再因为坐标不精确就把整个推荐点藏掉。
  const raw = src
    .map((p) => Object.assign({ type: normType(p) }, p))
    .filter((p) => p.latitude && p.longitude);

  // 每个停靠点找最近的路线点，取其累计里程作为“沿途位置”
  raw.forEach((p) => {
    let best = Infinity;
    let at = 0;
    for (let i = 0; i < points.length; i++) {
      const d = haversine(p, points[i]);
      if (d < best) { best = d; at = i; }
    }
    p._mileage = cum[at];
  });

  // 按沿途位置排序，算相邻两站的里程差
  raw.sort((a, b) => a._mileage - b._mileage);
  let prev = 0;
  raw.forEach((p) => {
    p.legText = fmtKm(Math.max(0, p._mileage - prev));
    prev = p._mileage;
  });

  return raw;
}

// 构建“目的地体验型”停靠点：不投影，归到到达后玩乐段
function buildExperiences(route) {
  const src = (route.experiences && route.experiences.length)
    ? route.experiences
    : [];
  return src
    .map((p) => Object.assign({ type: normType(p) }, p))
    .filter((p) => p.latitude && p.longitude);
}

Page({
  data: {
    loading: true,
    loadingText: '正在规划路线并寻找沿途美景…',
    aiFallback: false,
    aiFallbackReason: '',
    center: { latitude: 39.9, longitude: 116.4 },
    scale: 12,
    polyline: [],
    markers: [],
    includePoints: [],
    routes: [],          // 全部候选路线
    activeRoute: 0,
    currentRoute: { aiComment: '', waypoints: [], experiences: [], events: [], stopCount: 0 },
    focusedMarkerId: null,  // 当前聚焦的地图点
    // —— 推荐点详情弹层 ——
    detailVisible: false,
    detailLoading: false,
    detail: null,           // spotDetail 返回的 detail
    detailTarget: null,     // 当前点 {name,kind,latitude,longitude} 供弹层内导航
    detailEmoji: '🏔️'      // 封面 emoji（按类型）
  },

  onLoad(query) {
    this.origin = {
      latitude: Number(query.originLat),
      longitude: Number(query.originLng)
    };
    this.destName = decodeURIComponent(query.dest || '');
    this.originName = decodeURIComponent(query.originName || '');
    this.destLoc = query.destLat
      ? { latitude: Number(query.destLat), longitude: Number(query.destLng) }
      : null;

    wx.setNavigationBarTitle({ title: this.destName || '骑行路线' });

    // 从收藏打开：直接用存下的完整快照渲染，不再重跑云函数
    if (query.mode === 'fav' && app.globalData.openingFav) {
      const snap = app.globalData.openingFav;
      app.globalData.openingFav = null;
      this.origin = snap.origin;
      this.originName = snap.originName || '';
      this.destName = snap.destName;
      wx.setNavigationBarTitle({ title: this.destName || '骑行路线' });
      this.routesRaw = [snap.route];
      this.setData({ routes: [snap.route], loading: false });
      this.selectRoute(0);
      return;
    }

    this.loadRoutes();
  },

  async loadRoutes() {
    this.setData({ loading: true });
    try {
      const res = await callFunction('planRoute', {
        origin: this.origin,
        originName: this.originName,
        destName: this.destName,
        destLoc: this.destLoc
      });

      if (!res || res.ok === false) {
        throw new Error((res && res.msg) || '规划失败');
      }
      if (!res.routes || res.routes.length === 0) {
        throw new Error('无可用路线');
      }
      this.routesRaw = res.routes;
      this.setData({ routes: res.routes, aiFallback: !!res.aiFallback, aiFallbackReason: res.aiFallbackReason || '', loading: false });
      this.selectRoute(0);
    } catch (err) {
      console.error(err);
      this.setData({ loading: false });
      wx.showModal({
        title: '规划失败',
        content: err.message || '没能规划出路线，可能是目的地无法识别，换个说法再试试',
        showCancel: false
      });
    }
  },

  onSwitchRoute(e) {
    this.selectRoute(Number(e.currentTarget.dataset.index));
  },

  // 切换/选中某条路线：画线、放 marker、生成沿途行程
  selectRoute(index) {
    const route = this.routesRaw[index];
    if (!route) return;

    // 路线折线
    const polyline = [{
      points: route.points,           // [{latitude, longitude}, ...]
      color: ROUTE_COLORS[index % ROUTE_COLORS.length],
      width: 7,
      arrowLine: true
    }];

    // 两类停靠点：沿途经过型(投影排序) + 目的地体验型(归到达段)
    const waypoints = buildWaypoints(route);
    const experiences = buildExperiences(route);
    this.waypoints = waypoints;
    this.experiences = experiences;

    const typeLabel = (t) => (t === 'food' ? '美食' : t === 'gas' ? '加油' : t === 'town' ? '古镇' : '风景');
    const markerColor = (t) => (t === 'food' ? '#e8862e' : t === 'gas' ? '#8a8a8a' : '#e94560');

    // marker：起点 + 沿途经过点(常显编号) + 目的地体验点(常显图标) + 终点
    // 编号与下方列表 ①②③ 一一对应；点列表某项会飞到对应 marker 并弹说明
    const markers = [];
    let mid = 0;
    const startId = mid++;
    markers.push({
      id: startId, latitude: this.origin.latitude, longitude: this.origin.longitude,
      width: 30, height: 30, callout: this.callout('🏁 起点', true)
    });
    // 记录每个列表项对应的 markerId，供点击联动
    const wpMarkerIds = [];
    const expMarkerIds = [];
    waypoints.forEach((p, i) => {
      const id = mid++;
      wpMarkerIds.push(id);
      markers.push({
        id, latitude: p.latitude, longitude: p.longitude,
        width: 24, height: 24,
        label: this.numLabel(i + 1, markerColor(p.type)),
        callout: this.callout(`${i + 1}. ${p.name}`)
      });
    });
    experiences.forEach((p) => {
      const id = mid++;
      expMarkerIds.push(id);
      markers.push({
        id, latitude: p.latitude, longitude: p.longitude,
        width: 24, height: 24,
        label: this.textLabel(typeLabel(p.type), markerColor(p.type)),
        callout: this.callout(`${typeLabel(p.type)} · ${p.name}`)
      });
    });
    const last = route.points[route.points.length - 1];
    markers.push({
      id: mid++, latitude: last.latitude, longitude: last.longitude,
      width: 30, height: 30, callout: this.callout('🎯 ' + (this.destName || '终点'), true)
    });
    this.wpMarkerIds = wpMarkerIds;
    this.expMarkerIds = expMarkerIds;

    // 视图用：沿途经过站（带序号 + 每段里程 + 对应 markerId）
    const waypointsView = waypoints.map((p, i) => ({
      no: i + 1, markerId: wpMarkerIds[i],
      name: p.name, desc: p.desc, type: p.type, typeLabel: typeLabel(p.type),
      legText: p.legText, latitude: p.latitude, longitude: p.longitude,
      detourKm: p.detourKm || 0, approx: !!p.approx
    }));
    // 视图用：目的地体验点（无序号，标注是否大致位置 + 对应 markerId）
    const experiencesView = experiences.map((p, i) => ({
      markerId: expMarkerIds[i],
      name: p.name, desc: p.desc, type: p.type, typeLabel: typeLabel(p.type),
      approx: !!p.approx, latitude: p.latitude, longitude: p.longitude
    }));

    this.setData({
      activeRoute: index,
      polyline,
      markers,
      includePoints: route.points.filter((_, i) => i % 10 === 0).concat([route.points[0], last]),
      currentRoute: {
        aiComment: route.aiComment || '',
        noRideWarning: route.noRideWarning || null,
        waypoints: waypointsView,
        experiences: experiencesView,
        events: route.events || [],
        stopCount: waypointsView.length + experiencesView.length
      }
    });
  },

  // callout：always=true 常显(起终点)，否则点击显示
  callout(text, always) {
    return { content: text, color: '#1d1d1f', fontSize: 12, borderRadius: 6,
      padding: 6, bgColor: '#ffffff', display: always ? 'ALWAYS' : 'BYCLICK' };
  },

  // 沿途点常显数字气泡（与列表序号对应）
  numLabel(n, color) {
    return { content: String(n), color: '#ffffff', fontSize: 12, anchorX: 0, anchorY: -1,
      borderRadius: 20, bgColor: color, padding: 4, textAlign: 'center' };
  },

  // 目的地体验点常显类型气泡（风景/美食）
  textLabel(text, color) {
    return { content: text, color: '#ffffff', fontSize: 11, anchorX: 0, anchorY: -1,
      borderRadius: 6, bgColor: color, padding: 4, textAlign: 'center' };
  },

  // 收藏：存下当前路线的完整快照，点开时秒开、内容不变
  onFavorite() {
    const route = this.routesRaw && this.routesRaw[this.data.activeRoute];
    if (!route) {
      wx.showToast({ title: '路线还没加载完成', icon: 'none' });
      return;
    }
    let list = [];
    try { list = wx.getStorageSync('favorites') || []; } catch (e) { list = []; }
    if (!Array.isArray(list)) list = [];
    if (list.some((x) => x && x.destName === this.destName && x.route && x.route.title === route.title)) {
      wx.showToast({ title: '已在收藏中', icon: 'none' });
      return;
    }
    const next = [{
      id: Date.now(),
      destName: this.destName,
      originName: this.originName || '',
      // 展示用摘要
      title: route.title,
      distance: route.distance,
      duration: route.duration,
      stopCount: (route.waypoints || []).length + (route.experiences || []).length,
      // 完整快照
      origin: this.origin,
      route
    }].concat(list).slice(0, FAVORITE_LIMIT);
    try {
      wx.setStorageSync('favorites', next);
      wx.showToast({ title: '已收藏', icon: 'success' });
    } catch (e) {
      wx.showModal({
        title: '收藏失败',
        content: '本地收藏空间不足，请先删除一些旧收藏后再试。',
        showCancel: false
      });
    }
  },

  // 从当前路线生成游记
  onWriteTravelogue() {
    const route = this.routesRaw && this.routesRaw[this.data.activeRoute];
    if (!route) return;
    app.globalData.travelogueSource = {
      destName: this.destName,
      originName: this.originName || '',
      routeBrief: {
        distance: route.distance || '',
        duration: route.duration || '',
        waypoints: (route.waypoints || []).map((w) => ({ name: w.name, desc: w.desc || '' })),
        aiComment: route.aiComment || ''
      }
    };
    wx.navigateTo({ url: '/pages/travelogue-create/travelogue-create' });
  },

  // 点沿途站卡片：地图飞到该点 + 打开种草详情弹层
  onFocusStop(e) {
    const s = this.data.currentRoute.waypoints[Number(e.currentTarget.dataset.index)];
    this.openDetailFor(s);
  },
  // 点体验点卡片：地图飞到该点 + 打开种草详情弹层
  onFocusExp(e) {
    const s = this.data.currentRoute.experiences[Number(e.currentTarget.dataset.index)];
    this.openDetailFor(s);
  },

  // 打开某个推荐点的详情弹层：先飞地图，再查本地缓存，命中直接渲染，否则调 spotDetail
  openDetailFor(s) {
    if (!s || !s.name) return;
    this.focusOn(s);
    const kind = s.type || 'scenery';
    // 加油站是纯工具信息，不做种草详情，只飞地图
    if (kind === 'gas') return;
    const target = { name: s.name, kind, latitude: s.latitude, longitude: s.longitude };
    const emoji = DETAIL_EMOJI[kind] || '🏔️';

    const cached = readSpotCache(kind, s.name);
    if (cached) {
      this.setData({ detailVisible: true, detailLoading: false, detail: cached, detailTarget: target, detailEmoji: emoji });
      return;
    }
    this.setData({ detailVisible: true, detailLoading: true, detail: null, detailTarget: target, detailEmoji: emoji });
    callFunction('spotDetail', {
      name: s.name, kind, desc: s.desc || '',
      destName: this.destName, originName: this.originName
    }).then((res) => {
      const detail = res.detail;
      writeSpotCache(kind, s.name, detail);
      this.setData({ detailLoading: false, detail });
    }).catch(() => {
      // AI 失败/网络失败：降级，用原 desc 当介绍，仍可导航
      this.setData({
        detailLoading: false,
        detail: {
          title: s.name, slogan: '', highlights: [], stayTime: '', bestTime: '', tips: '',
          intro: s.desc || '暂时没拿到更详细的介绍，可直接导航过去看看。'
        }
      });
    });
  },

  // 关闭详情弹层
  closeDetail() {
    this.setData({ detailVisible: false });
  },

  // 弹层内「导航过去」
  onNavDetail() {
    const t = this.data.detailTarget;
    if (!t || !t.latitude) return;
    wx.openLocation({ latitude: t.latitude, longitude: t.longitude, name: t.name, scale: 14 });
  },
  // 把地图中心移到某停靠点，并显示其 marker 气泡
  focusOn(s) {
    if (!s || !s.latitude) return;
    this.setData({
      center: { latitude: s.latitude, longitude: s.longitude },
      scale: 13
    });
    if (s.markerId != null) {
      if (!this.mapCtx) this.mapCtx = wx.createMapContext('routeMap', this);
      // 触发该 marker 的 callout（部分基础库支持）
      this.mapCtx.moveToLocation && this.mapCtx.moveToLocation({
        latitude: s.latitude, longitude: s.longitude
      });
    }
  },

  // 导航到某个沿途经过站（走走停停：一段一段导过去）
  onNavStop(e) {
    const s = this.data.currentRoute.waypoints[Number(e.currentTarget.dataset.index)];
    if (!s) return;
    wx.openLocation({
      latitude: s.latitude,
      longitude: s.longitude,
      name: s.name,
      scale: 14
    });
  },

  // 导航到某个目的地体验点
  onNavExp(e) {
    const s = this.data.currentRoute.experiences[Number(e.currentTarget.dataset.index)];
    if (!s) return;
    wx.openLocation({
      latitude: s.latitude,
      longitude: s.longitude,
      name: s.name,
      scale: 14
    });
  },

  // 导航到终点
  onNavDest() {
    const route = this.routesRaw[this.data.activeRoute];
    const last = route.points[route.points.length - 1];
    wx.openLocation({
      latitude: last.latitude,
      longitude: last.longitude,
      name: this.destName || '终点',
      scale: 14
    });
  }
});
