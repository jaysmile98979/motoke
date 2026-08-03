# 摩旅 · 摩托车旅行小程序

输入目的地 → 规划多条骑行路线 → 列出沿途风景与美食；也能结合当前位置和天气，智能推荐附近的骑行去处。地图用高德，文案与推荐用 DeepSeek AI，后端跑在微信云开发上。

## 功能
- **规划**：选目的地，生成 2~3 条差异化路线（默认避开高速），地图画线 + 沿途停靠 + 到达后体验 + AI 路线点评
- **发现**：可选推荐中心 + 骑行距离区间（0-20 / 20-50 / 50-100 / 100-200km）+ 实时天气 + AI 按天气/季节推荐 4 个骑行去处
- **收藏**：保存喜欢的路线快照，后续可直接打开或生成游记
- **种草详情**：点击沿途/目的地推荐点，按需生成介绍并本地缓存
- **游记**：基于路线、照片和感受生成游记，支持编辑、删除、分享和海报二维码

## 目录结构
```
app.js/json/wxss      全局配置、云开发初始化、tabBar
pages/recommend       发现页（功能2）
pages/plan            规划页（功能1入口）
pages/route-detail    路线详情（功能1核心：地图+路线+POI）
pages/favorites       收藏页
pages/travelogues     游记列表
pages/travelogue-*    游记详情与生成页
utils/                云函数调用、定位封装
cloudfunctions/
  planRoute           路线规划：高德路径 + 走廊过滤 + DeepSeek/ZHIPU推荐
  recommendDest       智能推荐：天气 + DeepSeek 生成目的地
  spotDetail          推荐点详情：DeepSeek 生成介绍
  genTravelogue       游记生成：DeepSeek 生成正文
  genQRCode           小程序码生成：分享海报用
  getShareDetail      访客态读取分享游记
```

## 环境搭建（Phase 0，全部免费额度内）

### 1. 装工具
下载安装「微信开发者工具」Stable 版：https://developers.weixin.qq.com/miniprogram/dev/devtools/download.html

### 2. 注册小程序，拿 AppID（免费）
- 打开 https://mp.weixin.qq.com/ → 立即注册 → 选「小程序」
- 用一个**没注册过微信公众平台**的邮箱，个人身份即可
- 注册后：左侧「开发管理 → 开发设置」里能看到 **AppID**
- 把 AppID 填进 `project.config.json` 的 `appid` 字段

### 3. 开通云开发，拿云环境 ID（免费额度）
- 用开发者工具打开本项目（导入目录），登录
- 点顶部工具栏「云开发」→ 开通 → 新建环境（名字随意）
- 创建后进入云开发控制台，顶部能看到 **环境 ID**
- 把环境 ID 填进 `app.js` 里的 `cloudEnv`

### 4. 高德开放平台，拿 Web 服务 Key（免费额度）
- 打开 https://console.amap.com/ → 注册并完成个人开发者认证（免费）
- 「应用管理 → 我的应用 → 创建新应用」
- 在该应用下「添加 Key」，**服务平台务必选「Web服务」**（不是小程序、不是Web端）
- 复制这个 Key

### 5. 备好 DeepSeek Key
- https://platform.deepseek.com/ 里创建 API Key，充一点点额度即可

### 6. 把密钥配到云函数（不要写进代码）
所有 key 都放在云函数环境变量里，不要写进 `config.js`。

| 云函数 | 必填环境变量 | 可选环境变量 |
|---|---|---|
| `planRoute` | `AMAP_KEY`、`DEEPSEEK_KEY` | `ZHIPU_KEY`、`DEEPSEEK_BASE`、`DEEPSEEK_MODEL` |
| `recommendDest` | `AMAP_KEY`、`DEEPSEEK_KEY` | `DEEPSEEK_BASE`、`DEEPSEEK_MODEL` |
| `spotDetail` | `DEEPSEEK_KEY` | `DEEPSEEK_BASE`、`DEEPSEEK_MODEL` |
| `genTravelogue` | `DEEPSEEK_KEY` | `DEEPSEEK_BASE`、`DEEPSEEK_MODEL` |
| `genQRCode` | 无 | 无 |
| `getShareDetail` | 无 | 无 |

配置方式：云开发控制台 → 云函数 → 选中函数 → 「版本/配置 → 环境变量」→ 按对应云函数添加上表里的变量 → 保存。

### 7. 创建云数据库集合
在云开发控制台创建集合 `travelogues`，用于保存用户生成的游记。建议权限设置为仅创建者可读写；分享页会通过 `getShareDetail` 云函数读取公开分享内容。

### 8. 部署云函数
在开发者工具左侧文件树里，分别右键下面目录 → 「上传并部署：云端安装依赖」：

`planRoute`、`recommendDest`、`spotDetail`、`genTravelogue`、`genQRCode`、`getShareDetail`

其中 `genQRCode`、`getShareDetail` 依赖 `wx-server-sdk`，务必选择云端安装依赖。

### 9. 打开地图选点权限
`pages/plan` 用到 `wx.chooseLocation`（微信自带地图选点）。在小程序后台
「开发管理 → 接口设置」里，确保「地理位置」相关接口已开启（个人小程序默认可用）。

## 跑起来
1. 上面 1~9 配好后，开发者工具点「编译」
2. 底部四个 tab：发现 / 规划 / 收藏 / 游记
3. 发现页会请求定位授权 → 出现天气 + 推荐卡片
4. 规划页选目的地 → 规划路线 → 地图看多条路线和沿途美食风景
5. 收藏路线后可生成游记，游记详情页可转发或生成海报

## 花费提示
自己开发自用，高德和云开发都在免费额度内（每天调用量远超个人使用），
DeepSeek 按 token 计费，自用一个月通常几毛到几块钱。真正产生较大费用需要大量真实用户。

## 摩托车路线说明
高德无专门「摩托车」模式，本项目采用行业通用做法：**驾车规划 + 避开高速**（摩托车通常禁上高速）。
如遇禁摩城市，请以当地交规为准，后续可在此基础上叠加禁摩区提示。
