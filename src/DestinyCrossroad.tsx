// @ts-nocheck
/**
 * 命运十字街 · Destiny Crossroad  —— v2「模拟人生 · 都市版」
 * ---------------------------------------------------------------------------
 * v2 重构要点：
 *  1. 街区扩大：5×5 网格城市（约 240m × 240m，旧版约 3 倍），北部 CBD 摩天楼群、
 *     南部独栋住宅区、中央广场 + 公园 + 商业街，配合车流与市民 AI。
 *  2. 写实 3D：PBR 材质 + 天空 IBL 环境光照 + ACES 色调映射 + 动态昼夜（每年 = 一天）
 *     + 柔和阴影；角色改为「模拟人生」式写实比例 + 头顶 Plumbob 情绪水晶。
 *  3. 极简 UI：只保留 左下角市民卡 / 顶部时间胶囊 / 右上角图标菜单 / 小地图，
 *     其余信息全部收纳进抽屉面板；事件日志改为自动消失的 Toast。
 *  4. 联网预留：玩家档案 (PlayerProfile = 外观 + 性格 + 人生规划) 全部可序列化；
 *     内置 NetworkAdapter（当前使用 BroadcastChannel，可在同一浏览器多开标签页互相看见），
 *     未来只需替换为 WebSocket 实现即可接入真实服务器。
 * ---------------------------------------------------------------------------
 */
import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import * as THREE from 'three';
import { LANGUAGES, REGIONS, QUICK_PHRASES, I18N, RANDOM_NAMES, detectLang, resolveChatDisplay, trEntity } from './i18n';
import { createSupabaseRoomAdapter, isSupabaseConfigured } from './services/supabaseNet';

// ============================================================================
// 0. 通用工具
// ============================================================================

// 可复现随机数（城市布局对所有联网玩家保持一致）
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };
const fmt = (n) => Math.floor(n).toLocaleString();
const uid = () => Math.random().toString(36).slice(2, 10);

function srgb(tex) {
  if ('colorSpace' in tex && THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const storage = {
  load(key, fallback) {
    try { const v = window.localStorage.getItem(key); return v ? JSON.parse(v) : fallback; } catch (e) { return fallback; }
  },
  save(key, value) {
    try { window.localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* 沙箱环境下忽略 */ }
  },
};

// 轻量 SVG 图标
const createIcon = (d) => ({ className = 'w-4 h-4' }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d={d} />
  </svg>
);
const IconPlay = createIcon('M6 4l14 8-14 8V4z');
const IconPause = createIcon('M7 4h3v16H7z M14 4h3v16h-3z');
const IconFast = createIcon('M3 5l8 7-8 7V5z M12 5l8 7-8 7V5z');
const IconSkip = createIcon('M5 5l10 7-10 7V5z M19 5v14');
const IconMap = createIcon('M9 4L3 6v14l6-2 6 2 6-2V4l-6 2-6-2z M9 4v14 M15 6v14');
const IconUser = createIcon('M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M4 21a8 8 0 0 1 16 0');
const IconShirt = createIcon('M20.4 3.5L16 2a4 4 0 0 1-8 0L3.6 3.5a2 2 0 0 0-1.3 2.2l.6 3.5a1 1 0 0 0 1 .8H6v10a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V10h2.2a1 1 0 0 0 1-.8l.6-3.5a2 2 0 0 0-1.4-2.2z');
const IconGlobe = createIcon('M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z M2 12h20 M12 2a15 15 0 0 1 0 20 M12 2a15 15 0 0 0 0 20');
const IconCog = createIcon('M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z');
const IconX = createIcon('M18 6L6 18 M6 6l12 12');
const IconCoffee = createIcon('M17 8h1a4 4 0 1 1 0 8h-1 M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V8z M6 2v3 M10 2v3 M14 2v3');

// ============================================================================
// 1. 游戏配置（全服同步 90 秒 3 阶段世界时钟 + 数值设计）
// ============================================================================
const WORLD_EPOCH_MS = Date.UTC(2026, 0, 1, 0, 0, 0);
const TURN_DURATION_SEC = 90;       // 90秒 = 游戏内 1 年 / 完整昼夜周期
const PHASE_DAY_END = 50;           // 0s ~ 50s：白昼黄金期 (50s)
const PHASE_DUSK_END = 75;          // 50s ~ 75s：黄昏收尾期 (25s)
const TRADE_LOCK_REMAINING = 5;     // 85s ~ 90s：最后 5 秒锁定高风险交易

function getWorldClockState(nowMs, offsetMs = 0) {
  const totalSec = Math.max(0, (nowMs + offsetMs - WORLD_EPOCH_MS) / 1000);
  const cycleIdx = Math.floor(totalSec / TURN_DURATION_SEC);
  const elapsed = totalSec % TURN_DURATION_SEC;
  const remaining = Math.max(0, TURN_DURATION_SEC - elapsed);
  const phase = elapsed < PHASE_DAY_END ? 'day' : elapsed < PHASE_DUSK_END ? 'dusk' : 'night';
  const isTradeLocked = remaining <= TRADE_LOCK_REMAINING;
  const worldYear = 2046 + (cycleIdx % 200);
  return { cycleIdx, elapsed, remaining, phase, isTradeLocked, worldYear };
}

const AVATAR_SKINS_CONFIG = [
  { id: 'skin_default', name: '都市卫衣', cost: 0, rarity: 'COMMON', desc: '十字街最常见的连帽卫衣 + 牛仔裤。', bonusText: '无属性加成', primaryColor: '#0ea5e9', emissiveColor: '#0891b2' },
  { id: 'skin_samurai', name: '赛博武士', cost: 120, rarity: 'RARE', desc: '黑金装甲、赤红面罩与斗笠，背负双刀。', bonusText: '初始体魄 +5', primaryColor: '#1e1b4b', emissiveColor: '#ef4444', statBonus: { PHY: 5 } },
  { id: 'skin_astronaut', name: '星际宇航员', cost: 150, rarity: 'RARE', desc: '白色宇航服 + 镀金面罩头盔 + 推进背包。', bonusText: '初始心智 +5', primaryColor: '#f1f5f9', emissiveColor: '#38bdf8', statBonus: { INT: 5 } },
  { id: 'skin_mecha_neko', name: '机甲猫耳', cost: 180, rarity: 'EPIC', desc: '粉紫涂装，发光机械猫耳与霓虹猫尾。', bonusText: '初始魅力 +8', primaryColor: '#d946ef', emissiveColor: '#f43f5e', statBonus: { CHA: 8 } },
  { id: 'skin_gold_tycoon', name: '纯金财阀', cost: 260, rarity: 'LEGENDARY', desc: '流光纯金礼服，头顶钻石皇冠。', bonusText: '初始财商 +8，零花钱 +¥5,000', primaryColor: '#facc15', emissiveColor: '#eab308', statBonus: { FIN: 8, CASH: 5000 } },
];

const FOOTSTEP_VFX_CONFIG = [
  { id: 'vfx_none', name: '无特效', cost: 0, rarity: 'COMMON', desc: '只有一圈淡淡的定位光环。', color: '#7dd3fc' },
  { id: 'vfx_cyber_grid', name: '脉冲波纹', cost: 80, rarity: 'RARE', desc: '每一步在地面荡开青色脉冲波纹。', color: '#22d3ee' },
  { id: 'vfx_gold_coins', name: '步步生金', cost: 120, rarity: 'EPIC', desc: '脚下不断蹦出金色光点。', color: '#facc15' },
  { id: 'vfx_sakura_glitch', name: '数据樱花', cost: 160, rarity: 'EPIC', desc: '粉色花瓣在身后缓缓飘落。', color: '#f9a8d4' },
  { id: 'vfx_hellfire', name: '修罗业火', cost: 220, rarity: 'LEGENDARY', desc: '脚踏赤红业火，火星升腾。', color: '#f43f5e' },
];

const TRAITS_CONFIG = [
  { id: 'T01', name: '天降紫微星', desc: '心智+35，魅力+25，创业成功率+20%', rarity: 'EPIC', cost: 8, stats: { INT: 35, CHA: 25 } },
  { id: 'T02', name: '拆迁户独苗', desc: '开局 ¥120,000，财商+10，买房85折', rarity: 'EPIC', cost: 7, stats: { FIN: 10, CASH: 120000 } },
  { id: 'T03', name: '华尔街之狼', desc: '财商+35，心智+10，炒股免手续费', rarity: 'RARE', cost: 6, stats: { INT: 10, FIN: 35 } },
  { id: 'T04', name: '先天打工圣体', desc: '体魄+30，AP上限+2，工资+25%', rarity: 'RARE', cost: 5, stats: { PHY: 30, INT: -5 } },
  { id: 'T05', name: '锦鲤转世', desc: '气运+45，首次死亡时锁血复活', rarity: 'RARE', cost: 5, stats: { LUK: 45 } },
  { id: 'T06', name: '万人迷', desc: '魅力+35，签约合伙分红+25%', rarity: 'RARE', cost: 4, stats: { CHA: 35 } },
  { id: 'T08', name: '养生保温杯', desc: '体魄+20，50岁后衰老减半', rarity: 'COMMON', cost: 3, stats: { PHY: 20 } },
  { id: 'T09', name: '夜市食神', desc: '体魄+10，魅力+10，夜市恢复翻倍', rarity: 'COMMON', cost: 2, stats: { PHY: 10, CHA: 10 } },
  { id: 'T11', name: '脆皮大学生', desc: '体魄-25，医院+30%，每年领¥1,500低保', rarity: 'CURSED', cost: -3, stats: { PHY: -25, INT: 5 } },
  { id: 'T13', name: '天煞孤星', desc: '气运-35，灾害伤害翻倍，打工+20%', rarity: 'CURSED', cost: -3, stats: { PHY: 10, LUK: -35 } },
  { id: 'T14', name: '月光族', desc: '财商-20，每年挥霍15%现金，SAN+6', rarity: 'CURSED', cost: -2, stats: { FIN: -20 } },
  { id: 'T15', name: '玻璃心', desc: 'SAN上限锁定75，初始现金+¥8,000', rarity: 'CURSED', cost: -2, stats: { CASH: 8000 } },
  { id: 'T16', name: '反向风向标', desc: '财商-15，气运+20，重仓必跌', rarity: 'FUNNY', cost: 1, stats: { FIN: -15, LUK: 20 } },
  { id: 'T17', name: '键盘侠', desc: '魅力-15，心智+15，吐口水回SAN赚钱', rarity: 'FUNNY', cost: 1, stats: { INT: 15, CHA: -15 } },
  { id: 'T18', name: '吃瓜群众', desc: '全属性+5', rarity: 'FUNNY', cost: 1, stats: { PHY: 5, INT: 5, CHA: 5, FIN: 5, LUK: 5 } },
  { id: 'T20', name: '人形锦旗', desc: '现金+¥3,000，头顶光环，打工+¥800', rarity: 'FUNNY', cost: 0, stats: { CHA: 5, CASH: 3000 } },
];

const HEIRLOOMS_CONFIG = [
  { id: 'H01', name: '夜市黄金摊位地契', icon: '📜', baseCost: 4, desc: '开局拥有夜市摊位，每年分红 ¥4,500' },
  { id: 'H02', name: '科技原始股凭证', icon: '📈', baseCost: 3, desc: '开局持有 200 股 TECH' },
  { id: 'H05', name: '医院终身VIP卡', icon: '💳', baseCost: 2, desc: '医院费用永久 3 折' },
  { id: 'H07', name: '爷爷的老劳力士', icon: '⌚', baseCost: 1, desc: '魅力+15，开局 +¥18,000' },
  { id: 'H08', name: '破产血泪日记', icon: '📕', baseCost: 1, desc: '财商+25，卖股收益+8%' },
];

// 性格（模拟人生式特质，联网时作为玩家公开档案的一部分）
const PERSONALITY_CONFIG = [
  { id: 'P_AMBITIOUS', name: '雄心勃勃', icon: '🔥', desc: '打工收入 +15%' },
  { id: 'P_SOCIAL', name: '社交达人', icon: '🥂', desc: '签约分红 +20%，夜市 SAN +5' },
  { id: 'P_GENIUS', name: '天才', icon: '🧠', desc: '心智 +8，科技岗门槛 -10' },
  { id: 'P_CHEERFUL', name: '乐天派', icon: '🌈', desc: '每年心态 +3' },
  { id: 'P_ATHLETE', name: '健身狂', icon: '🏃', desc: '体魄 +8，搬砖 HP 消耗减半' },
  { id: 'P_RISK', name: '冒险家', icon: '🎲', desc: '创业成功率 +8%' },
  { id: 'P_FRUGAL', name: '精打细算', icon: '🧾', desc: '房租 -20%' },
];

// 人生规划（愿望 / Aspiration）
const ASPIRATIONS_CONFIG = [
  {
    id: 'A_WEALTH', name: '财富巨擘', icon: '💰', desc: '成为十字街首富',
    goals: [
      { id: 'w1', label: '净资产达到 ¥100,000', check: (p, nw) => nw >= 100000 },
      { id: 'w2', label: '净资产达到 ¥500,000', check: (p, nw) => nw >= 500000 },
      { id: 'w3', label: '净资产达到 ¥2,000,000', check: (p, nw) => nw >= 2000000 },
    ],
  },
  {
    id: 'A_TECH', name: '科技先锋', icon: '🚀', desc: '用创业改变世界',
    goals: [
      { id: 't1', label: '创业成功 1 次', check: (p) => p.counters.startupWins >= 1 },
      { id: 't2', label: '心智达到 80', check: (p) => p.stats.INT >= 80 },
      { id: 't3', label: '创业成功 3 次', check: (p) => p.counters.startupWins >= 3 },
    ],
  },
  {
    id: 'A_SOCIAL', name: '人气之王', icon: '🌟', desc: '整条街都认识你',
    goals: [
      { id: 's1', label: '与市民签约合伙 1 次', check: (p) => p.counters.contracts >= 1 },
      { id: 's2', label: '在广场献花 3 次', check: (p) => p.counters.flowers >= 3 },
      { id: 's3', label: '魅力达到 80', check: (p) => p.stats.CHA >= 80 },
    ],
  },
  {
    id: 'A_FAMILY', name: '安居乐业', icon: '🏡', desc: '有房有闲，长命百岁',
    goals: [
      { id: 'f1', label: '买下一套房', check: (p) => p.ownsHousing },
      { id: 'f2', label: '买下云顶大平层', check: (p) => p.ownsHousing && p.housing === 'penthouse' },
      { id: 'f3', label: '健康活到 60 岁', check: (p) => p.age >= 60 },
    ],
  },
];
const GOAL_KARMA = 40;

const WORLD_EVENTS_POOL = [
  {
    eventId: 'EVT_01', eraDifficulty: 1.3, icon: '🤖', headline: 'AI 机器人涌入人才市场',
    subtext: '体力岗位薪资腰斩，高智商研发迎来风口。', skyTint: '#c4b5fd', snow: false,
    statMult: { PHY: 0.6, INT: 1.8, CHA: 1.2, FIN: 1.1, LUK: 1.0 },
    buildingMod: { wageMult: 0.6, incubatorBonus: 0.25, foodMult: 0.9, hospitalMult: 1.0, rentMult: 1.1 },
    turnDelta: { hp: 0, san: -6, ap: 0 },
    stockShock: { TECH_AI: 0.38, REAL_ESTATE: 0.04, CONSUMER: -0.12, BIOMED: 0.05 },
  },
  {
    eventId: 'EVT_02', eraDifficulty: 1.6, icon: '❄️', headline: '百年极寒暴雪来袭',
    subtext: '出门注意保暖！医院与夜市火锅店排起长龙。', skyTint: '#bae6fd', snow: true,
    statMult: { PHY: 1.4, INT: 1.0, CHA: 0.8, FIN: 1.0, LUK: 1.0 },
    buildingMod: { wageMult: 1.2, incubatorBonus: -0.1, foodMult: 1.6, hospitalMult: 2.2, rentMult: 1.4 },
    turnDelta: { hp: -10, san: -5, ap: -1 },
    stockShock: { TECH_AI: -0.06, REAL_ESTATE: 0.12, CONSUMER: 0.32, BIOMED: 0.45 },
  },
  {
    eventId: 'EVT_03', eraDifficulty: 1.1, icon: '💔', headline: '顶流虚拟偶像塌房',
    subtext: '粉丝涌入夜市买醉，真人魅力价值飙升。', skyTint: '#fed7aa', snow: false,
    statMult: { PHY: 1.0, INT: 0.8, CHA: 2.0, FIN: 1.1, LUK: 1.2 },
    buildingMod: { wageMult: 1.1, incubatorBonus: 0.05, foodMult: 1.3, hospitalMult: 1.0, rentMult: 1.0 },
    turnDelta: { hp: 0, san: -8, ap: 0 },
    stockShock: { TECH_AI: -0.25, REAL_ESTATE: 0.0, CONSUMER: 0.42, BIOMED: 0.08 },
  },
  {
    eventId: 'EVT_04', eraDifficulty: 1.5, icon: '🚁', headline: '联储直升机撒钱，全面牛市',
    subtext: '资产价格泡沫化，有产者暴富，租房族房租暴涨。', skyTint: '#bbf7d0', snow: false,
    statMult: { PHY: 0.8, INT: 1.2, CHA: 1.2, FIN: 2.0, LUK: 1.5 },
    buildingMod: { wageMult: 1.1, incubatorBonus: 0.2, foodMult: 1.5, hospitalMult: 1.4, rentMult: 1.8 },
    turnDelta: { hp: 0, san: 4, ap: 1 },
    stockShock: { TECH_AI: 0.30, REAL_ESTATE: 0.52, CONSUMER: 0.25, BIOMED: 0.20 },
  },
  {
    eventId: 'EVT_05', eraDifficulty: 1.8, icon: '🏚️', headline: '地产暴雷，房租跳水',
    subtext: '金融市场风声鹤唳，唯有医疗生意兴隆。', skyTint: '#fecdd3', snow: false,
    statMult: { PHY: 1.2, INT: 1.2, CHA: 0.9, FIN: 0.7, LUK: 1.0 },
    buildingMod: { wageMult: 0.85, incubatorBonus: -0.15, foodMult: 0.7, hospitalMult: 1.3, rentMult: 0.5 },
    turnDelta: { hp: -4, san: -12, ap: 0 },
    stockShock: { TECH_AI: -0.18, REAL_ESTATE: -0.48, CONSUMER: -0.22, BIOMED: 0.15 },
  },
];

const BASE_STOCKS = {
  TECH_AI: { name: '硅基科技', short: 'TECH', base: 100.0 },
  REAL_ESTATE: { name: '云顶地产', short: 'REAL', base: 80.0 },
  CONSUMER: { name: '夜市消费', short: 'CONS', base: 45.0 },
  BIOMED: { name: '基因医疗', short: 'BIOM', base: 65.0 },
};

// 基于世界周期 cycleIdx 确定性推算全服统一股价（任何人随时进退房，看到的广场大屏和交易所股价 100% 一致）
function computeSyncedStocks(cycleIdx) {
  const windowLen = 24;
  const start = Math.max(0, cycleIdx - windowLen);
  const out = {};
  Object.entries(BASE_STOCKS).forEach(([k, info], ki) => {
    let price = info.base;
    let lastChange = 0.05;
    for (let c = start; c <= cycleIdx; c++) {
      const ev = WORLD_EVENTS_POOL[(2046 + (c % 200)) % WORLD_EVENTS_POOL.length];
      const shock = ev.stockShock[k] || 0;
      const h = Math.sin(c * 12.9898 + (ki + 1) * 78.233) * 43758.5453;
      const frac = h - Math.floor(h);
      const noise = (frac - 0.49) * 0.16;
      const rate = clamp(shock * 0.52 + noise, -0.35, 0.48);
      price = clamp(Number((price * (1 + rate)).toFixed(1)), 12, 680);
      lastChange = rate;
    }
    out[k] = { name: info.name, short: info.short, price, lastChange };
  });
  return out;
}

const HOUSING_TIERS = [
  { id: 'basement', name: '地下室', rent: 1200, buyPrice: 0, upgradeBase: 0, hpRegen: -2, sanRegen: -4, desc: '阴暗潮湿，每年 -2 HP / -4 SAN' },
  { id: 'studio', name: '胶囊公寓', rent: 3200, buyPrice: 85000, upgradeBase: 28000, hpRegen: 3, sanRegen: 4, desc: '干净温馨，每年 +3 HP / +4 SAN' },
  { id: 'penthouse', name: '云顶大平层', rent: 8000, buyPrice: 260000, upgradeBase: 75000, hpRegen: 10, sanRegen: 12, desc: '俯瞰全城，每年 +10 HP / +12 SAN' },
  { id: 'villa', name: '花园独栋庄园', rent: 16000, buyPrice: 580000, upgradeBase: 140000, hpRegen: 18, sanRegen: 20, desc: '泳池花园，每年 +18 HP / +20 SAN' },
];

const VEHICLES_CONFIG = [
  { id: 'car_scooter', name: '薄荷小电驴', icon: '🛵', price: 18000, walkSpeed: 7.5, runSpeed: 12.5, color: '#2dd4bf', accent: '#f0fdfa', chaBonus: 0, sanYearly: 2 },
  { id: 'car_beetle', name: '奶油甲壳虫', icon: '🚗', price: 68000, walkSpeed: 10.5, runSpeed: 16.0, color: '#fb7185', accent: '#fef3c7', chaBonus: 5, sanYearly: 4 },
  { id: 'car_cyber', name: '霓虹超跑 GT', icon: '🏎️', price: 198000, walkSpeed: 13.5, runSpeed: 21.0, color: '#8b5cf6', accent: '#22d3ee', chaBonus: 12, sanYearly: 6 },
  { id: 'car_gold', name: '皇家黄金敞篷', icon: '👑', price: 480000, walkSpeed: 15.5, runSpeed: 24.5, color: '#facc15', accent: '#fef08a', chaBonus: 20, sanYearly: 10 },
];

// ---------------------------------------------------------------------------
// 城市网格：5×5 街区，街区中心间距 48m，道路宽 8m，人行道 3m
// ---------------------------------------------------------------------------
const CITY = {
  PITCH: 48,
  ROAD: 8,
  BLOCK_HALF: 20, // 含人行道
  INNER_HALF: 17, // 人行道内侧
  N: 2, // 索引 -2..2
  CURB: 0.15,
};
CITY.EXTENT = (CITY.N + 0.5) * CITY.PITCH; // 120
const blockCenter = (i) => i * CITY.PITCH;
const ROAD_LINES = [-120, -72, -24, 24, 72, 120];

// 每个街区的用途
function blockType(i, j) {
  if (i === 0 && j === 0) return 'plaza';
  if (i === -1 && j === -1) return 'talent_center';
  if (i === 1 && j === -1) return 'stock_exchange';
  if (i === 0 && j === -1) return 'incubator';
  if (i === 0 && j === 1) return 'night_market';
  if (i === -1 && j === 1) return 'hospital';
  if (i === 1 && j === 1) return 'apartment';
  if (i === -1 && j === 0) return 'park';
  if (i === 1 && j === 0) return 'shops';
  if (j === -2 || (j === -1 && Math.abs(i) === 2)) return 'downtown';
  return 'suburb';
}

// 六大功能建筑：door = 入口感应点（人行道上），支持地标产权买断与 Lv.1~Lv.3 3D 升级
const BUILDINGS_LIST = [
  { id: 'talent_center', name: '人才中心', icon: '💼', block: [-1, -1], color: '#0ea5e9', desc: '打工赚钱', buyoutPrice: 160000, baseDividend: 11000, crownY: 16.5 },
  { id: 'stock_exchange', name: '联合交易所', icon: '📈', block: [1, -1], color: '#10b981', desc: '买卖股票', buyoutPrice: 360000, baseDividend: 24000, crownY: 22.0 },
  { id: 'incubator', name: '孵化器大厦', icon: '🚀', block: [0, -1], color: '#8b5cf6', desc: '高风险创业', buyoutPrice: 280000, baseDividend: 18500, crownY: 25.0 },
  { id: 'night_market', name: '夜市美食街', icon: '🍢', block: [0, 1], color: '#f59e0b', desc: '吃喝回血', buyoutPrice: 135000, baseDividend: 9500, crownY: 11.5 },
  { id: 'hospital', name: '仁心医院', icon: '🏥', block: [-1, 1], color: '#f43f5e', desc: '治疗与基因改造', buyoutPrice: 220000, baseDividend: 15000, crownY: 17.5 },
  { id: 'apartment', name: '云顶公寓', icon: '🏢', block: [1, 1], color: '#06b6d4', desc: '租房 / 买房', buyoutPrice: 320000, baseDividend: 21000, crownY: 24.0 },
].map((b) => {
  const cx = blockCenter(b.block[0]);
  const cz = blockCenter(b.block[1]);
  // 入口朝向中央广场
  const dir = b.block[1] !== 0 ? [0, -Math.sign(b.block[1])] : [-Math.sign(b.block[0]), 0];
  const doorDist = CITY.INNER_HALF + 1.6;
  return {
    ...b,
    center: [cx, cz],
    facing: dir,
    door: [cx + dir[0] * doorDist, cz + dir[1] * doorDist],
  };
});

const PLAYER_START = { x: 0, z: 14 };

// 外观（捏人）选项
const SKIN_TONES = ['#f6d3b8', '#eabf9c', '#d29b72', '#a8704a', '#6e452c'];
const HAIR_COLORS = ['#1f1611', '#4a2f1b', '#8a5a2b', '#d6a85c', '#b8b8c0', '#c2410c', '#7c3aed'];
const TOP_COLORS = ['#0ea5e9', '#10b981', '#f43f5e', '#f59e0b', '#8b5cf6', '#1e293b', '#f8fafc'];
const HAIR_STYLES = [
  { id: 'short', name: '清爽短发' },
  { id: 'long', name: '飘逸长发' },
  { id: 'bob', name: '波波头' },
  { id: 'ponytail', name: '高马尾' },
  { id: 'bun', name: '丸子头' },
];
const ACCESSORIES = [
  { id: 'none', name: '无配饰' },
  { id: 'glasses', name: '细框眼镜' },
  { id: 'headphones', name: '头戴耳机' },
  { id: 'backpack', name: '双肩背包' },
];

// 玩家共创城市地块（分布于中央广场、商业街与城市公园）
const CITY_PLOTS = [
  { id: 'plot_plaza_sw', name: '广场西南角', pos: [-8, 15.2], rot: 0 },
  { id: 'plot_plaza_se', name: '广场东南角', pos: [8, 15.2], rot: 0 },
  { id: 'plot_plaza_e', name: '广场东侧露台', pos: [14.5, -4], rot: -Math.PI / 2 },
  { id: 'plot_shops_n', name: '商业街北地块', pos: [57, -6], rot: -Math.PI / 2 },
  { id: 'plot_shops_s', name: '商业街南地块', pos: [57, 8], rot: -Math.PI / 2 },
  { id: 'plot_park_nw', name: '公园西北草坪', pos: [-57, -13], rot: Math.PI / 4 },
];

const PLOT_PROJECTS = [
  { id: 'cafe', name: '精品咖啡馆', icon: '☕', cost: 12000, income: 1800, color: '#d97706', desc: '露天遮阳伞与暖光玻璃吧台，来访回 +8 心态' },
  { id: 'bookshop', name: '24h 玻璃书屋', icon: '📚', cost: 15000, income: 2100, color: '#0284c7', desc: '木质书架与天窗灯光，来访心智 +2' },
  { id: 'gallery', name: '城市艺术馆', icon: '🎨', cost: 22000, income: 3200, color: '#db2777', desc: '极简白墙与雕塑广场，来访魅力 +2' },
  { id: 'garden', name: '樱花口袋公园', icon: '🌸', cost: 9000, income: 1200, color: '#ec4899', desc: '木质花架与樱花树阵，来访回 +10 健康' },
  { id: 'stage', name: '街头音乐舞台', icon: '🎵', cost: 18000, income: 2600, color: '#7c3aed', desc: '环形灯光舞台与音箱，全城氛围地标' },
  { id: 'maker', name: '共享创客舱', icon: '⚡', cost: 25000, income: 3800, color: '#10b981', desc: '太阳能玻璃舱，提升城市科技氛围' },
];


// ============================================================================
// 2. Three.js 底层：材质库 / 几何合批 / 程序化纹理 / 天空
// ============================================================================

// 静态几何合批器：把成千上万个静态构件按材质合并成少量 Mesh（高性能 + 支持顶点色）
class StaticBatcher {
  constructor() { this.buckets = new Map(); }
  add(geo, mat, matrix, color, opts = {}) {
    const key = mat.uuid + (opts.noShadow ? '_ns' : '');
    if (!this.buckets.has(key)) this.buckets.set(key, { mat, items: [], noShadow: !!opts.noShadow });
    this.buckets.get(key).items.push({ geo, matrix: matrix.clone(), color: color ? new THREE.Color(color) : null });
  }
  box(mat, w, h, d, x, y, z, color, ry = 0, opts) {
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0)), new THREE.Vector3(w, h, d));
    this.add(UNIT_BOX, mat, m, color, opts);
  }
  geo(geo, mat, x, y, z, color, rot = [0, 0, 0], scale = [1, 1, 1], opts) {
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rot[0], rot[1], rot[2])), new THREE.Vector3(scale[0], scale[1], scale[2]));
    this.add(geo, mat, m, color, opts);
  }
  build(parent) {
    const meshes = [];
    this.buckets.forEach(({ mat, items, noShadow }) => {
      let total = 0;
      const prepared = items.map(({ geo, matrix, color }) => {
        let g = geo.index ? geo.toNonIndexed() : geo.clone();
        g.applyMatrix4(matrix);
        total += g.attributes.position.count;
        return { g, color };
      });
      const pos = new Float32Array(total * 3);
      const nor = new Float32Array(total * 3);
      const uv = new Float32Array(total * 2);
      const col = new Float32Array(total * 3);
      let o = 0;
      prepared.forEach(({ g, color }) => {
        const n = g.attributes.position.count;
        pos.set(g.attributes.position.array, o * 3);
        if (g.attributes.normal) nor.set(g.attributes.normal.array, o * 3);
        if (g.attributes.uv) uv.set(g.attributes.uv.array, o * 2);
        const c = color || WHITE;
        for (let k = 0; k < n; k++) { col[(o + k) * 3] = c.r; col[(o + k) * 3 + 1] = c.g; col[(o + k) * 3 + 2] = c.b; }
        o += n;
        g.dispose();
      });
      const merged = new THREE.BufferGeometry();
      merged.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      merged.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      merged.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      merged.setAttribute('color', new THREE.BufferAttribute(col, 3));
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = !noShadow;
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      parent.add(mesh);
      meshes.push(mesh);
    });
    return meshes;
  }
}
const WHITE = new THREE.Color('#ffffff');
const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);

// 胶囊体（用 Lathe 实现，兼容旧版 three）
function capsuleGeo(r, len, seg = 14) {
  const pts = [];
  const half = len / 2;
  for (let i = 0; i <= 6; i++) { const a = -Math.PI / 2 + (i / 6) * (Math.PI / 2); pts.push(new THREE.Vector2(Math.cos(a) * r, -half + Math.sin(a) * r)); }
  for (let i = 0; i <= 6; i++) { const a = (i / 6) * (Math.PI / 2); pts.push(new THREE.Vector2(Math.cos(a) * r, half + Math.sin(a) * r)); }
  pts[0].x = 0.0001; pts[pts.length - 1].x = 0.0001;
  return new THREE.LatheGeometry(pts, seg);
}

// 双坡积木屋顶（带圆角倒角 Bevel）
function gableRoofGeo(w, h, d) {
  const shape = new THREE.Shape();
  shape.moveTo(-w / 2, 0); shape.lineTo(w / 2, 0); shape.lineTo(0, h); shape.lineTo(-w / 2, 0);
  const g = new THREE.ExtrudeGeometry(shape, { depth: d, bevelEnabled: true, bevelThickness: 0.25, bevelSize: 0.18, bevelSegments: 3 });
  g.translate(0, 0, -d / 2);
  return g;
}

// 立面盒子：根据尺寸缩放 UV，使窗户纹理保持真实尺寸（每格 12m 宽 × 14m 高 = 4×4 窗）
function facadeBoxGeo(w, h, d) {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv;
  // 面顺序：+x, -x, +y, -y, +z, -z，每面 4 顶点
  for (let f = 0; f < 6; f++) {
    for (let k = 0; k < 4; k++) {
      const idx = f * 4 + k;
      if (f === 2 || f === 3) { uv.setXY(idx, 0.01, 0.01); continue; }
      const horiz = f < 2 ? d : w;
      uv.setXY(idx, uv.getX(idx) * (horiz / 12), uv.getY(idx) * (h / 14));
    }
  }
  return g;
}

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

// 程序化写字楼立面：返回 { map, emissiveMap }
function makeFacadeTextures(wallHex, glassHex, seed, style = 'grid') {
  const rnd = mulberry32(seed);
  const S = 256;
  const base = makeCanvas(S, S);
  const lit = makeCanvas(S, S);
  const b = base.getContext('2d');
  const l = lit.getContext('2d');
  b.fillStyle = wallHex; b.fillRect(0, 0, S, S);
  l.fillStyle = '#000'; l.fillRect(0, 0, S, S);
  const cols = 4, rows = 4;
  const cw = S / cols, rh = S / rows;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const isBand = style === 'band';
      const x = c * cw + (isBand ? 0 : cw * 0.14);
      const y = r * rh + rh * 0.2;
      const w = isBand ? cw : cw * 0.72;
      const h = rh * 0.62;
      const g = b.createLinearGradient(x, y, x, y + h);
      g.addColorStop(0, glassHex);
      g.addColorStop(1, '#0f172a');
      b.fillStyle = g; b.fillRect(x, y, w, h);
      b.fillStyle = 'rgba(255,255,255,0.18)'; b.fillRect(x, y, w, h * 0.12);
      if (rnd() < 0.42) {
        const warm = rnd() < 0.75;
        l.fillStyle = warm ? `rgba(255,${200 + Math.floor(rnd() * 40)},${120 + Math.floor(rnd() * 60)},1)` : 'rgba(190,225,255,1)';
        l.fillRect(x + 2, y + 2, w - 4, h - 4);
      }
    }
  }
  const map = srgb(new THREE.CanvasTexture(base));
  const emissiveMap = srgb(new THREE.CanvasTexture(lit));
  [map, emissiveMap].forEach((t) => { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; });
  return { map, emissiveMap };
}

// 文字标签（Sprite），自动适配宽度
function makeLabelSprite(text, opts = {}) {
  const font = opts.font || 'bold 44px "PingFang SC","Microsoft YaHei",sans-serif';
  const pad = 22;
  const tmp = makeCanvas(8, 8).getContext('2d');
  tmp.font = font;
  const tw = Math.ceil(tmp.measureText(text).width);
  const c = makeCanvas(tw + pad * 2, 76);
  const ctx = c.getContext('2d');
  ctx.font = font;
  ctx.fillStyle = opts.bg || 'rgba(15,23,42,0.72)';
  const r = 30;
  ctx.beginPath();
  ctx.moveTo(r, 4); ctx.arcTo(c.width - 2, 4, c.width - 2, c.height - 4, r); ctx.arcTo(c.width - 2, c.height - 4, 2, c.height - 4, r);
  ctx.arcTo(2, c.height - 4, 2, 4, r); ctx.arcTo(2, 4, c.width - 2, 4, r); ctx.closePath(); ctx.fill();
  ctx.fillStyle = opts.color || '#ffffff';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, pad, c.height / 2 + 2);
  const tex = srgb(new THREE.CanvasTexture(c));
  tex.minFilter = THREE.LinearFilter;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthWrite: false, transparent: true, fog: false }));
  const hScale = opts.height || 0.42;
  sp.scale.set((c.width / c.height) * hScale, hScale, 1);
  sp.renderOrder = 10;
  return sp;
}

// 创建粘土/搪胶玩具物理材质 (Clay & Vinyl SSS + Clearcoat 柔光质感)
function clayMat(color, opts = {}) {
  return new THREE.MeshPhysicalMaterial({
    color: color ?? '#ffffff',
    map: opts.map ?? null,
    vertexColors: opts.vertexColors ?? false,
    roughness: opts.roughness ?? 0.42,
    metalness: opts.metalness ?? 0.02,
    clearcoat: opts.clearcoat ?? 0.48,
    clearcoatRoughness: opts.clearcoatRoughness ?? 0.28,
    sheen: opts.sheen ?? 0.42,
    sheenColor: new THREE.Color(opts.sheenColor ?? '#fff7ed'),
    emissive: opts.emissive ? new THREE.Color(opts.emissive) : new THREE.Color('#000000'),
    emissiveIntensity: opts.emissiveIntensity ?? 0,
    transparent: opts.transparent ?? false,
    opacity: opts.opacity ?? 1,
    side: opts.side ?? THREE.FrontSide,
    flatShading: opts.flatShading ?? false,
    polygonOffset: opts.polygonOffset ?? false,
    polygonOffsetFactor: opts.polygonOffsetFactor ?? 0,
    polygonOffsetUnits: opts.polygonOffsetUnits ?? 0,
  });
}

// 柔和接触阴影贴图（微缩沙盘地面贴合感）
let _contactShadowTex = null;
function getContactShadowTex() {
  if (_contactShadowTex) return _contactShadowTex;
  const c = makeCanvas(128, 128);
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 6, 64, 64, 60);
  g.addColorStop(0, 'rgba(71,55,45,0.42)');
  g.addColorStop(0.55, 'rgba(71,55,45,0.18)');
  g.addColorStop(1, 'rgba(71,55,45,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  _contactShadowTex = new THREE.CanvasTexture(c);
  return _contactShadowTex;
}

// 带圆角倒角 (Bevel) 的 3D 浮雕气泡招牌（Diorama 微缩童话风）
function drawSignFace(c, mainText, subText, icon, colorHex) {
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff9ee';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = colorHex;
  ctx.beginPath();
  ctx.roundRect?.(22, 22, c.width - 44, c.height - 44, 108);
  if (!ctx.roundRect) ctx.rect(22, 22, c.width - 44, c.height - 44);
  ctx.fill();
  // 糖果顶部柔和光泽带
  ctx.fillStyle = 'rgba(255,255,255,0.28)';
  ctx.beginPath();
  ctx.roundRect?.(90, 38, c.width - 180, 26, 13);
  if (!ctx.roundRect) ctx.rect(90, 38, c.width - 180, 26);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.font = 'bold 116px "PingFang SC","Microsoft YaHei",sans-serif';
  ctx.fillText(`${icon} ${mainText}`, c.width / 2, subText ? 128 : 154);
  if (subText) {
    ctx.fillStyle = 'rgba(255,255,255,0.88)';
    ctx.font = 'bold 46px "PingFang SC","Microsoft YaHei",sans-serif';
    ctx.fillText(subText, c.width / 2, 224);
  }
}

// 带圆角倒角 (Bevel) 的 3D 浮雕气泡招牌（支持随语言实时刷新）
function makeSignMesh(def, width = 10.8) {
  const h = width * 0.31;
  const r = h * 0.45;
  const shape = new THREE.Shape();
  const hw = width / 2, hh = h / 2;
  shape.moveTo(-hw + r, -hh);
  shape.lineTo(hw - r, -hh);
  shape.quadraticCurveTo(hw, -hh, hw, -hh + r);
  shape.lineTo(hw, hh - r);
  shape.quadraticCurveTo(hw, hh, hw - r, hh);
  shape.lineTo(-hw + r, hh);
  shape.quadraticCurveTo(-hw, hh, -hw, hh - r);
  shape.lineTo(-hw, -hh + r);
  shape.quadraticCurveTo(-hw, -hh, -hw + r, -hh);

  const g = new THREE.Group();
  const bodyGeo = new THREE.ExtrudeGeometry(shape, { depth: 0.48, bevelEnabled: true, bevelThickness: 0.24, bevelSize: 0.22, bevelSegments: 5 });
  bodyGeo.translate(0, 0, -0.24);
  const bodyMesh = new THREE.Mesh(bodyGeo, clayMat('#fff9ee', { roughness: 0.28, clearcoat: 0.65 }));
  bodyMesh.castShadow = true;
  g.add(bodyMesh);

  const tail = new THREE.Mesh(new THREE.ConeGeometry(0.65, 1.0, 14), clayMat('#fff9ee', { roughness: 0.28, clearcoat: 0.65 }));
  tail.rotation.z = Math.PI;
  tail.position.set(0, -hh - 0.35, 0);
  g.add(tail);

  const c = makeCanvas(1024, 300);
  const enName = trEntity(def.id, 'en', def.name);
  const zhName = trEntity(def.id, 'zh', def.name);
  drawSignFace(c, enName, zhName, def.icon, def.color);
  const tex = srgb(new THREE.CanvasTexture(c));
  tex.anisotropy = 4;
  const face = new THREE.Mesh(
    new THREE.PlaneGeometry(width - 0.5, h - 0.35),
    new THREE.MeshPhysicalMaterial({ map: tex, emissive: '#ffffff', emissiveMap: tex, emissiveIntensity: 0.24, roughness: 0.25, clearcoat: 0.55 })
  );
  face.position.z = 0.49;
  g.add(face);
  g.userData.isSign = true;
  g.userData.updateSign = (lang) => {
    const primary = trEntity(def.id, lang, def.name);
    const secondary = lang === 'en' ? zhName : enName;
    drawSignFace(c, primary, secondary === primary ? '' : secondary, def.icon, def.color);
    tex.needsUpdate = true;
  };
  return g;
}

function drawJumbotron(ctx, w, h, event, worldYear, stocks, lang = 'zh') {
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, '#1e1b4b'); g.addColorStop(1, '#312e81');
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = event.skyTint; ctx.globalAlpha = 0.22; ctx.fillRect(0, 0, w, h); ctx.globalAlpha = 1;
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 42px "PingFang SC",sans-serif'; ctx.fillStyle = '#fde68a';
  ctx.fillText(`DESTINY CROSSROAD · ${worldYear}`, 52, 64);
  const titleMain = trEntity(event.eventId, lang, event.headline);
  const titleSub = lang === 'en' ? trEntity(event.eventId, 'zh', event.headline) : trEntity(event.eventId, 'en', event.headline);
  ctx.font = 'bold 86px "PingFang SC",sans-serif'; ctx.fillStyle = '#ffffff';
  ctx.fillText(`${event.icon} ${titleMain}`, 52, 188);
  ctx.font = 'bold 44px "PingFang SC",sans-serif'; ctx.fillStyle = '#cbd5e1';
  ctx.fillText(titleSub, 52, 294);
  let x = 52;
  ctx.font = 'bold 46px monospace';
  Object.values(stocks).forEach((s) => {
    const up = s.lastChange >= 0;
    const txt = `${s.short} ${s.price.toFixed(0)} ${up ? '▲' : '▼'}${Math.abs(s.lastChange * 100).toFixed(0)}%`;
    ctx.fillStyle = up ? '#34d399' : '#fb7185';
    ctx.fillText(txt, x, 426);
    x += ctx.measureText(txt).width + 54;
  });
}

// 天空穹顶 Shader（饱满明快晴空 + 暖橙地平线）
function createSkyMaterial() {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      topColor: { value: new THREE.Color('#2d86ee') },
      horizonColor: { value: new THREE.Color('#ffe8c4') },
      groundColor: { value: new THREE.Color('#86d482') },
      sunDir: { value: new THREE.Vector3(0.3, 0.6, 0.2).normalize() },
      sunColor: { value: new THREE.Color('#fff1c2') },
      sunStrength: { value: 1 },
    },
    vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `
      uniform vec3 topColor; uniform vec3 horizonColor; uniform vec3 groundColor; uniform vec3 sunDir; uniform vec3 sunColor; uniform float sunStrength;
      varying vec3 vDir;
      void main(){
        float h = vDir.y;
        vec3 col = h > 0.0 ? mix(horizonColor, topColor, pow(clamp(h,0.0,1.0), 0.48)) : mix(horizonColor, groundColor, clamp(-h*4.0,0.0,1.0));
        float s = max(dot(normalize(vDir), normalize(sunDir)), 0.0);
        col += sunColor * (pow(s, 700.0) * 2.4 + pow(s, 10.0) * 0.26) * sunStrength;
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
}

// 高饱和微缩潮玩材质库（Nintendo / Pop-Mart 饱和糖果粘土质感）
function createMaterialLibrary() {
  const grassWorldTex = makeNoiseTexture(3);
  grassWorldTex.repeat.set(72, 72);
  const grassBlockTex = makeNoiseTexture(5);
  grassBlockTex.repeat.set(4, 4);
  const sidewalkTex = makeTileTexture(2, 11, 0.11);
  sidewalkTex.repeat.set(14, 14);
  const pavingTex = makeTileTexture(3, 17, 0.12);
  pavingTex.repeat.set(11, 11);

  return {
    grassWorld: clayMat('#4cb95c', { map: grassWorldTex, roughness: 0.68, clearcoat: 0.18 }),
    grass: clayMat('#4cb95c', { map: grassBlockTex, roughness: 0.68, clearcoat: 0.18 }),
    asphalt: clayMat('#465368', { roughness: 0.58, clearcoat: 0.25 }),
    sidewalk: clayMat('#f4dcb8', { map: sidewalkTex, roughness: 0.45, clearcoat: 0.38 }),
    paving: clayMat('#f2c89b', { map: pavingTex, roughness: 0.42, clearcoat: 0.42 }),
    marking: clayMat('#ffffff', { roughness: 0.35, clearcoat: 0.45, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }),
    curb: clayMat('#e2be94', { roughness: 0.48, clearcoat: 0.35 }),
    wall: clayMat('#ffffff', { vertexColors: true, roughness: 0.4, clearcoat: 0.48 }),
    roof: clayMat('#ffffff', { vertexColors: true, roughness: 0.32, clearcoat: 0.65 }),
    trim: clayMat('#fff7e8', { roughness: 0.32, clearcoat: 0.58 }),
    wood: clayMat('#c27d42', { roughness: 0.44, clearcoat: 0.38 }),
    concrete: clayMat('#ffffff', { vertexColors: true, roughness: 0.48, clearcoat: 0.35 }),
    window: clayMat('#56b4f5', { roughness: 0.1, metalness: 0.18, clearcoat: 0.95, emissive: '#fde047', emissiveIntensity: 0.12 }),
    glass: clayMat('#38bdf8', { roughness: 0.08, metalness: 0.18, clearcoat: 0.95 }),
    metal: clayMat('#94a3b8', { roughness: 0.28, metalness: 0.4, clearcoat: 0.65 }),
    darkMetal: clayMat('#334155', { roughness: 0.35, metalness: 0.28, clearcoat: 0.55 }),
    lamp: clayMat('#fef9c3', { roughness: 0.18, clearcoat: 0.85, emissive: '#facc15', emissiveIntensity: 0.65 }),
    trunk: clayMat('#a66c3e', { roughness: 0.52, clearcoat: 0.28 }),
    leaf: clayMat('#ffffff', { vertexColors: true, roughness: 0.42, clearcoat: 0.42 }),
    hedge: clayMat('#34a853', { roughness: 0.48, clearcoat: 0.38 }),
    water: clayMat('#0ea5e9', { roughness: 0.06, clearcoat: 1.0, transparent: true, opacity: 0.88 }),
    mountain: clayMat('#ffffff', { vertexColors: true, roughness: 0.68, clearcoat: 0.15, flatShading: true }),
    fabric: clayMat('#ffffff', { vertexColors: true, roughness: 0.5, clearcoat: 0.35, side: THREE.DoubleSide }),
    neon: clayMat('#ffffff', { vertexColors: true, emissive: '#ffffff', emissiveIntensity: 0.65, roughness: 0.22, clearcoat: 0.75 }),
    stone: clayMat('#d6c7b4', { roughness: 0.45, clearcoat: 0.38 }),
  };
}


// ============================================================================
// 3. 程序化微缩模型城市（饱和糖果 Diorama 曲线微缩风）
// ============================================================================

const HOUSE_WALLS = ['#ffe8c4', '#ffd4dc', '#c9e8ff', '#e4d4ff', '#cef2d2', '#ffedb3', '#ffd2eb', '#c8f0ee'];
const HOUSE_ROOFS = ['#ef476f', '#2589f5', '#f59e0b', '#9333ea', '#10b981', '#fb7185', '#f97316'];
const LEAF_COLORS = ['#38b85c', '#52cc62', '#2da152', '#6ed968', '#f472b6', '#22c55e'];
const HIP_ROOF_GEO = new THREE.ConeGeometry(1, 1, 4).rotateY(Math.PI / 4);
const CYL_GEO = new THREE.CylinderGeometry(1, 1, 1, 16);
const CYL6_GEO = new THREE.CylinderGeometry(1, 1, 1, 12);
const ICO_GEO = new THREE.SphereGeometry(1, 18, 14);
const CONE_GEO = new THREE.ConeGeometry(1, 1, 16);
const SPHERE_GEO = new THREE.SphereGeometry(1, 22, 16);
const LAMP_ARCH_GEO = new THREE.TubeGeometry(
  new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0, 4.4, 0),
    new THREE.Vector3(0, 5.4, 0.55),
    new THREE.Vector3(0, 5.1, 1.35),
  ]),
  18, 0.14, 10, false
);
const BENCH_PLANK_GEO = capsuleGeo(0.14, 2.1, 12).rotateZ(Math.PI / 2);

// 全局共享几何体：替换单个模型时不可释放（否则会导致其他模型丢失顶点数据而“破裂”）
const SHARED_GEOS = new Set([UNIT_BOX, HIP_ROOF_GEO, CYL_GEO, CYL6_GEO, ICO_GEO, CONE_GEO, SPHERE_GEO, LAMP_ARCH_GEO, BENCH_PLANK_GEO]);
const FLOWER_COLORS = ['#f472b6', '#fde047', '#ffffff', '#c084fc', '#fb7185', '#fdba74'];

// 安全释放单个模型（仅释放其独有的几何体 / 材质 / 贴图）
function disposeObject(root) {
  root.traverse((o) => {
    if (o.isMesh || o.isPoints || o.isSprite) {
      if (!o.isSprite && o.geometry && !SHARED_GEOS.has(o.geometry)) o.geometry.dispose();
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      mats.forEach((m) => { if (!m) return; m.map?.dispose?.(); m.dispose?.(); });
    }
  });
}

// 程序化铺装 / 草地纹理（浅色调，与材质底色相乘）
function makeTileTexture(cells = 2, seed = 1, grout = 0.13) {
  const rnd = mulberry32(seed);
  const S = 128;
  const c = makeCanvas(S, S);
  const ctx = c.getContext('2d');
  const cw = S / cells;
  for (let y = 0; y < cells; y++) {
    for (let x = 0; x < cells; x++) {
      const v = Math.floor(236 + rnd() * 19);
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(x * cw, y * cw, cw, cw);
    }
  }
  ctx.strokeStyle = `rgba(90,70,50,${grout})`;
  ctx.lineWidth = 3;
  for (let k = 0; k <= cells; k++) {
    ctx.beginPath(); ctx.moveTo(k * cw, 0); ctx.lineTo(k * cw, S); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, k * cw); ctx.lineTo(S, k * cw); ctx.stroke();
  }
  const tex = srgb(new THREE.CanvasTexture(c));
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}
function makeNoiseTexture(seed = 3) {
  const rnd = mulberry32(seed);
  const S = 128;
  const c = makeCanvas(S, S);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#f2f2f2'; ctx.fillRect(0, 0, S, S);
  for (let k = 0; k < 900; k++) {
    const v = Math.floor(205 + rnd() * 50);
    ctx.fillStyle = `rgba(${v},${Math.min(255, v + 12)},${v},0.55)`;
    const r = 1 + rnd() * 4;
    ctx.beginPath(); ctx.arc(rnd() * S, rnd() * S, r, 0, Math.PI * 2); ctx.fill();
  }
  const tex = srgb(new THREE.CanvasTexture(c));
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

// 1.5 倍胖乎乎圆润微缩树
function addTree(b, M, x, z, s, rnd, y = 0.15) {
  const kScale = s * 1.45;
  const conifer = rnd() < 0.2;
  b.geo(CYL_GEO, M.trunk, x, y + 1.0 * kScale, z, null, [0, 0, 0], [0.26 * kScale, 2.0 * kScale, 0.26 * kScale]);
  if (conifer) {
    const c = new THREE.Color('#2da152').offsetHSL(0, 0, (rnd() - 0.5) * 0.06);
    for (let k = 0; k < 3; k++) {
      b.geo(CONE_GEO, M.leaf, x, y + (2.0 + k * 0.95) * kScale, z, c, [0, 0, 0], [(1.55 - k * 0.38) * kScale, 1.65 * kScale, (1.55 - k * 0.38) * kScale]);
    }
  } else {
    const baseC = new THREE.Color(LEAF_COLORS[Math.floor(rnd() * LEAF_COLORS.length)]);
    b.geo(SPHERE_GEO, M.leaf, x, y + 2.55 * kScale, z, baseC, [0, 0, 0], [1.45 * kScale, 1.28 * kScale, 1.45 * kScale]);
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * Math.PI * 2 + rnd();
      const c = baseC.clone().offsetHSL(0, 0, (rnd() - 0.5) * 0.05);
      const r = (0.9 + rnd() * 0.3) * kScale;
      b.geo(SPHERE_GEO, M.leaf, x + Math.cos(a) * 0.72 * kScale, y + (2.35 + (k % 2) * 0.45) * kScale, z + Math.sin(a) * 0.72 * kScale, c, [0, 0, 0], [r, r * 0.9, r]);
    }
  }
}

// 曲线牧羊钩圆球路灯（圆润底座 + 弯颈管 + 暖光玻璃球）
function addStreetLight(b, M, x, z, ry) {
  b.geo(CYL_GEO, M.trim, x, 0.42, z, null, [0, 0, 0], [0.38, 0.55, 0.38]);
  b.geo(LAMP_ARCH_GEO, M.darkMetal, x, 0.15, z, null, [0, ry, 0], [1, 1, 1]);
  const ax = Math.sin(ry), az = Math.cos(ry);
  b.geo(SPHERE_GEO, M.lamp, x + ax * 1.35, 4.9, z + az * 1.35, null, [0, 0, 0], [0.52, 0.52, 0.52], { noShadow: true });
}

// 圆润胶囊曲线木长椅
function addBench(b, M, x, z, ry) {
  const ax = Math.cos(ry), az = -Math.sin(ry);
  b.geo(BENCH_PLANK_GEO, M.wood, x, 0.72, z, null, [0, ry, 0], [1, 1, 2.2]);
  b.geo(BENCH_PLANK_GEO, M.wood, x - Math.sin(ry) * 0.36, 1.15, z - Math.cos(ry) * 0.36, null, [0, ry, 0], [1, 2.0, 0.85]);
  b.geo(CYL_GEO, M.trim, x + ax * 0.92, 0.44, z + az * 0.92, null, [0, 0, 0], [0.16, 0.62, 0.16]);
  b.geo(CYL_GEO, M.trim, x - ax * 0.92, 0.44, z - az * 0.92, null, [0, 0, 0], [0.16, 0.62, 0.16]);
}

// 微缩双色分类垃圾桶
function addTrashBin(b, M, x, z, ry = 0) {
  const ax = Math.cos(ry), az = -Math.sin(ry);
  [[-0.24, '#38bdf8'], [0.24, '#34d399']].forEach(([off, lidColor]) => {
    const bx = x + ax * off, bz = z + az * off;
    b.geo(CYL_GEO, M.trim, bx, CITY.CURB + 0.34, bz, null, [0, 0, 0], [0.19, 0.68, 0.19]);
    b.geo(SPHERE_GEO, M.roof, bx, CITY.CURB + 0.7, bz, lidColor, [0, 0, 0], [0.2, 0.14, 0.2]);
  });
}

// 童话红街角消防栓
function addHydrant(b, M, x, z) {
  b.geo(CYL_GEO, M.roof, x, CITY.CURB + 0.3, z, '#ef4444', [0, 0, 0], [0.16, 0.58, 0.16]);
  b.geo(SPHERE_GEO, M.roof, x, CITY.CURB + 0.62, z, '#ef4444', [0, 0, 0], [0.18, 0.15, 0.18]);
  b.geo(CYL_GEO, M.metal, x, CITY.CURB + 0.42, z, null, [0, 0, Math.PI / 2], [0.06, 0.44, 0.06]);
}

// 街头木质鲜花箱
function addPlanterBox(b, M, x, z, ry, dRnd) {
  const ax = Math.cos(ry), az = -Math.sin(ry);
  b.box(M.wood, 1.65, 0.42, 0.54, x, CITY.CURB + 0.21, z, null, ry);
  b.box(M.hedge, 1.48, 0.22, 0.4, x, CITY.CURB + 0.48, z, null, ry);
  for (let k = -1.5; k <= 1.5; k += 1) {
    const fc = FLOWER_COLORS[Math.floor(dRnd() * FLOWER_COLORS.length)];
    b.geo(SPHERE_GEO, M.leaf, x + ax * k * 0.36, CITY.CURB + 0.63, z + az * k * 0.36, fc, [0, 0, 0], [0.14, 0.12, 0.14]);
  }
}

// 草坪圆润花灌木簇
function addFlowerBush(b, M, x, z, dRnd, y = CITY.CURB + 0.04) {
  const s = 0.75 + dRnd() * 0.4;
  const gc = new THREE.Color('#2fbe58').offsetHSL(0, 0, (dRnd() - 0.5) * 0.06);
  b.geo(SPHERE_GEO, M.leaf, x, y + 0.28 * s, z, gc, [0, 0, 0], [0.52 * s, 0.38 * s, 0.52 * s]);
  b.geo(SPHERE_GEO, M.leaf, x + 0.28 * s, y + 0.22 * s, z + 0.18 * s, gc, [0, 0, 0], [0.36 * s, 0.28 * s, 0.36 * s]);
  const fc = FLOWER_COLORS[Math.floor(dRnd() * FLOWER_COLORS.length)];
  b.geo(SPHERE_GEO, M.leaf, x - 0.1 * s, y + 0.52 * s, z + 0.12 * s, fc, [0, 0, 0], [0.13 * s, 0.11 * s, 0.13 * s]);
  b.geo(SPHERE_GEO, M.leaf, x + 0.22 * s, y + 0.42 * s, z - 0.08 * s, fc, [0, 0, 0], [0.11 * s, 0.1 * s, 0.11 * s]);
}

// 现代微缩玻璃公交站亭 + 圆牌站牌
function addBusStop(b, M, x, z, ry, colliders) {
  const cos = Math.cos(ry), sin = Math.sin(ry);
  const P = (lx, lz) => [x + lx * cos + lz * sin, z - lx * sin + lz * cos];
  const put = (mat, sx, sy, sz, lx, ly, lz, color, opts) => {
    const [px, pz] = P(lx, lz);
    b.box(mat, sx, sy, sz, px, CITY.CURB + ly, pz, color, ry, opts);
  };
  put(M.darkMetal, 0.12, 2.7, 0.12, -1.55, 1.35, -0.45);
  put(M.darkMetal, 0.12, 2.7, 0.12, 1.55, 1.35, -0.45);
  put(M.glass, 2.95, 2.15, 0.08, 0, 1.25, -0.45, null, { noShadow: true });
  put(M.trim, 3.65, 0.2, 1.65, 0, 2.78, 0.05);
  put(M.neon, 1.8, 0.26, 0.1, 0, 2.94, 0.82, '#38bdf8', { noShadow: true });
  put(M.wood, 2.1, 0.14, 0.46, 0, 0.54, -0.18);
  put(M.darkMetal, 0.1, 0.48, 0.1, -0.8, 0.24, -0.18);
  put(M.darkMetal, 0.1, 0.48, 0.1, 0.8, 0.24, -0.18);
  // 独立公交站牌杆
  const [sx, sz] = P(2.25, 0.25);
  b.geo(CYL_GEO, M.darkMetal, sx, CITY.CURB + 1.15, sz, null, [0, 0, 0], [0.06, 2.3, 0.06]);
  b.geo(CYL_GEO, M.roof, sx, CITY.CURB + 2.42, sz, '#0ea5e9', [Math.PI / 2, ry, 0], [0.32, 0.08, 0.32]);
  const ex = Math.abs(cos) > 0.5 ? 1.8 : 0.85;
  const ez = Math.abs(cos) > 0.5 ? 0.85 : 1.8;
  colliders.push({ minX: x - ex, maxX: x + ex, minZ: z - ez, maxZ: z + ez });
}

// 路面白色导向直行箭头
function addRoadArrow(b, M, x, z, ry) {
  const cos = Math.cos(ry), sin = Math.sin(ry);
  const P = (lx, lz) => [x + lx * cos + lz * sin, z - lx * sin + lz * cos];
  const [sx, sz] = P(0, -0.35);
  b.box(M.marking, 0.28, 0.02, 1.95, sx, 0.036, sz, null, ry, { noShadow: true });
  const [lx, lz] = P(-0.28, 0.62);
  b.box(M.marking, 0.24, 0.02, 0.95, lx, 0.036, lz, null, ry - 0.58, { noShadow: true });
  const [rx, rz] = P(0.28, 0.62);
  b.box(M.marking, 0.24, 0.02, 0.95, rx, 0.036, rz, null, ry + 0.58, { noShadow: true });
}

// 童话积木风独栋小屋（厚重倒角屋顶 + 胖乎乎门窗框）
function addHouse(b, M, cx, cz, ry, rnd, colliders) {
  const w = 7.6 + rnd() * 1.8;
  const d = 7.2 + rnd() * 1.8;
  const floors = rnd() < 0.5 ? 2 : 1;
  const fh = 3.2;
  const H = floors * fh;
  const wall = HOUSE_WALLS[Math.floor(rnd() * HOUSE_WALLS.length)];
  const roof = HOUSE_ROOFS[Math.floor(rnd() * HOUSE_ROOFS.length)];
  const cos = Math.cos(ry), sin = Math.sin(ry);
  const P = (lx, lz) => [cx + lx * cos + lz * sin, cz - lx * sin + lz * cos];
  const base = 0.15;
  const put = (mat, sx, sy, sz, lx, ly, lz, color, opts) => { const [x, z] = P(lx, lz); b.box(mat, sx, sy, sz, x, base + ly, z, color, ry, opts); };

  // 厚实奶油底座 + 积木墙体 + 厚屋檐
  put(M.trim, w + 0.8, 0.65, d + 0.8, 0, 0.32, 0);
  put(M.wall, w, H, d, 0, 0.65 + H / 2, 0, wall);
  if (floors === 2) put(M.trim, w + 0.35, 0.32, d + 0.35, 0, 0.65 + fh, 0);
  put(M.trim, w + 0.55, 0.42, d + 0.55, 0, 0.65 + H, 0);
  // 屋顶（加厚屋瓦与圆角倒角）
  const roofH = 2.6 + rnd() * 0.9;
  const roofY = base + 0.65 + H + 0.15;
  const [rx, rz] = P(0, 0);
  if (rnd() < 0.5) {
    b.geo(HIP_ROOF_GEO, M.roof, rx, roofY + roofH / 2, rz, roof, [0, ry, 0], [((w + 1.9) / 2) * Math.SQRT2, roofH, ((d + 1.9) / 2) * Math.SQRT2]);
  } else {
    b.geo(gableRoofGeo(d + 1.8, roofH, w + 1.6), M.roof, rx, roofY, rz, roof, [0, ry + Math.PI / 2, 0]);
  }
  if (rnd() < 0.65) {
    put(M.trim, 0.95, 2.5, 0.95, w * 0.28, 0.65 + H + 1.5, -d * 0.15);
    put(M.roof, 1.15, 0.35, 1.15, w * 0.28, 0.65 + H + 2.8, -d * 0.15, roof);
  }
  // 胖乎乎厚门框 & 童话门廊
  put(M.trim, 1.85, 2.7, 0.36, 0, 0.65 + 1.32, d / 2 + 0.1);
  put(M.wood, 1.25, 2.35, 0.4, 0, 0.65 + 1.18, d / 2 + 0.14);
  put(M.trim, 3.4, 0.4, 2.1, 0, 0.2, d / 2 + 1.0);
  put(M.trim, 0.28, 2.7, 0.28, -1.45, 0.35 + 1.35, d / 2 + 1.75);
  put(M.trim, 0.28, 2.7, 0.28, 1.45, 0.35 + 1.35, d / 2 + 1.75);
  put(M.roof, 3.9, 0.38, 2.4, 0, 3.25, d / 2 + 0.95, roof);
  // 厚框微缩窗户
  for (let f = 0; f < floors; f++) {
    const y = 0.65 + f * fh + 1.7;
    const xs = f === 0 ? [-w * 0.3, w * 0.3] : [-w * 0.3, 0, w * 0.3];
    xs.forEach((lx) => {
      put(M.trim, 1.8, 1.75, 0.28, lx, y, d / 2 + 0.08);
      put(M.window, 1.3, 1.28, 0.34, lx, y, d / 2 + 0.12);
      put(M.trim, 2.0, 0.24, 0.46, lx, y - 0.85, d / 2 + 0.18);
      // 一层窗台木质花箱与缤纷小花（使用坐标确定性选色，不消耗主随机数序列）
      if (f === 0) {
        put(M.wood, 1.56, 0.26, 0.34, lx, y - 1.06, d / 2 + 0.3);
        put(M.hedge, 1.42, 0.16, 0.26, lx, y - 0.88, d / 2 + 0.3);
        const fc = FLOWER_COLORS[Math.abs(Math.round(cx + cz + lx * 3)) % FLOWER_COLORS.length];
        [-0.42, 0, 0.42].forEach((fx) => {
          const [wx, wz] = P(lx + fx, d / 2 + 0.32);
          b.geo(SPHERE_GEO, M.leaf, wx, base + y - 0.76, wz, fc, [0, 0, 0], [0.11, 0.1, 0.11]);
        });
      }
    });
    [-1, 1].forEach((side) => {
      put(M.trim, 0.28, 1.75, 1.8, side * (w / 2 + 0.08), y, 0);
      put(M.window, 0.34, 1.28, 1.3, side * (w / 2 + 0.12), y, 0);
    });
    put(M.window, 1.3, 1.28, 0.34, -w * 0.25, y, -d / 2 - 0.1);
    put(M.window, 1.3, 1.28, 0.34, w * 0.25, y, -d / 2 - 0.1);
  }
  // 车库
  let gx = 0, gSide = 0;
  if (rnd() < 0.5) {
    gSide = rnd() < 0.5 ? -1 : 1;
    gx = gSide * (w / 2 + 1.95);
    put(M.wall, 3.8, 2.9, 5.6, gx, 0.45 + 1.45, d / 2 - 2.8, wall);
    put(M.trim, 4.0, 0.25, 5.8, gx, 0.45 + 2.95, d / 2 - 2.8);
    put(M.concrete, 3.2, 2.2, 0.1, gx, 0.45 + 1.1, d / 2 + 0.02, '#e7e3dc');
    put(M.concrete, 3.2, 0.03, 5.5, gx, 0.03, d / 2 + 2.8, '#b8b2a7');
  }
  // 小路、门前邮箱与树篱
  put(M.paving, 1.2, 0.03, 4.5, 0, 0.03, d / 2 + 3.6);
  put(M.trim, 0.1, 0.92, 0.1, 0.95, 0.46, d / 2 + 4.9);
  put(M.roof, 0.32, 0.24, 0.48, 0.95, 0.98, d / 2 + 4.9, roof);
  const front = d / 2 + 5.6;
  put(M.hedge, 2.6, 0.7, 0.55, -w / 2 + 0.6, 0.35, front);
  put(M.hedge, 2.6, 0.7, 0.55, w / 2 - 0.6, 0.35, front);
  // 碰撞盒
  const ext = [w / 2 + 0.3 + (gSide ? 1.925 : 0), d / 2 + 0.3];
  const [hx, hz] = P(gSide * 1.925, 0);
  const ex = Math.abs(cos) > 0.5 ? ext[0] : ext[1];
  const ez = Math.abs(cos) > 0.5 ? ext[1] : ext[0];
  colliders.push({ minX: hx - ex, maxX: hx + ex, minZ: hz - ez, maxZ: hz + ez });
  // 后院树
  const [tx, tz] = P((rnd() - 0.5) * w, -d / 2 - 3);
  addTree(b, M, tx, tz, 0.9 + rnd() * 0.4, rnd);
}

function addTower(b, mat, M, x, z, w, d, h, rnd, colliders, roofColor = '#6b6f75') {
  b.geo(facadeBoxGeo(w, h, d), mat, x, 0.15 + h / 2, z);
  b.box(M.concrete, w + 0.4, 0.6, d + 0.4, x, 0.15 + h + 0.3, z, roofColor);
  // 屋顶立体女儿墙围边 + 天际夜景微光边线
  const py = 0.15 + h + 0.95;
  b.box(M.concrete, w + 0.56, 0.72, 0.34, x, py, z + d / 2 + 0.06, '#e2e8f0');
  b.box(M.concrete, w + 0.56, 0.72, 0.34, x, py, z - d / 2 - 0.06, '#e2e8f0');
  b.box(M.concrete, 0.34, 0.72, d + 0.2, x + w / 2 + 0.06, py, z, '#e2e8f0');
  b.box(M.concrete, 0.34, 0.72, d + 0.2, x - w / 2 - 0.06, py, z, '#e2e8f0');
  if (h > 28) {
    const ny = 0.15 + h + 1.36;
    b.box(M.neon, w + 0.66, 0.12, 0.14, x, ny, z + d / 2 + 0.18, '#bae6fd', 0, { noShadow: true });
    b.box(M.neon, w + 0.66, 0.12, 0.14, x, ny, z - d / 2 - 0.18, '#bae6fd', 0, { noShadow: true });
    b.box(M.neon, 0.14, 0.12, d + 0.66, x + w / 2 + 0.18, ny, z, '#bae6fd', 0, { noShadow: true });
    b.box(M.neon, 0.14, 0.12, d + 0.66, x - w / 2 - 0.18, ny, z, '#bae6fd', 0, { noShadow: true });
  }
  // 屋顶设备
  for (let k = 0; k < 3; k++) b.box(M.metal, 1.5 + rnd() * 1.5, 1.2, 1.5 + rnd(), x + (rnd() - 0.5) * (w - 3), 0.15 + h + 1.2, z + (rnd() - 0.5) * (d - 3));
  if (h > 45) b.geo(CYL6_GEO, M.metal, x, 0.15 + h + 5, z, null, [0, 0, 0], [0.15, 9, 0.15]);
  // 底部大堂与现代入口雨棚
  b.box(M.glass, w + 0.2, 4, d + 0.2, x, 0.15 + 2, z, null, 0, { noShadow: true });
  b.box(M.darkMetal, Math.min(w * 0.55, 7.5), 0.24, 1.6, x, 0.15 + 4.15, z + d / 2 + 0.85);
  colliders.push({ minX: x - w / 2 - 0.3, maxX: x + w / 2 + 0.3, minZ: z - d / 2 - 0.3, maxZ: z + d / 2 + 0.3 });
}

// ---- 六大功能建筑（独立 Group 以支持点击） ----
function buildFunctionalBuilding(def, M, facadeMats) {
  const g = new THREE.Group();
  const std = (o) => new THREE.MeshStandardMaterial(o);
  const add = (geo, mat, x, y, z, sx = 1, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z); m.scale.set(sx, sy, sz); m.rotation.set(rx, ry, rz);
    m.castShadow = true; m.receiveShadow = true;
    g.add(m);
    return m;
  };
  const box = (mat, w, h, d, x, y, z) => add(UNIT_BOX, mat, x, y, z, w, h, d);
  const accent = std({ color: def.color, roughness: 0.45, metalness: 0.2 });
  const glow = std({ color: def.color, emissive: def.color, emissiveIntensity: 0.8 });
  const white = std({ color: '#f4f4f1', roughness: 0.6 });
  const stone = std({ color: '#e6e0d4', roughness: 0.7 });
  let signY = 5.5, signZ = 15.2, signW = 12, footprint = [14, 14];

  if (def.id === 'talent_center') {
    box(M.glass, 26, 6, 20, 0, 3.15, 3);
    box(white, 26.6, 0.5, 20.6, 0, 6.4, 3);
    add(facadeBoxGeo(18, 46, 15), facadeMats[1], 0, 6.6 + 23, -1);
    box(white, 18.8, 1.2, 15.8, 0, 53.2, -1);
    box(accent, 8, 6, 0.4, 0, 57, -1);
    box(white, 10, 0.4, 5, 0, 4.8, 15.3);
    box(M.darkMetal, 0.25, 4.6, 0.25, -4.6, 2.4, 17.4); box(M.darkMetal, 0.25, 4.6, 0.25, 4.6, 2.4, 17.4);
    signY = 7.6; signZ = 13.15; footprint = [13.5, 13.5];
  } else if (def.id === 'stock_exchange') {
    box(stone, 30, 0.6, 26, 0, 0.45, 0); box(stone, 28, 0.6, 24, 0, 1.05, 0); box(stone, 26, 0.6, 22, 0, 1.65, 0);
    box(stone, 22, 13, 14, 0, 1.95 + 6.5, -3);
    for (let k = 0; k < 8; k++) {
      const x = -10.5 + k * 3;
      add(CYL_GEO, white, x, 1.95 + 5.5, 7, 0.65, 11, 0.65);
      box(white, 1.6, 0.5, 1.6, x, 2.2, 7); box(white, 1.6, 0.5, 1.6, x, 1.95 + 11.2, 7);
    }
    box(white, 25, 1.3, 10, 0, 1.95 + 12, 4);
    add(gableRoofGeo(25, 4, 10.4), white, 0, 1.95 + 12.65, 4);
    box(std({ color: '#d9cfbf', roughness: 0.75 }), 22.5, 1.2, 14.5, 0, 1.95 + 13.6, -3);
    box(glow, 18, 0.9, 0.2, 0, 1.95 + 12, 9.05);
    box(M.window, 3.2, 6, 0.2, 0, 1.95 + 3, 4.05);
    signY = 1.95 + 15; signZ = 9.4; signW = 11; footprint = [15, 13];
  } else if (def.id === 'incubator') {
    const levels = [[28, 24], [22, 18], [16, 12]];
    levels.forEach(([w, d], i) => {
      const y = 0.15 + i * 6.5;
      add(facadeBoxGeo(w, 6, d), facadeMats[3], 0, y + 3, -i * 1.5);
      box(std({ color: '#6f9d45', roughness: 0.95 }), w - 0.4, 0.4, d - 0.4, 0, y + 6.2, -i * 1.5);
      box(white, w + 0.3, 0.3, d + 0.3, 0, y + 6.05, -i * 1.5);
    });
    for (let k = 0; k < 6; k++) {
      const t = add(ICO_GEO, std({ color: '#5e8f3e', roughness: 0.9, flatShading: true }), -10 + k * 4, 7.6, 9, 1, 1, 1);
      t.castShadow = true;
    }
    add(CYL_GEO, glow, 0, 22.5, -3, 3, 0.3, 3);
    signY = 4.8; signZ = 12.2; footprint = [14.5, 12.5];
  } else if (def.id === 'night_market') {
    const red = std({ color: '#b91c1c', roughness: 0.5 });
    const lantern = std({ color: '#ef4444', emissive: '#ff4d2e', emissiveIntensity: 1.2 });
    const bulb = std({ color: '#fff3c4', emissive: '#ffd27a', emissiveIntensity: 1.5 });
    // 牌坊
    box(red, 0.9, 7, 0.9, -7, 3.65, 15); box(red, 0.9, 7, 0.9, 7, 3.65, 15);
    box(red, 17, 0.9, 1.4, 0, 7.4, 15); box(std({ color: '#1f2937' }), 18.5, 0.4, 2.2, 0, 8.1, 15);
    [-4.5, 0, 4.5].forEach((x) => add(SPHERE_GEO, lantern, x, 6.3, 15, 0.45, 0.55, 0.45));
    // 美食大厅
    box(std({ color: '#7c2d12', roughness: 0.7 }), 26, 7, 9, 0, 3.65, -10);
    box(M.window, 22, 3.6, 0.2, 0, 2.8, -5.45);
    add(gableRoofGeo(10.5, 3, 27.5), std({ color: '#1f2937', roughness: 0.6 }), 0, 7.15, -10, 1, 1, 1, 0, Math.PI / 2, 0);
    // 摊位
    const awn = ['#ef4444', '#f59e0b', '#10b981', '#3b82f6', '#ec4899', '#8b5cf6'];
    for (let k = 0; k < 6; k++) {
      [-1, 1].forEach((side) => {
        const x = side * 7.5;
        const z = 9 - k * 3.2;
        if (z < -3) return;
        box(M.wood, 3, 1.1, 2.2, x, 0.7, z);
        const a = add(UNIT_BOX, std({ color: awn[(k + (side > 0 ? 3 : 0)) % 6], roughness: 0.85 }), x - side * 0.3, 2.7, z, 3.4, 0.12, 3);
        a.rotation.z = side * 0.18;
        box(M.darkMetal, 0.08, 2.4, 0.08, x + 1.4, 1.35, z + 1.3); box(M.darkMetal, 0.08, 2.4, 0.08, x - 1.4, 1.35, z + 1.3);
      });
    }
    // 灯串
    for (let k = 0; k < 14; k++) add(SPHERE_GEO, bulb, 0, 4.4 - Math.sin((k / 13) * Math.PI) * 0.6, 13 - k * 1.5, 0.13, 0.13, 0.13);
    signY = 9.4; signZ = 16.25; signW = 10; footprint = [14, 14];
  } else if (def.id === 'hospital') {
    box(white, 28, 15, 12, 0, 0.15 + 7.5, -4);
    box(white, 10, 11, 20, -9, 0.15 + 5.5, -2); box(white, 10, 11, 20, 9, 0.15 + 5.5, -2);
    for (let f = 0; f < 4; f++) {
      box(M.window, 26, 1.4, 0.2, 0, 2.4 + f * 3.5, 2.05);
      box(M.window, 8, 1.2, 0.2, -9, 2.2 + Math.min(f, 2) * 3.5, 8.05);
      box(M.window, 8, 1.2, 0.2, 9, 2.2 + Math.min(f, 2) * 3.5, 8.05);
    }
    const crossMat = std({ color: '#ef4444', emissive: '#ff2d2d', emissiveIntensity: 1.1 });
    box(crossMat, 1.2, 4, 0.4, 0, 12.3, 2.3); box(crossMat, 4, 1.2, 0.4, 0, 12.3, 2.3);
    add(CYL_GEO, std({ color: '#4b5563', roughness: 0.6 }), 0, 15.3, -4, 5, 0.3, 5);
    box(white, 0.6, 0.05, 3.5, -1, 15.5, -4); box(white, 0.6, 0.05, 3.5, 1, 15.5, -4); box(white, 2, 0.05, 0.6, 0, 15.5, -4);
    box(white, 9, 0.5, 5, 0, 4.2, 10.4);
    box(M.glass, 6, 3.6, 0.3, 0, 1.95, 8.1);
    signY = 6.4; signZ = 12.95; footprint = [14.5, 12.5];
  } else if (def.id === 'apartment') {
    box(stone, 24, 6, 20, 0, 3.15, 0);
    box(M.glass, 18, 4, 0.2, 0, 2.6, 10.05);
    add(facadeBoxGeo(15, 54, 15), facadeMats[2], 0, 6.15 + 27, -1);
    const slab = std({ color: '#f2f0ea', roughness: 0.6 });
    const rail = std({ color: '#a7c7dc', roughness: 0.05, metalness: 0.5, transparent: true, opacity: 0.45 });
    for (let f = 0; f < 17; f++) {
      const y = 6.15 + 3 + f * 3.15;
      box(slab, 15.6, 0.25, 1.8, 0, y, 7.4);
      box(rail, 15.6, 1, 0.06, 0, y + 0.6, 8.3);
      box(slab, 1.8, 0.25, 15.6, 8.4, y, -1);
    }
    box(std({ color: '#6f9d45', roughness: 0.95 }), 14.5, 0.5, 14.5, 0, 60.4, -1);
    box(accent, 15.4, 1.2, 15.4, 0, 60.1, -1);
    signY = 7.2; signZ = 10.3; footprint = [12.5, 11.5];
  }

  const sign = makeSignMesh(def, signW);
  sign.position.set(0, signY, signZ);
  g.add(sign);
  g.traverse((o) => { o.userData.buildingId = def.id; });
  return { group: g, footprint, sign };
}

function buildCity(scene, M) {
  const rnd = mulberry32(20461207);
  const b = new StaticBatcher();
  const colliders = [];
  const interactive = [];
  const E = CITY.EXTENT;

  // 地面
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(1200, 1200), M.grassWorld || M.grass);
  ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; ground.userData.isGround = true;
  scene.add(ground);
  const road = new THREE.Mesh(new THREE.PlaneGeometry(E * 2 + 8, E * 2 + 8), M.asphalt);
  road.rotation.x = -Math.PI / 2; road.position.y = 0.02; road.receiveShadow = true; road.userData.isGround = true;
  scene.add(road);

  // 车道虚线与路沿连续白边线
  const nearLine = (t) => ROAD_LINES.some((L) => Math.abs(t - L) < 7);
  ROAD_LINES.forEach((L) => {
    for (let t = -E; t <= E; t += 6) {
      if (nearLine(t)) continue;
      b.box(M.marking, 0.22, 0.02, 2.6, L, 0.035, t, null, 0, { noShadow: true });
      b.box(M.marking, 2.6, 0.02, 0.22, t, 0.035, L, null, 0, { noShadow: true });
    }
    // 两个相邻路口之间的连续路沿白实线
    for (let idx = 0; idx < ROAD_LINES.length - 1; idx++) {
      const mid = (ROAD_LINES[idx] + ROAD_LINES[idx + 1]) / 2;
      const segLen = ROAD_LINES[idx + 1] - ROAD_LINES[idx] - 15.2;
      [-3.55, 3.55].forEach((sideOff) => {
        if (Math.abs(L + sideOff) <= E + 3.8) {
          b.box(M.marking, 0.14, 0.02, segLen, L + sideOff, 0.035, mid, null, 0, { noShadow: true });
          b.box(M.marking, segLen, 0.02, 0.14, mid, 0.035, L + sideOff, null, 0, { noShadow: true });
        }
      });
    }
  });
  // 斑马线、停止线与路口地面导向箭头
  ROAD_LINES.forEach((X) => ROAD_LINES.forEach((Z) => {
    [-1, 1].forEach((s) => {
      const z = Z + s * 5.5;
      if (Math.abs(z) < E) {
        for (let k = 0; k < 6; k++) b.box(M.marking, 0.6, 0.02, 2.4, X - 3 + k * 1.2, 0.036, z, null, 0, { noShadow: true });
        b.box(M.marking, 3.1, 0.02, 0.26, X - s * 1.85, 0.036, Z + s * 7.3, null, 0, { noShadow: true });
        if (Math.abs(Z + s * 12) < E - 4) addRoadArrow(b, M, X - s * 1.95, Z + s * 11.4, s > 0 ? Math.PI : 0);
      }
      const x = X + s * 5.5;
      if (Math.abs(x) < E) {
        for (let k = 0; k < 6; k++) b.box(M.marking, 2.4, 0.02, 0.6, x, 0.036, Z - 3 + k * 1.2, null, 0, { noShadow: true });
        b.box(M.marking, 0.26, 0.02, 3.1, X + s * 7.3, 0.036, Z + s * 1.85, null, 0, { noShadow: true });
        if (Math.abs(X + s * 12) < E - 4) addRoadArrow(b, M, X + s * 11.4, Z + s * 1.95, s > 0 ? -Math.PI / 2 : Math.PI / 2);
      }
    });
  }));

  // 远山
  for (let k = 0; k < 46; k++) {
    const a = (k / 46) * Math.PI * 2 + rnd() * 0.1;
    const r = 340 + rnd() * 140;
    const h = 40 + rnd() * 90;
    const c = new THREE.Color('#6d8a6a').lerp(new THREE.Color('#8ea3b5'), rnd());
    b.geo(CONE_GEO, M.mountain, Math.cos(a) * r, h / 2 - 2, Math.sin(a) * r, c, [0, rnd() * 3, 0], [50 + rnd() * 50, h, 50 + rnd() * 50], { noShadow: true });
  }
  // 城外树林
  for (let k = 0; k < 160; k++) {
    const a = rnd() * Math.PI * 2;
    const r = 132 + rnd() * 120;
    addTree(b, M, Math.cos(a) * r, Math.sin(a) * r, 1 + rnd() * 0.8, rnd, 0);
  }

  const towerMats = [
    makeFacadeTextures('#d6d3cd', '#6f93b0', 11, 'grid'),
    makeFacadeTextures('#aeb7c2', '#35567a', 12, 'band'),
    makeFacadeTextures('#ece4d6', '#8aa5bb', 13, 'grid'),
    makeFacadeTextures('#8f99a4', '#24384f', 14, 'band'),
  ].map(({ map, emissiveMap }) => new THREE.MeshStandardMaterial({ map, emissiveMap, emissive: '#ffffff', emissiveIntensity: 0, roughness: 0.35, metalness: 0.35 }));

  const doorRings = [];
  const buildingGroups = {};
  const buildingSigns = [];

  for (let i = -CITY.N; i <= CITY.N; i++) {
    for (let j = -CITY.N; j <= CITY.N; j++) {
      const cx = blockCenter(i), cz = blockCenter(j);
      const type = blockType(i, j);
      const BH = CITY.BLOCK_HALF, IH = CITY.INNER_HALF;
      // 人行道底座
      b.box(M.sidewalk, BH * 2, CITY.CURB, BH * 2, cx, CITY.CURB / 2, cz, null, 0, { noShadow: true });
      b.box(M.curb, BH * 2 + 0.3, 0.12, 0.3, cx, 0.06, cz - BH, null, 0, { noShadow: true });
      b.box(M.curb, BH * 2 + 0.3, 0.12, 0.3, cx, 0.06, cz + BH, null, 0, { noShadow: true });
      b.box(M.curb, 0.3, 0.12, BH * 2 + 0.3, cx - BH, 0.06, cz, null, 0, { noShadow: true });
      b.box(M.curb, 0.3, 0.12, BH * 2 + 0.3, cx + BH, 0.06, cz, null, 0, { noShadow: true });
      const grassy = type === 'suburb' || type === 'park' || type === 'incubator' || type === 'hospital';
      b.box(grassy ? M.grass : M.paving, IH * 2, 0.04, IH * 2, cx, CITY.CURB + 0.02, cz, null, 0, { noShadow: true });

      // 路灯：每边两盏
      [-11, 11].forEach((t) => {
        addStreetLight(b, M, cx + t, cz + BH - 0.6, 0);
        addStreetLight(b, M, cx + t, cz - BH + 0.6, Math.PI);
        addStreetLight(b, M, cx + BH - 0.6, cz + t, Math.PI / 2);
        addStreetLight(b, M, cx - BH + 0.6, cz + t, -Math.PI / 2);
      });
      // 行道树
      if (type !== 'downtown') {
        [-4.5, 4.5].forEach((t) => {
          addTree(b, M, cx + t, cz + BH - 2.4, 0.85, rnd);
          addTree(b, M, cx + t, cz - BH + 2.4, 0.85, rnd);
          addTree(b, M, cx + BH - 2.4, cz + t, 0.85, rnd);
          addTree(b, M, cx - BH + 2.4, cz + t, 0.85, rnd);
        });
      }

      if (type === 'suburb') {
        [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([qx, qz]) => {
          const lx = cx + qx * 8.5, lz = cz + qz * 8.5;
          const ry = qz > 0 ? 0 : Math.PI;
          addHouse(b, M, lx, lz - qz * 1.5, ry, rnd, colliders);
        });
      } else if (type === 'downtown') {
        const layout = rnd();
        if (layout < 0.35) {
          const h = 50 + rnd() * 40;
          addTower(b, towerMats[Math.floor(rnd() * 4)], M, cx, cz, 22, 22, h, rnd, colliders);
        } else {
          [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([qx, qz]) => {
            if (rnd() < 0.12) { addTree(b, M, cx + qx * 8, cz + qz * 8, 1.2, rnd); return; }
            const h = 16 + Math.pow(rnd(), 1.5) * 56;
            addTower(b, towerMats[Math.floor(rnd() * 4)], M, cx + qx * 8, cz + qz * 8, 12 + rnd() * 2, 12 + rnd() * 2, h, rnd, colliders);
          });
        }
      } else if (type === 'park') {
        const pond = new THREE.Mesh(new THREE.CircleGeometry(1, 40), M.water);
        pond.rotation.x = -Math.PI / 2; pond.scale.set(9, 6, 1); pond.position.set(cx - 2, CITY.CURB + 0.06, cz + 2);
        pond.receiveShadow = true; scene.add(pond);
        b.geo(CYL_GEO, M.stone, cx - 2, CITY.CURB + 0.04, cz + 2, null, [0, 0, 0], [9.6, 0.1, 6.6], { noShadow: true });
        colliders.push({ minX: cx - 11, maxX: cx + 7, minZ: cz - 4, maxZ: cz + 8 });
        b.box(M.paving, 2.5, 0.05, IH * 2, cx + 10, CITY.CURB + 0.05, cz, null, 0, { noShadow: true });
        b.box(M.paving, IH * 2, 0.05, 2.5, cx, CITY.CURB + 0.05, cz - 9, null, 0, { noShadow: true });
        for (let k = 0; k < 22; k++) {
          const x = cx + (rnd() - 0.5) * 32, z = cz + (rnd() - 0.5) * 32;
          if (Math.abs(x - (cx - 2)) < 11 && Math.abs(z - (cz + 2)) < 8) continue;
          if (Math.abs(x - (cx + 10)) < 2.5 || Math.abs(z - (cz - 9)) < 2.5) continue;
          addTree(b, M, x, z, 1 + rnd() * 0.5, rnd);
        }
        [-12, -4, 4, 12].forEach((t) => addBench(b, M, cx + t, cz - 11, 0));
        // 凉亭
        for (let k = 0; k < 6; k++) { const a = (k / 6) * Math.PI * 2; b.geo(CYL6_GEO, M.trim, cx + 10 + Math.cos(a) * 2.4, CITY.CURB + 1.5, cz + 10 + Math.sin(a) * 2.4, null, [0, 0, 0], [0.12, 3, 0.12]); }
        b.geo(new THREE.ConeGeometry(3.4, 1.8, 6), M.roof, cx + 10, CITY.CURB + 3.9, cz + 10, '#7a3b2e');
      } else if (type === 'shops') {
        const awn = ['#ef4444', '#10b981', '#3b82f6', '#f59e0b'];
        const walls = ['#f2d7d0', '#e8dcc8', '#cfe0e8', '#efe3c2'];
        for (let k = 0; k < 4; k++) {
          const z = cz - 12.75 + k * 8.5;
          const x = cx - 10;
          b.box(M.wall, 9, 7, 8.2, x, 0.15 + 3.5, z, walls[k]);
          b.box(M.trim, 9.4, 0.4, 8.6, x, 0.15 + 7.2, z);
          b.box(M.window, 0.15, 2.6, 6, x - 4.55, 0.15 + 1.6, z);
          b.box(M.window, 0.15, 1.3, 1.4, x - 4.55, 0.15 + 5, z - 2); b.box(M.window, 0.15, 1.3, 1.4, x - 4.55, 0.15 + 5, z + 2);
          b.geo(UNIT_BOX, M.fabric, x - 5.3, 0.15 + 3.2, z, awn[k], [0, 0, -0.35], [1.8, 0.1, 7.6]);
          b.box(M.neon, 0.2, 0.9, 4.6, x - 4.62, 0.15 + 3.9, z, awn[k], 0, { noShadow: true });
          colliders.push({ minX: x - 4.8, maxX: x + 4.8, minZ: z - 4.3, maxZ: z + 4.3 });
        }
        // 停车场
        for (let k = 0; k < 6; k++) b.box(M.marking, 4.6, 0.02, 0.15, cx + 9, CITY.CURB + 0.05, cz - 12 + k * 4.8, null, 0, { noShadow: true });
      } else if (type === 'plaza') {
        // 广场铺装环
        b.geo(new THREE.CylinderGeometry(13, 13, 0.05, 48), M.concrete, cx, CITY.CURB + 0.04, cz, '#c7b9a3', [0, 0, 0], [1, 1, 1], { noShadow: true });
        b.geo(new THREE.CylinderGeometry(9, 9, 0.06, 48), M.concrete, cx, CITY.CURB + 0.05, cz, '#ddd3c3', [0, 0, 0], [1, 1, 1], { noShadow: true });
        // 喷泉
        b.geo(new THREE.CylinderGeometry(4.6, 4.8, 0.8, 40), M.stone, cx, CITY.CURB + 0.4, cz);
        b.geo(new THREE.CylinderGeometry(0.7, 0.9, 2.6, 16), M.stone, cx, CITY.CURB + 1.3, cz);
        b.geo(new THREE.CylinderGeometry(2.1, 1.2, 0.4, 32), M.stone, cx, CITY.CURB + 2.6, cz);
        b.geo(new THREE.CylinderGeometry(0.35, 0.45, 1.4, 12), M.stone, cx, CITY.CURB + 3.4, cz);
        b.geo(new THREE.CylinderGeometry(1, 0.6, 0.3, 24), M.stone, cx, CITY.CURB + 4.1, cz);
        const water = new THREE.Mesh(new THREE.CircleGeometry(4.3, 40), M.water);
        water.rotation.x = -Math.PI / 2; water.position.set(cx, CITY.CURB + 0.72, cz); scene.add(water);
        colliders.push({ minX: cx - 4.9, maxX: cx + 4.9, minZ: cz - 4.9, maxZ: cz + 4.9 });
        // 花坛与长椅
        [[-12, -12], [12, -12], [-12, 12], [12, 12]].forEach(([x, z]) => {
          b.box(M.stone, 4.2, 0.6, 4.2, cx + x, CITY.CURB + 0.3, cz + z);
          b.box(M.hedge, 3.6, 0.5, 3.6, cx + x, CITY.CURB + 0.7, cz + z);
          addTree(b, M, cx + x, cz + z, 1.2, rnd, CITY.CURB + 0.6);
          colliders.push({ minX: cx + x - 2.2, maxX: cx + x + 2.2, minZ: cz + z - 2.2, maxZ: cz + z + 2.2 });
        });
        [[0, 10.5, Math.PI], [10.5, 0, -Math.PI / 2], [-10.5, 0, Math.PI / 2]].forEach(([x, z, r]) => addBench(b, M, cx + x + (x === 0 ? 3 : 0), cz + z + (z === 0 ? 3 : 0), r));
        // 广场喷泉喷射曲线水弧
        for (let k = 0; k < 4; k++) {
          const a = (k / 4) * Math.PI * 2;
          const jetCurve = new THREE.CatmullRomCurve3([
            new THREE.Vector3(cx, CITY.CURB + 4.1, cz),
            new THREE.Vector3(cx + Math.cos(a) * 1.4, CITY.CURB + 4.9, cz + Math.sin(a) * 1.4),
            new THREE.Vector3(cx + Math.cos(a) * 2.8, CITY.CURB + 2.6, cz + Math.sin(a) * 2.8),
            new THREE.Vector3(cx + Math.cos(a) * 3.6, CITY.CURB + 0.72, cz + Math.sin(a) * 3.6),
          ]);
          const jet = new THREE.Mesh(new THREE.TubeGeometry(jetCurve, 18, 0.08, 8, false), M.water);
          scene.add(jet);
        }
        // 巨幕支柱
        b.box(M.darkMetal, 0.6, 6, 0.6, cx - 6.5, CITY.CURB + 3, cz - 14);
        b.box(M.darkMetal, 0.6, 6, 0.6, cx + 6.5, CITY.CURB + 3, cz - 14);
        b.box(M.darkMetal, 15, 8, 0.6, cx, CITY.CURB + 9, cz - 14.35);
        colliders.push({ minX: cx - 7.2, maxX: cx + 7.2, minZ: cz - 14.8, maxZ: cz - 13.4 });
      } else {
        // 功能建筑
        const def = BUILDINGS_LIST.find((d) => d.id === type);
        const { group, footprint, sign } = buildFunctionalBuilding(def, M, towerMats);
        group.position.set(cx, 0, cz);
        group.rotation.y = Math.atan2(def.facing[0], def.facing[1]);
        scene.add(group);
        interactive.push(group);
        buildingGroups[def.id] = group;
        buildingSigns.push(sign);
        const rotated = Math.abs(def.facing[0]) > 0;
        const fx = rotated ? footprint[1] : footprint[0];
        const fz = rotated ? footprint[0] : footprint[1];
        colliders.push({ minX: cx - fx, maxX: cx + fx, minZ: cz - fz, maxZ: cz + fz });
        // 入口光环
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(1.15, 1.5, 48),
          new THREE.MeshBasicMaterial({ color: def.color, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false })
        );
        ring.rotation.x = -Math.PI / 2;
        ring.position.set(def.door[0], CITY.CURB + 0.03, def.door[1]);
        ring.userData = { buildingId: def.id, baseColor: def.color };
        scene.add(ring);
        doorRings.push(ring);
        // 周边点缀
        for (let k = 0; k < 4; k++) {
          const a = rnd() * Math.PI * 2;
          addTree(b, M, cx + Math.cos(a) * 15.5 * (k % 2 ? 1 : -1), cz + Math.sin(a) * 15.5, 0.9, rnd);
        }
      }
    }
  }

  // ---- 独立种子的微缩街道家具与绿化点缀（全部走 StaticBatcher 合批，零额外 Draw Call，自动避让共创地块与门口） ----
  const dRnd = mulberry32(20469988);
  const isClearSpot = (wx, wz, minR = 4.6) => {
    if (CITY_PLOTS.some((p) => Math.hypot(p.pos[0] - wx, p.pos[1] - wz) < minR)) return false;
    if (BUILDINGS_LIST.some((d) => Math.hypot(d.door[0] - wx, d.door[1] - wz) < minR)) return false;
    return true;
  };

  // 4 座主干道微缩玻璃公交站亭
  [
    [-18.8, -6.5, -Math.PI / 2],
    [29.2, 11.5, -Math.PI / 2],
    [-56.5, -29.2, 0],
    [56.5, -29.2, 0],
  ].forEach(([bx, bz, bry]) => {
    if (isClearSpot(bx, bz, 4.8)) addBusStop(b, M, bx, bz, bry, colliders);
  });

  // 各街区人行道分类垃圾桶、街角消防栓、商业街花箱与郊区/公园缤纷花灌木
  for (let i = -CITY.N; i <= CITY.N; i++) {
    for (let j = -CITY.N; j <= CITY.N; j++) {
      const cx = blockCenter(i), cz = blockCenter(j);
      const type = blockType(i, j);
      const BH = CITY.BLOCK_HALF;

      // 街角红色消防栓（隔街区点缀，显得精致不杂乱）
      if ((i + j) % 2 === 0) {
        const hx = cx + BH - 1.35, hz = cz + BH - 1.35;
        if (isClearSpot(hx, hz, 3.8)) addHydrant(b, M, hx, hz);
      }

      // 商业街、广场、公园与功能建筑街区的人行道分类垃圾桶 & 花箱
      if (type !== 'suburb') {
        const bx = cx - 7.8, bz = cz + BH - 1.25;
        if (isClearSpot(bx, bz, 4.2)) addTrashBin(b, M, bx, bz, 0);
      }
      if (type === 'shops' || type === 'plaza' || type === 'downtown') {
        [-8.5, 8.5].forEach((off) => {
          const px = cx - BH + 1.4, pz = cz + off;
          if (isClearSpot(px, pz, 4.4)) addPlanterBox(b, M, px, pz, Math.PI / 2, dRnd);
        });
      }

      // 郊区住宅庭院与城市公园草坪点缀圆润小灌木与五彩花丛
      if (type === 'suburb') {
        for (let k = 0; k < 5; k++) {
          const fx = cx + (dRnd() - 0.5) * 30;
          const fz = cz + (dRnd() - 0.5) * 30;
          if (Math.abs(fx - cx) < 2.2 || Math.abs(fz - cz) < 2.2) continue;
          const blocked = colliders.some((c) => fx > c.minX - 0.8 && fx < c.maxX + 0.8 && fz > c.minZ - 0.8 && fz < c.maxZ + 0.8);
          if (!blocked && isClearSpot(fx, fz, 3.5)) addFlowerBush(b, M, fx, fz, dRnd);
        }
      } else if (type === 'park') {
        for (let k = 0; k < 10; k++) {
          const fx = cx + (dRnd() - 0.5) * 30;
          const fz = cz + (dRnd() - 0.5) * 30;
          if (Math.abs(fx - (cx - 2)) < 11.5 && Math.abs(fz - (cz + 2)) < 8.5) continue;
          if (Math.abs(fx - (cx + 10)) < 2.8 || Math.abs(fz - (cz - 9)) < 2.8) continue;
          if (isClearSpot(fx, fz, 4.2)) addFlowerBush(b, M, fx, fz, dRnd);
        }
      }
    }
  }

  b.build(scene);

  // 巨幕屏幕 + 全息脉冲边框（星夜结算预警 75s~90s 脉冲闪烁）
  const jumboCanvas = makeCanvas(1600, 512);
  const jumboTex = srgb(new THREE.CanvasTexture(jumboCanvas));
  const jumbo = new THREE.Mesh(
    new THREE.PlaneGeometry(14, 7),
    new THREE.MeshStandardMaterial({ map: jumboTex, emissive: '#ffffff', emissiveMap: jumboTex, emissiveIntensity: 0.85, roughness: 0.25 })
  );
  jumbo.position.set(0, CITY.CURB + 9, -14.0);
  scene.add(jumbo);

  const jumboFrameMat = new THREE.MeshStandardMaterial({
    color: '#38bdf8',
    emissive: '#38bdf8',
    emissiveIntensity: 0.55,
    roughness: 0.2,
    metalness: 0.3,
  });
  const jumboFrameGroup = new THREE.Group();
  jumboFrameGroup.position.set(0, CITY.CURB + 9, -14.08);
  const fTop = new THREE.Mesh(new THREE.BoxGeometry(14.7, 0.32, 0.26), jumboFrameMat); fTop.position.y = 3.66;
  const fBot = new THREE.Mesh(new THREE.BoxGeometry(14.7, 0.32, 0.26), jumboFrameMat); fBot.position.y = -3.66;
  const fL = new THREE.Mesh(new THREE.BoxGeometry(0.32, 7.64, 0.26), jumboFrameMat); fL.position.x = -7.2;
  const fR = new THREE.Mesh(new THREE.BoxGeometry(0.32, 7.64, 0.26), jumboFrameMat); fR.position.x = 7.2;
  jumboFrameGroup.add(fTop, fBot, fL, fR);
  scene.add(jumboFrameGroup);

  // 梦幻星夜穹顶点阵（75s ~ 90s 渐显）
  const starCount = 260;
  const starPos = new Float32Array(starCount * 3);
  for (let s = 0; s < starCount; s++) {
    const theta = rnd() * Math.PI * 2;
    const phi = rnd() * Math.PI * 0.42;
    const r = 340 + rnd() * 50;
    starPos[s * 3] = r * Math.sin(phi) * Math.cos(theta);
    starPos[s * 3 + 1] = Math.max(45, r * Math.cos(phi));
    starPos[s * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
  const starMat = new THREE.PointsMaterial({ color: '#fef9c3', size: 2.6, transparent: true, opacity: 0, fog: false, depthWrite: false });
  const stars = new THREE.Points(starGeo, starMat);
  scene.add(stars);

  // 墓碑区容器
  const tombGroup = new THREE.Group();
  tombGroup.position.set(-15, CITY.CURB, 4);
  scene.add(tombGroup);

  // 圆润甲壳虫曲线玩具车流
  const carChassisGeo = capsuleGeo(0.55, 2.5, 16).rotateX(Math.PI / 2);
  const carGeos = (() => {
    const make = (list) => {
      const tb = new StaticBatcher();
      const dummyMat = new THREE.MeshBasicMaterial();
      list.forEach(([geo, x, y, z, sx, sy, sz, rx = 0, rz = 0]) => tb.geo(geo, dummyMat, x, y, z, null, [rx, 0, rz], [sx, sy, sz]));
      const tmp = new THREE.Group();
      tb.build(tmp);
      return tmp.children[0].geometry;
    };
    return {
      body: make([[carChassisGeo, 0, 0.72, 0, 1.85, 0.9, 1.15]]),
      cabin: make([[SPHERE_GEO, 0, 1.16, -0.15, 0.92, 0.65, 1.32]]),
      wheels: make([[CYL_GEO, -0.96, 0.38, 1.15, 0.38, 0.28, 0.38, 0, Math.PI / 2], [CYL_GEO, 0.96, 0.38, 1.15, 0.38, 0.28, 0.38, 0, Math.PI / 2], [CYL_GEO, -0.96, 0.38, -1.15, 0.38, 0.28, 0.38, 0, Math.PI / 2], [CYL_GEO, 0.96, 0.38, -1.15, 0.38, 0.28, 0.38, 0, Math.PI / 2]]),
      head: make([[SPHERE_GEO, -0.58, 0.78, 1.92, 0.22, 0.22, 0.14], [SPHERE_GEO, 0.58, 0.78, 1.92, 0.22, 0.22, 0.14]]),
      tail: make([[SPHERE_GEO, -0.58, 0.78, -1.92, 0.2, 0.18, 0.12], [SPHERE_GEO, 0.58, 0.78, -1.92, 0.2, 0.18, 0.12]]),
    };
  })();
  const paintColors = ['#f43f5e', '#0ea5e9', '#facc15', '#10b981', '#a855f7', '#f97316', '#ec4899', '#3b82f6'];
  const paints = paintColors.map((c) => clayMat(c, { roughness: 0.2, clearcoat: 0.95 }));
  const carGlass = clayMat('#1e293b', { roughness: 0.08, clearcoat: 1.0 });
  const tire = clayMat('#1f2937', { roughness: 0.7, clearcoat: 0.2 });
  const headMat = clayMat('#fef9c3', { emissive: '#fde047', emissiveIntensity: 0.45 });
  const tailMat = clayMat('#ef4444', { emissive: '#f43f5e', emissiveIntensity: 0.65 });
  const cars = [];
  for (let k = 0; k < 26; k++) {
    const g = new THREE.Group();
    const parts = [[carGeos.body, paints[k % paints.length]], [carGeos.cabin, carGlass], [carGeos.wheels, tire], [carGeos.head, headMat], [carGeos.tail, tailMat]];
    parts.forEach(([geo, mat]) => { const m = new THREE.Mesh(geo, mat); m.castShadow = true; g.add(m); });
    const axis = k % 2 === 0 ? 'z' : 'x';
    const line = ROAD_LINES[1 + Math.floor(rnd() * 4)];
    const dir = rnd() < 0.5 ? 1 : -1;
    const car = { group: g, axis, line, dir, t: (rnd() - 0.5) * 2 * E, speed: 9 + rnd() * 6 };
    scene.add(g);
    cars.push(car);
  }

  // 云
  const clouds = [];
  const cloudMat = clayMat('#ffffff', { roughness: 0.6, clearcoat: 0.2, emissive: '#ffffff', emissiveIntensity: 0.15 });
  for (let k = 0; k < 14; k++) {
    const cg = new THREE.Group();
    const n = 4 + Math.floor(rnd() * 4);
    for (let q = 0; q < n; q++) {
      const m = new THREE.Mesh(ICO_GEO, cloudMat);
      const s = 6 + rnd() * 8;
      m.scale.set(s * 1.4, s * 0.6, s);
      m.position.set((q - n / 2) * 7 + rnd() * 3, rnd() * 3, rnd() * 6);
      cg.add(m);
    }
    cg.position.set((rnd() - 0.5) * 600, 110 + rnd() * 50, (rnd() - 0.5) * 600);
    scene.add(cg);
    clouds.push(cg);
  }

  return { colliders, interactive, doorRings, buildingGroups, buildingSigns, jumbo: { canvas: jumboCanvas, tex: jumboTex, frameMat: jumboFrameMat }, starMat, tombGroup, cars, clouds, towerMats };
}

// 地面高度（街区人行道抬高）
function groundHeightAt(x, z) {
  const P = CITY.PITCH;
  const i = Math.round(x / P), j = Math.round(z / P);
  if (Math.abs(i) > CITY.N || Math.abs(j) > CITY.N) return 0;
  return Math.abs(x - i * P) <= CITY.BLOCK_HALF && Math.abs(z - j * P) <= CITY.BLOCK_HALF ? CITY.CURB : 0.02;
}

// 行人路网节点（人行道交点）
function randomSidewalkNode(rnd = Math.random) {
  const i = Math.floor(rnd() * 5) - 2, j = Math.floor(rnd() * 5) - 2;
  const o = CITY.BLOCK_HALF - 1.5;
  return { x: i * CITY.PITCH + (rnd() < 0.5 ? -o : o), z: j * CITY.PITCH + (rnd() < 0.5 ? -o : o) };
}
function nearbySidewalkNode(x, z, rnd = Math.random) {
  const o = CITY.BLOCK_HALF - 1.5;
  const i = clamp(Math.round(x / CITY.PITCH) + Math.floor(rnd() * 3) - 1, -2, 2);
  const j = clamp(Math.round(z / CITY.PITCH) + Math.floor(rnd() * 3) - 1, -2, 2);
  return { x: i * CITY.PITCH + (rnd() < 0.5 ? -o : o), z: j * CITY.PITCH + (rnd() < 0.5 ? -o : o) };
}


// ============================================================================
// 4. Q版 1.5 头身盲盒手办角色建模 (Pop-Mart Chibi Vinyl Toy) + 步迹特效
// ============================================================================

const HG = {
  // 1.5头身盲盒比例：总高 ~1.62m，头部直径 ~0.82m（占身高 50%）
  head: new THREE.SphereGeometry(0.41, 36, 28),
  hairTop: new THREE.SphereGeometry(0.435, 36, 20, 0, Math.PI * 2, 0, Math.PI * 0.56),
  torso: capsuleGeo(0.24, 0.24, 24),
  leg: capsuleGeo(0.095, 0.16, 18),
  shoe: new THREE.SphereGeometry(0.115, 18, 14),
  arm: capsuleGeo(0.082, 0.16, 16),
  hand: new THREE.SphereGeometry(0.086, 16, 12),
  eyeOuter: new THREE.SphereGeometry(0.072, 18, 14),
  eyeGlow: new THREE.SphereGeometry(0.048, 14, 12),
  sparkBig: new THREE.SphereGeometry(0.022, 10, 8),
  sparkSmall: new THREE.SphereGeometry(0.011, 8, 6),
};
const SHIRT_COLORS = ['#f9a8d4', '#7dd3fc', '#fcd34d', '#a7f3d0', '#c4b5fd', '#fdba74', '#fda4af', '#93c5fd', '#bbf7d0'];
const PANTS_COLORS = ['#64748b', '#7c6f64', '#475569', '#94a3b8', '#6b7280', '#78716c'];

function outfitFor(skinId, topColor) {
  switch (skinId) {
    case 'skin_samurai': return { shirt: '#312e81', inner: '#f87171', pants: '#1e293b', shoes: '#18181b', sole: '#fca5a5', metal: 0.25 };
    case 'skin_astronaut': return { shirt: '#f8fafc', inner: '#bae6fd', pants: '#e2e8f0', shoes: '#94a3b8', sole: '#7dd3fc', metal: 0.1 };
    case 'skin_mecha_neko': return { shirt: '#f472b6', inner: '#fdf2f8', pants: '#7e22ce', shoes: '#fb7185', sole: '#ffffff', metal: 0.18 };
    case 'skin_gold_tycoon': return { shirt: '#fde047', inner: '#1e293b', pants: '#facc15', shoes: '#1f2937', sole: '#fef08a', metal: 0.85, rough: 0.22 };
    default: return { shirt: topColor || '#7dd3fc', inner: '#fffaf2', pants: '#64748b', shoes: '#ffffff', sole: '#fde68a', metal: 0.02 };
  }
}

function createHuman({ look, skinId = null, outfit = null, halo = false, scale = 1 }) {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const of = outfit || outfitFor(skinId, look.topColor);

  // 粘土/搪胶盲盒 SSS 清漆材质
  const skin = clayMat(look.skinTone, { roughness: 0.38, clearcoat: 0.55, sheen: 0.5, sheenColor: '#ffe4d6' });
  const shirt = clayMat(of.shirt, { roughness: of.rough ?? 0.4, metalness: of.metal || 0, clearcoat: 0.52 });
  const innerM = clayMat(of.inner || '#fffaf2', { roughness: 0.42, clearcoat: 0.45 });
  const pants = clayMat(of.pants, { roughness: of.rough ?? 0.45, metalness: (of.metal || 0) * 0.6, clearcoat: 0.42 });
  const shoeM = clayMat(of.shoes, { roughness: 0.34, clearcoat: 0.65 });
  const soleM = clayMat(of.sole || '#fffaf2', { roughness: 0.4, clearcoat: 0.5 });
  const hairM = clayMat(look.hairColor, { roughness: 0.34, clearcoat: 0.65, sheen: 0.45 });
  const eyeDark = clayMat('#1a1625', { roughness: 0.06, clearcoat: 1.0 });
  const eyeGrad = clayMat('#4f46e5', { roughness: 0.1, clearcoat: 0.9, emissive: '#6366f1', emissiveIntensity: 0.25 });
  const whiteGloss = clayMat('#ffffff', { roughness: 0.08, clearcoat: 1.0, emissive: '#ffffff', emissiveIntensity: 0.35 });
  const blushM = new THREE.MeshBasicMaterial({ color: '#fb7185', transparent: true, opacity: 0.34, depthWrite: false });
  const mouthM = clayMat('#e11d48', { roughness: 0.35, clearcoat: 0.6 });

  const mk = (geo, mat, parent, x, y, z, sx = 1, sy = 1, sz = 1) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z); m.scale.set(sx, sy, sz); m.castShadow = true; m.receiveShadow = true;
    parent.add(m);
    return m;
  };

  // 0. 脚底柔和接触阴影 (Contact Shadow)
  const shadowDisc = new THREE.Mesh(
    new THREE.PlaneGeometry(0.95, 0.95),
    new THREE.MeshBasicMaterial({ map: getContactShadowTex(), transparent: true, depthWrite: false })
  );
  shadowDisc.rotation.x = -Math.PI / 2;
  shadowDisc.position.y = 0.015;
  root.add(shadowDisc);

  // 1. 胖乎乎短腿与圆润面包鞋
  const legs = [-1, 1].map((s) => {
    const pivot = new THREE.Group();
    pivot.position.set(s * 0.135, 0.35, 0);
    body.add(pivot);
    mk(HG.leg, pants, pivot, 0, -0.13, 0);
    mk(HG.shoe, shoeM, pivot, 0, -0.27, 0.045, 0.95, 0.72, 1.25);
    mk(CYL_GEO, soleM, pivot, 0, -0.325, 0.045, 0.105, 0.035, 0.135);
    return pivot;
  });

  // 2. 圆滚滚梨形潮玩躯干 + 奶油领结/翻领 + 纽扣
  mk(HG.torso, shirt, body, 0, 0.56, 0, 1.08, 1.0, 0.96);
  const collar = mk(new THREE.TorusGeometry(0.18, 0.055, 12, 24), innerM, body, 0, 0.77, 0);
  collar.rotation.x = Math.PI / 2;
  // 可爱前襟双纽扣
  mk(SPHERE_GEO, soleM, body, 0, 0.62, 0.24, 0.032, 0.032, 0.02);
  mk(SPHERE_GEO, soleM, body, 0, 0.51, 0.25, 0.032, 0.032, 0.02);

  // 3. 极度圆润的短胖小手臂（胶囊 + 圆球小手）
  const arms = [-1, 1].map((s) => {
    const pivot = new THREE.Group();
    pivot.position.set(s * 0.28, 0.69, 0);
    pivot.rotation.z = s * 0.22;
    body.add(pivot);
    mk(HG.arm, shirt, pivot, 0, -0.12, 0);
    mk(HG.hand, skin, pivot, 0, -0.25, 0.015);
    return pivot;
  });

  // 4. 占身高 50% 的超大圆润盲盒头部
  const head = new THREE.Group();
  head.position.set(0, 1.15, 0);
  body.add(head);
  mk(HG.head, skin, head, 0, 0, 0, 1.04, 0.98, 1.0);
  // 胖嘟嘟左右圆耳朵
  [-1, 1].forEach((s) => {
    mk(SPHERE_GEO, skin, head, s * 0.41, -0.02, -0.02, 0.088, 0.095, 0.068);
  });

  // 5. 渐变大眼睛（双高光瞳孔 + 眨眼动画）+ 半透明粉嫩腮红 + 微笑小嘴
  const eyeGroups = [-1, 1].map((s) => {
    const eg = new THREE.Group();
    eg.position.set(s * 0.145, -0.01, 0.365);
    eg.rotation.y = s * 0.24;
    head.add(eg);
    mk(HG.eyeOuter, eyeDark, eg, 0, 0, 0, 0.92, 1.15, 0.52);
    mk(HG.eyeGlow, eyeGrad, eg, 0, -0.022, 0.022, 0.9, 0.85, 0.45);
    mk(HG.sparkBig, whiteGloss, eg, -0.022, 0.03, 0.038);
    mk(HG.sparkSmall, whiteGloss, eg, 0.024, -0.028, 0.036);
    // 粉嫩半透明腮红椭圆
    const bl = new THREE.Mesh(new THREE.CircleGeometry(0.065, 18), blushM);
    bl.position.set(s * 0.23, -0.105, 0.345);
    bl.rotation.y = s * 0.48;
    bl.scale.set(1.25, 0.72, 1);
    head.add(bl);
    return eg;
  });
  // 可爱微笑小嘴巴
  const smile = mk(new THREE.TorusGeometry(0.042, 0.011, 10, 20, Math.PI), mouthM, head, 0, -0.105, 0.395);
  smile.rotation.z = Math.PI;

  // 6. 立体盲盒发型 + 弹性呆毛 (Ahoge)
  const ahogeGroup = new THREE.Group();
  ahogeGroup.position.set(0, 0.41, 0.02);
  head.add(ahogeGroup);
  if (skinId !== 'skin_astronaut') {
    const top = mk(HG.hairTop, hairM, head, 0, 0.03, -0.01, 1.04, 1.0, 1.03);
    top.rotation.x = -0.22;
    mk(SPHERE_GEO, hairM, head, 0, -0.02, -0.09, 0.41, 0.39, 0.36);
    // 蓬松大刘海
    [-0.18, -0.06, 0.06, 0.18].forEach((bx, idx) => {
      const b = mk(capsuleGeo(0.072, 0.12, 12), hairM, head, bx, 0.24 - (idx % 2) * 0.02, 0.32, 1.05, 1, 0.65);
      b.rotation.z = bx * 1.1;
      b.rotation.x = 0.22;
    });
    // 两侧圆润鬓角
    [-1, 1].forEach((s) => {
      mk(capsuleGeo(0.078, 0.2, 12), hairM, head, s * 0.36, -0.04, 0.1, 0.9, 1, 0.85);
    });
    // Q弹呆毛曲线
    const ahogeCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0.04, 0.13, 0.02),
      new THREE.Vector3(0.14, 0.17, 0.04),
      new THREE.Vector3(0.18, 0.11, 0.02),
    ]);
    mk(new THREE.TubeGeometry(ahogeCurve, 16, 0.024, 10, false), hairM, ahogeGroup, 0, 0, 0);

    if (look.hairStyle === 'long') {
      mk(capsuleGeo(0.32, 0.36, 18), hairM, head, 0, -0.34, -0.2, 1.18, 1, 0.62);
    } else if (look.hairStyle === 'bob') {
      mk(capsuleGeo(0.38, 0.16, 18), hairM, head, 0, -0.18, -0.1, 1.08, 1, 0.88);
    } else if (look.hairStyle === 'ponytail') {
      mk(new THREE.TorusGeometry(0.085, 0.025, 10, 18), clayMat('#fb7185'), head, 0, 0.18, -0.4);
      const tail = mk(capsuleGeo(0.13, 0.32, 14), hairM, head, 0, -0.04, -0.5, 1, 1, 0.9);
      tail.rotation.x = 0.4;
    } else if (look.hairStyle === 'bun') {
      mk(SPHERE_GEO, hairM, head, 0, 0.43, -0.15, 0.18, 0.16, 0.18);
      const band = mk(new THREE.TorusGeometry(0.15, 0.028, 10, 20), clayMat('#fbbf24'), head, 0, 0.36, -0.13);
      band.rotation.x = Math.PI / 2.3;
    }
  }

  // 7. 盲盒可穿戴配饰（圆框眼镜 / 糖果耳机 / 胖胖小书包）
  const acc = look.accessory || 'none';
  if (acc === 'glasses' && skinId !== 'skin_astronaut') {
    const frame = clayMat('#334155', { metalness: 0.4, clearcoat: 0.8 });
    [-1, 1].forEach((s) => mk(new THREE.TorusGeometry(0.095, 0.013, 10, 24), frame, head, s * 0.145, -0.01, 0.415));
    mk(UNIT_BOX, frame, head, 0, 0.0, 0.415, 0.1, 0.016, 0.016);
  } else if (acc === 'headphones' && skinId !== 'skin_astronaut') {
    const hpMat = clayMat('#38bdf8', { clearcoat: 0.75 });
    const padMat = clayMat('#fffaf2', { clearcoat: 0.5 });
    mk(new THREE.TorusGeometry(0.45, 0.036, 10, 28, Math.PI), hpMat, head, 0, 0.02, 0);
    [-1, 1].forEach((s) => {
      const cup = mk(CYL_GEO, hpMat, head, s * 0.45, -0.02, 0, 0.12, 0.08, 0.12);
      cup.rotation.z = Math.PI / 2;
      const ring = mk(CYL_GEO, padMat, head, s * 0.41, -0.02, 0, 0.1, 0.04, 0.1);
      ring.rotation.z = Math.PI / 2;
    });
  } else if (acc === 'backpack') {
    mk(capsuleGeo(0.17, 0.14, 16), clayMat('#fbbf24'), body, 0, 0.56, -0.28, 1.15, 1.0, 0.75);
    mk(capsuleGeo(0.1, 0.06, 12), clayMat('#fffaf2'), body, 0, 0.49, -0.37, 1.1, 1.0, 0.55);
  }

  // 8. 盲盒限定套装大件
  const glowMat = (c, i = 1.1) => clayMat(c, { emissive: c, emissiveIntensity: i, clearcoat: 0.8 });
  if (skinId === 'skin_samurai') {
    mk(new THREE.ConeGeometry(0.62, 0.26, 28), clayMat('#475569'), head, 0, 0.44, 0);
    [-1, 1].forEach((s) => {
      const k = mk(capsuleGeo(0.026, 0.75, 10), clayMat('#1e293b'), body, 0, 0.65, -0.32);
      k.rotation.z = s * 0.65;
    });
  } else if (skinId === 'skin_astronaut') {
    mk(new THREE.SphereGeometry(0.51, 32, 24), clayMat('#ffffff', { clearcoat: 0.9 }), head, 0, 0.01, -0.02);
    mk(new THREE.SphereGeometry(0.45, 28, 20, -Math.PI * 0.42, Math.PI * 0.84, Math.PI * 0.24, Math.PI * 0.48), clayMat('#fbbf24', { metalness: 0.75, roughness: 0.12, clearcoat: 1.0 }), head, 0, 0.01, 0.09);
    mk(capsuleGeo(0.19, 0.18, 16), clayMat('#e2e8f0'), body, 0, 0.56, -0.3, 1.2, 1, 0.7);
    [-1, 1].forEach((s) => mk(CYL_GEO, glowMat('#38bdf8', 1.4), body, s * 0.1, 0.36, -0.3, 0.065, 0.1, 0.065));
  } else if (skinId === 'skin_mecha_neko') {
    const pink = glowMat('#fb7185', 0.9);
    [-1, 1].forEach((s) => { const e = mk(new THREE.ConeGeometry(0.13, 0.26, 12), pink, head, s * 0.24, 0.4, 0); e.rotation.z = -s * 0.28; });
    const curve = new THREE.CatmullRomCurve3([new THREE.Vector3(0, 0.45, -0.2), new THREE.Vector3(0, 0.36, -0.45), new THREE.Vector3(0, 0.62, -0.58), new THREE.Vector3(0.06, 0.85, -0.52)]);
    mk(new THREE.TubeGeometry(curve, 24, 0.042, 10), pink, body, 0, 0, 0);
  } else if (skinId === 'skin_gold_tycoon') {
    const gold = clayMat('#fde047', { metalness: 0.85, roughness: 0.18, clearcoat: 1.0 });
    mk(new THREE.CylinderGeometry(0.22, 0.19, 0.14, 16, 1, true), gold, head, 0, 0.44, 0);
    for (let k = 0; k < 5; k++) { const a = (k / 5) * Math.PI * 2; mk(new THREE.ConeGeometry(0.045, 0.12, 8), gold, head, Math.cos(a) * 0.2, 0.55, Math.sin(a) * 0.2); }
  }
  if (halo) {
    const h = mk(new THREE.TorusGeometry(0.32, 0.032, 10, 32), glowMat('#fde047', 1.4), head, 0, 0.62, 0);
    h.rotation.x = Math.PI / 2;
  }

  root.scale.setScalar(scale);
  let phase = Math.random() * 10;
  let blinkT = 2 + Math.random() * 3.5;
  let waveT = 0;

  return {
    root, head,
    triggerWave() { waveT = 2.0; },
    update(dt, speed) {
      const amp = clamp(speed / 3.4, 0, 1.35);
      phase += dt * (3.2 + speed * 1.9);
      const s = Math.sin(phase);
      const c = Math.cos(phase);

      // Q版短腿小跑 + 左右企鹅摇摆 (Waddle) + 果冻 Q 弹挤压拉伸
      legs[0].rotation.x = s * 0.65 * amp;
      legs[1].rotation.x = -s * 0.65 * amp;
      body.rotation.z = s * 0.11 * amp;
      body.position.y = Math.abs(c) * 0.095 * amp;
      const squash = Math.cos(phase * 2) * 0.045 * amp;
      body.scale.set(1 + squash * 0.6, 1 - squash, 1 + squash * 0.6);

      // Q弹呆毛随步频弹跳
      ahogeGroup.rotation.z = Math.sin(phase * 1.2) * (0.12 + 0.18 * amp);

      // 小手臂摆动 / 挥手打招呼
      if (waveT > 0) {
        waveT = Math.max(0, waveT - dt);
        arms[1].rotation.x = -2.4;
        arms[1].rotation.z = 0.4 + Math.sin(waveT * 15) * 0.3;
        arms[0].rotation.x = -s * 0.4 * amp;
      } else {
        arms[0].rotation.x = -s * 0.65 * amp;
        arms[1].rotation.x = s * 0.65 * amp;
        arms[0].rotation.z = -0.22 - amp * 0.12;
        arms[1].rotation.z = 0.22 + amp * 0.12;
      }

      // 待机果冻呼吸与可爱歪头
      if (amp < 0.05) {
        const idle = Math.sin(phase * 0.7);
        body.scale.set(1 - idle * 0.015, 1 + idle * 0.022, 1 - idle * 0.015);
        head.rotation.z = Math.sin(phase * 0.28) * 0.06;
        head.rotation.y = Math.sin(phase * 0.18) * 0.18;
      } else {
        head.rotation.z = -s * 0.05 * amp;
        head.rotation.y *= 0.88;
      }

      // 定时眨眼
      blinkT -= dt;
      if (blinkT <= 0) blinkT = 2.4 + Math.random() * 3.2;
      const eyeScaleY = blinkT < 0.11 ? 0.1 : 1;
      eyeGroups[0].scale.y = eyeScaleY;
      eyeGroups[1].scale.y = eyeScaleY;
    },
    dispose() {
      root.traverse((o) => { if (o.isMesh) { o.material.dispose?.(); } });
    },
  };
}

function createPlumbob() {
  const mat = new THREE.MeshStandardMaterial({ color: '#22c55e', emissive: '#22c55e', emissiveIntensity: 0.9, roughness: 0.15, metalness: 0.1, transparent: true, opacity: 0.92 });
  const m = new THREE.Mesh(new THREE.OctahedronGeometry(0.17, 0), mat);
  m.scale.set(1, 1.75, 1);
  return m;
}
const moodColor = (san, maxSan) => { const r = san / (maxSan || 100); return r > 0.6 ? '#22c55e' : r > 0.3 ? '#facc15' : '#ef4444'; };

function makeDotTexture() {
  const c = makeCanvas(64, 64);
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.4, 'rgba(255,255,255,0.7)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

// 步迹特效：定位光环 + 粒子池 + 波纹
class FootVfx {
  constructor(parent) {
    this.N = 90;
    this.parent = parent;
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.55, 40), new THREE.MeshBasicMaterial({ color: '#7dd3fc', transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide }));
    this.ring.rotation.x = -Math.PI / 2;
    parent.add(this.ring);
    const geo = new THREE.BufferGeometry();
    this.pos = new Float32Array(this.N * 3).fill(-999);
    this.vel = new Float32Array(this.N * 3);
    this.life = new Float32Array(this.N);
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.points = new THREE.Points(geo, new THREE.PointsMaterial({ size: 0.22, map: makeDotTexture(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, color: '#facc15' }));
    this.points.frustumCulled = false;
    parent.add(this.points);
    this.ripples = Array.from({ length: 6 }, () => {
      const r = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 48), new THREE.MeshBasicMaterial({ color: '#22d3ee', transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }));
      r.rotation.x = -Math.PI / 2; r.userData.t = 1; parent.add(r); return r;
    });
    this.next = 0; this.acc = 0; this.rippleAcc = 0; this.vfxId = 'vfx_none';
  }
  setVfx(id) {
    this.vfxId = id;
    const cfg = FOOTSTEP_VFX_CONFIG.find((v) => v.id === id) || FOOTSTEP_VFX_CONFIG[0];
    this.ring.material.color.set(cfg.color);
    this.points.material.color.set(cfg.color);
    this.ripples.forEach((r) => r.material.color.set(cfg.color));
  }
  update(dt, x, y, z, moving) {
    this.ring.position.set(x, y + 0.03, z);
    this.ring.material.opacity = 0.35 + Math.sin(performance.now() * 0.004) * 0.15;
    const id = this.vfxId;
    if (moving && id !== 'vfx_none') {
      if (id === 'vfx_cyber_grid') {
        this.rippleAcc += dt;
        if (this.rippleAcc > 0.28) {
          this.rippleAcc = 0;
          const r = this.ripples.find((q) => q.userData.t >= 1);
          if (r) { r.userData.t = 0; r.position.set(x, y + 0.04, z); }
        }
      } else {
        this.acc += dt * 40;
        while (this.acc > 1) {
          this.acc -= 1;
          const i = this.next; this.next = (this.next + 1) % this.N;
          this.pos[i * 3] = x + (Math.random() - 0.5) * 0.5;
          this.pos[i * 3 + 1] = y + 0.1;
          this.pos[i * 3 + 2] = z + (Math.random() - 0.5) * 0.5;
          const up = id === 'vfx_gold_coins' ? 2.6 : id === 'vfx_hellfire' ? 1.6 : 0.6;
          this.vel[i * 3] = (Math.random() - 0.5) * 0.8;
          this.vel[i * 3 + 1] = up + Math.random();
          this.vel[i * 3 + 2] = (Math.random() - 0.5) * 0.8;
          this.life[i] = 1;
        }
      }
    }
    const g = id === 'vfx_gold_coins' ? -7 : id === 'vfx_sakura_glitch' ? -0.6 : id === 'vfx_hellfire' ? 0.8 : 0;
    for (let i = 0; i < this.N; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt * 1.1;
      this.vel[i * 3 + 1] += g * dt;
      this.pos[i * 3] += this.vel[i * 3] * dt;
      this.pos[i * 3 + 1] = Math.max(y + 0.05, this.pos[i * 3 + 1] + this.vel[i * 3 + 1] * dt);
      this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      if (this.life[i] <= 0) this.pos[i * 3 + 1] = -999;
    }
    this.points.geometry.attributes.position.needsUpdate = true;
    this.ripples.forEach((r) => {
      if (r.userData.t >= 1) { r.material.opacity = 0; return; }
      r.userData.t += dt * 1.4;
      const s = 0.4 + r.userData.t * 2.2;
      r.scale.set(s, s, s);
      r.material.opacity = (1 - r.userData.t) * 0.8;
    });
  }
}

// ============================================================================
// 5. 主 3D 视图（城市 + 角色 + 镜头 + 交互）
// ============================================================================

const TOWNSFOLK_NAMES = ['路人甲', '外卖小哥', '遛狗阿姨', '晨跑大叔', '程序员', '学生', '快递员', '咖啡师', '画家', '退休教师', '健身教练', '摄影师', '网红主播', '保安大哥', '花店老板', '设计师', '律师', '医生'];

// 升级 / 新建模型时的庆贺光环与上升粒子爆发（0.85 秒后自动回收释放）
function spawnUpgradeBurst(parent, bursts, wx, wy, wz, colorHex = '#facc15', radius = 2.6) {
  const ringGeo = new THREE.RingGeometry(radius * 0.45, radius * 0.62, 36);
  const ringMat = new THREE.MeshBasicMaterial({ color: colorHex, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false });
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.rotation.x = -Math.PI / 2;
  ring.position.set(wx, wy + 0.12, wz);
  parent.add(ring);

  const N = 28;
  const pos = new Float32Array(N * 3);
  const vel = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2 + Math.random() * 0.25;
    const r = radius * (0.45 + Math.random() * 0.45);
    pos[i * 3] = wx + Math.cos(a) * r;
    pos[i * 3 + 1] = wy + 0.25 + Math.random() * 0.6;
    pos[i * 3 + 2] = wz + Math.sin(a) * r;
    vel[i * 3] = Math.cos(a) * (1.4 + Math.random() * 1.4);
    vel[i * 3 + 1] = 2.6 + Math.random() * 2.8;
    vel[i * 3 + 2] = Math.sin(a) * (1.4 + Math.random() * 1.4);
  }
  const pGeo = new THREE.BufferGeometry();
  pGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const pMat = new THREE.PointsMaterial({ size: 0.34, map: makeDotTexture(), color: colorHex, transparent: true, opacity: 1, depthWrite: false, blending: THREE.AdditiveBlending });
  const pts = new THREE.Points(pGeo, pMat);
  pts.frustumCulled = false;
  parent.add(pts);
  bursts.push({ ring, pts, vel, t: 0, dur: 0.85, baseR: radius });
}

function makePlotLabelText(proj, lv, built, lang) {
  return `${proj.icon} ${trEntity(proj.id, lang, proj.name)} Lv.${lv} · ${built.ownerName} (❤️${built.likes || 0})`;
}

// 构建玩家共创地块（空地发光底座 或 6种精致社区建筑 · Lv.1~Lv.3 逐级进化 · 零共面防破裂）
function buildPlotStructure(plotDef, built, lang = 'zh') {
  const g = new THREE.Group();
  const spinners = [];
  const std = (o) => clayMat(o.color, o);
  const mk = (geo, mat, x, y, z, sx = 1, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z); m.scale.set(sx, sy, sz); m.rotation.set(rx, ry, rz);
    m.castShadow = true; m.receiveShadow = true;
    g.add(m);
    return m;
  };
  const baseMat = std({ color: '#f4dcb8', roughness: 0.48 });

  if (!built) {
    mk(UNIT_BOX, baseMat, 0, 0.1, 0, 5.2, 0.2, 5.2);
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(1.75, 2.05, 40),
      new THREE.MeshBasicMaterial({ color: '#0ea5e9', transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.23;
    g.add(ring);
    const postM = std({ color: '#f59e0b', roughness: 0.35 });
    [[-2.2, -2.2], [2.2, -2.2], [-2.2, 2.2], [2.2, 2.2]].forEach(([px, pz]) => {
      mk(CYL_GEO, postM, px, 0.58, pz, 0.11, 0.75, 0.11);
    });
    const tPlot = I18N[lang] || I18N.zh;
    const tag = makeLabelSprite(`🏗️ ${tPlot.emptyPlot}`, { height: 0.42, bg: 'rgba(14,165,233,0.9)' });
    tag.position.set(0, 1.85, 0);
    g.add(tag);
    g.userData.labelSprite = tag;
    g.userData.labelY = 1.85;
  } else {
    const proj = PLOT_PROJECTS.find((p) => p.id === built.projectId) || PLOT_PROJECTS[0];
    const lv = clamp(built.level || 1, 1, 3);
    const accent = std({ color: proj.color, roughness: 0.32 });
    const wall = std({ color: '#fff8ec', roughness: 0.42 });
    const trim = std({ color: '#fff1d6', roughness: 0.35 });
    const glass = std({ color: '#38bdf8', roughness: 0.08, transparent: true, opacity: 0.8, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    const wood = std({ color: '#c27d42', roughness: 0.45 });
    const dark = std({ color: '#1e293b', roughness: 0.35 });
    const warm = std({ color: '#fef08a', emissive: '#facc15', emissiveIntensity: 0.95, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    const gold = std({ color: '#facc15', roughness: 0.2, metalness: 0.65, emissive: '#f59e0b', emissiveIntensity: 0.45 });

    // 分级进化基座（严格分层绝不共面：Lv.1 单层 -> Lv.2 扩阶+四角迎宾地灯 -> Lv.3 金边豪华广场基座）
    let topY = 0.2;
    if (lv === 1) {
      mk(UNIT_BOX, baseMat, 0, 0.1, 0, 5.2, 0.2, 5.2);
      topY = 0.2;
    } else if (lv === 2) {
      mk(UNIT_BOX, wood, 0, 0.06, 0, 5.65, 0.12, 5.65);
      mk(UNIT_BOX, baseMat, 0, 0.18, 0, 5.2, 0.12, 5.2);
      topY = 0.24;
      [[-2.52, -2.52], [2.52, -2.52], [-2.52, 2.52], [2.52, 2.52]].forEach(([px, pz]) => {
        mk(CYL_GEO, dark, px, 0.34, pz, 0.07, 0.44, 0.07);
        mk(SPHERE_GEO, warm, px, 0.62, pz, 0.13, 0.13, 0.13);
      });
    } else {
      mk(UNIT_BOX, gold, 0, 0.04, 0, 6.08, 0.08, 6.08);
      mk(UNIT_BOX, wood, 0, 0.13, 0, 5.66, 0.1, 5.66);
      mk(UNIT_BOX, baseMat, 0, 0.23, 0, 5.22, 0.1, 5.22);
      topY = 0.28;
      [[-2.68, -2.68], [2.68, -2.68], [-2.68, 2.68], [2.68, 2.68]].forEach(([px, pz]) => {
        mk(CYL_GEO, gold, px, 0.42, pz, 0.09, 0.68, 0.09);
        mk(SPHERE_GEO, warm, px, 0.84, pz, 0.16, 0.16, 0.16);
      });
    }

    let labelY = topY + 4.3;

    if (proj.id === 'cafe') {
      // Lv.1 单层精品咖啡屋（前墙面在 z=0.95，窗框 z=1.01，玻璃外推至 z=1.07 零重叠）
      mk(UNIT_BOX, wall, 0, topY + 1.3, -0.55, 4.2, 2.6, 3.0);
      mk(UNIT_BOX, trim, 0, topY + 1.15, 1.0, 3.55, 1.95, 0.08);
      mk(UNIT_BOX, glass, 0, topY + 1.15, 1.07, 3.3, 1.72, 0.06);
      mk(UNIT_BOX, accent, 0, topY + 2.32, 1.48, 4.35, 0.15, 1.25, 0.25, 0, 0);
      mk(UNIT_BOX, wood, 0, topY + 2.74, -0.55, 4.5, 0.28, 3.4);
      const addCafeTable = (tx, ty, tz) => {
        mk(CYL_GEO, wood, tx, ty + 0.45, tz, 0.44, 0.08, 0.44);
        mk(CYL_GEO, dark, tx, ty + 0.22, tz, 0.06, 0.44, 0.06);
        mk(CYL_GEO, wood, tx, ty + 1.1, tz, 0.05, 1.9, 0.05);
        mk(CONE_GEO, accent, tx, ty + 2.1, tz, 0.98, 0.45, 0.98);
      };
      addCafeTable(-1.35, topY, 1.82);
      mk(SPHERE_GEO, warm, 0, topY + 2.02, 1.16, 0.14, 0.14, 0.14);
      if (lv >= 2) {
        // Lv.2：右侧新增第 2 组外摆茶座 + 檐下暖黄灯串 + 二层露天木质观景露台
        addCafeTable(1.35, topY, 1.82);
        [-1.5, -0.75, 0, 0.75, 1.5].forEach((lx) => mk(SPHERE_GEO, warm, lx, topY + 2.16, 1.92, 0.09, 0.09, 0.09));
        const rY = topY + 2.88;
        mk(UNIT_BOX, wood, 0, rY + 0.35, 1.05, 4.3, 0.1, 0.08);
        mk(UNIT_BOX, wood, 0, rY + 0.35, -2.15, 4.3, 0.1, 0.08);
        [-2.05, -0.7, 0.7, 2.05].forEach((rx) => {
          mk(UNIT_BOX, wood, rx, rY + 0.22, 1.05, 0.1, 0.44, 0.1);
          mk(UNIT_BOX, wood, rx, rY + 0.22, -2.15, 0.1, 0.44, 0.1);
        });
        if (lv === 2) addCafeTable(0.8, rY, -0.5);
        labelY = topY + 5.1;
      }
      if (lv >= 3) {
        // Lv.3：二层升级玻璃阳光阁楼 + 屋顶旋转立体发光巨型咖啡杯招牌
        const rY = topY + 2.88;
        mk(UNIT_BOX, wall, 0, rY + 0.85, -0.6, 3.2, 1.7, 2.2);
        mk(UNIT_BOX, glass, 0, rY + 0.85, 0.55, 2.6, 1.3, 0.06);
        mk(UNIT_BOX, wood, 0, rY + 1.8, -0.6, 3.55, 0.2, 2.55);
        const cupHolder = new THREE.Group();
        cupHolder.position.set(0, rY + 2.38, -0.6);
        const cupM = new THREE.Mesh(CYL_GEO, wall); cupM.scale.set(0.52, 0.76, 0.52); cupHolder.add(cupM);
        const froth = new THREE.Mesh(CYL_GEO, warm); froth.scale.set(0.46, 0.08, 0.46); froth.position.y = 0.38; cupHolder.add(froth);
        const handle = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.06, 10, 18), gold); handle.position.x = 0.52; cupHolder.add(handle);
        g.add(cupHolder);
        spinners.push(cupHolder);
        labelY = rY + 3.55;
      }
    } else if (proj.id === 'bookshop') {
      // Lv.1 原木玻璃书屋（消除内部大发光盒穿透，改用独立外凸暖光橱窗与错层书架）
      const h1 = 2.9;
      mk(UNIT_BOX, wood, 0, topY + h1 / 2, -0.15, 4.2, h1, 3.3);
      mk(UNIT_BOX, trim, 0, topY + 1.35, 1.55, 3.5, 2.15, 0.08);
      mk(UNIT_BOX, warm, -0.85, topY + 1.35, 1.62, 1.4, 1.85, 0.06);
      mk(UNIT_BOX, glass, 0.85, topY + 1.35, 1.62, 1.4, 1.85, 0.06);
      if (lv === 1) {
        mk(gableRoofGeo(4.6, 1.35, 3.8), accent, 0, topY + h1, -0.15);
        labelY = topY + 4.8;
      } else {
        // Lv.2：加建二层挑高阁楼 + 圆形玫瑰花窗 + 室外阅读长椅与路灯
        mk(UNIT_BOX, trim, 0, topY + h1 + 0.08, -0.15, 4.45, 0.16, 3.55);
        mk(UNIT_BOX, wall, 0, topY + h1 + 0.96, -0.15, 3.9, 1.6, 3.05);
        mk(CYL_GEO, gold, 0, topY + h1 + 0.98, 1.43, 0.56, 0.1, 0.56, Math.PI / 2, 0, 0);
        mk(CYL_GEO, warm, 0, topY + h1 + 0.98, 1.49, 0.44, 0.08, 0.44, Math.PI / 2, 0, 0);
        mk(gableRoofGeo(4.35, 1.3, 3.5), accent, 0, topY + h1 + 1.76, -0.15);
        mk(UNIT_BOX, wood, -1.35, topY + 0.28, 2.05, 1.3, 0.12, 0.45);
        mk(CYL_GEO, dark, 1.65, topY + 0.85, 2.0, 0.06, 1.7, 0.06);
        mk(SPHERE_GEO, warm, 1.65, topY + 1.78, 2.0, 0.16, 0.16, 0.16);
        labelY = topY + 6.45;
        if (lv >= 3) {
          // Lv.3：屋顶金色天窗钟楼阁 + 自转金色星象仪 + 门前常青花箱
          const towerY = topY + h1 + 2.85;
          mk(UNIT_BOX, trim, 0, towerY + 0.45, -0.15, 1.35, 0.9, 1.35);
          mk(CONE_GEO, gold, 0, towerY + 1.25, -0.15, 1.05, 0.75, 1.05);
          const globe = new THREE.Group();
          globe.position.set(0, towerY + 1.95, -0.15);
          const sph = new THREE.Mesh(SPHERE_GEO, accent); sph.scale.setScalar(0.28); globe.add(sph);
          const ring = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.045, 10, 24), gold); ring.rotation.x = 0.7; globe.add(ring);
          g.add(globe);
          spinners.push(globe);
          [-1.55, 1.55].forEach((fx) => {
            mk(UNIT_BOX, trim, fx, topY + 0.22, 1.88, 0.85, 0.36, 0.42);
            mk(UNIT_BOX, std({ color: '#34a853', roughness: 0.5 }), fx, topY + 0.48, 1.88, 0.75, 0.22, 0.34);
          });
          labelY = towerY + 2.75;
        }
      }
    } else if (proj.id === 'gallery') {
      // Lv.1 极简白墙展馆 + 门前扭结现代雕塑（前壁 z=1.15，玻璃外推 z=1.24）
      mk(UNIT_BOX, wall, 0, topY + 1.6, -0.35, 4.3, 3.2, 3.0);
      mk(UNIT_BOX, trim, -0.35, topY + 1.45, 1.19, 3.1, 2.35, 0.08);
      mk(UNIT_BOX, glass, -0.35, topY + 1.45, 1.25, 2.88, 2.15, 0.06);
      mk(CYL_GEO, trim, 1.45, topY + 0.25, 1.88, 0.52, 0.5, 0.52);
      const knot = mk(new THREE.TorusKnotGeometry(0.44, 0.13, 44, 10), accent, 1.45, topY + 1.05, 1.88);
      spinners.push(knot);
      labelY = topY + 4.2;
      if (lv >= 2) {
        // Lv.2：二层横向错位悬挑玻璃展厅 + 竖向彩色艺术灯带 + 左侧几何雕塑
        mk(UNIT_BOX, wall, -0.35, topY + 4.05, -0.2, 3.9, 1.7, 2.7);
        mk(UNIT_BOX, glass, -0.5, topY + 4.05, 1.2, 2.6, 1.15, 0.06);
        mk(UNIT_BOX, accent, 1.45, topY + 2.45, 1.21, 0.22, 4.6, 0.08);
        mk(CYL_GEO, trim, -1.65, topY + 0.2, 1.9, 0.4, 0.4, 0.4);
        mk(SPHERE_GEO, gold, -1.65, topY + 0.72, 1.9, 0.32, 0.32, 0.32);
        labelY = topY + 5.7;
      }
      if (lv >= 3) {
        // Lv.3：三层天际光影艺术阁 + 屋顶悬浮双金环天体装置
        mk(UNIT_BOX, dark, 0.35, topY + 5.5, -0.3, 2.6, 1.2, 2.1);
        mk(UNIT_BOX, warm, 0.35, topY + 5.5, 0.79, 2.0, 0.75, 0.06);
        const halo = new THREE.Group();
        halo.position.set(0.35, topY + 6.95, -0.3);
        const r1 = new THREE.Mesh(new THREE.TorusGeometry(0.68, 0.07, 12, 28), gold); halo.add(r1);
        const r2 = new THREE.Mesh(new THREE.TorusGeometry(0.48, 0.06, 10, 24), accent); r2.rotation.y = Math.PI / 2; r2.rotation.x = 0.5; halo.add(r2);
        g.add(halo);
        spinners.push(halo);
        labelY = topY + 8.1;
      }
    } else if (proj.id === 'garden') {
      // Lv.1 樱花口袋公园（草坪严格置于 topY 之上，无交叠闪烁）
      const grassM = std({ color: '#4cb95c', roughness: 0.65 });
      const sakuraM = std({ color: '#f472b6', roughness: 0.45 });
      const sakuraLight = std({ color: '#fbcfe8', roughness: 0.45 });
      mk(UNIT_BOX, grassM, 0, topY + 0.06, 0, 4.75, 0.12, 4.75);
      const gTop = topY + 0.12;
      [[-1.65, -1.5], [1.65, -1.5], [-1.65, 1.5], [1.65, 1.5]].forEach(([px, pz], idx) => {
        mk(CYL_GEO, wood, px, gTop + 1.05, pz, 0.14, 2.1, 0.14);
        mk(SPHERE_GEO, idx % 2 ? sakuraLight : sakuraM, px, gTop + 2.35, pz, 1.06, 0.88, 1.06);
      });
      if (lv === 1) {
        mk(UNIT_BOX, wood, 0, gTop + 2.2, 0, 3.4, 0.16, 0.24);
        mk(SPHERE_GEO, warm, 0, gTop + 1.9, 0, 0.22, 0.22, 0.22);
        labelY = gTop + 3.6;
      } else {
        // Lv.2：中央升级朱红立柱六角赏樱凉亭 + 石板汀步
        const redM = std({ color: '#dc2626', roughness: 0.36 });
        [-1.4, -0.7, 0.7, 1.4].forEach((st) => mk(CYL_GEO, trim, 0, gTop + 0.02, st, 0.26, 0.04, 0.22));
        mk(CYL6_GEO, trim, 0, gTop + 0.12, 0, 1.35, 0.24, 1.35);
        for (let k = 0; k < 6; k++) {
          const a = (k / 6) * Math.PI * 2;
          mk(CYL_GEO, redM, Math.cos(a) * 1.08, gTop + 1.15, Math.sin(a) * 1.08, 0.08, 1.85, 0.08);
        }
        mk(new THREE.ConeGeometry(1.68, 0.85, 6), dark, 0, gTop + 2.45, 0);
        mk(SPHERE_GEO, warm, 0, gTop + 1.88, 0, 0.2, 0.2, 0.2);
        labelY = gTop + 3.9;
        if (lv >= 3) {
          // Lv.3：双层飞檐黄金宝顶赏樱阁 + 前方清澈水景池 + 日式石灯笼
          mk(CYL6_GEO, redM, 0, gTop + 2.88, 0, 0.78, 0.55, 0.78);
          mk(new THREE.ConeGeometry(1.22, 0.72, 6), dark, 0, gTop + 3.48, 0);
          mk(SPHERE_GEO, gold, 0, gTop + 3.92, 0, 0.18, 0.24, 0.18);
          const pondM = std({ color: '#0ea5e9', roughness: 0.06, transparent: true, opacity: 0.88, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
          mk(CYL_GEO, pondM, 0, gTop + 0.04, 1.65, 1.05, 0.06, 0.52);
          [[-1.15, 2.0], [1.15, 2.0]].forEach(([lx, lz]) => {
            mk(CYL_GEO, trim, lx, gTop + 0.35, lz, 0.1, 0.7, 0.1);
            mk(UNIT_BOX, warm, lx, gTop + 0.76, lz, 0.26, 0.24, 0.26);
            mk(CONE_GEO, dark, lx, gTop + 0.98, lz, 0.26, 0.2, 0.26);
          });
          labelY = gTop + 4.7;
        }
      }
    } else if (proj.id === 'stage') {
      // Lv.1 圆形街头舞台 + 霓虹拱环 + 音箱
      mk(CYL_GEO, std({ color: '#334155', roughness: 0.35 }), 0, topY + 0.24, 0, 2.25, 0.48, 2.25);
      const sTop = topY + 0.48;
      mk(new THREE.TorusGeometry(1.95, 0.15, 14, 32, Math.PI), accent, 0, sTop + 0.15, -0.55);
      [-1.55, 1.55].forEach((sx) => mk(UNIT_BOX, dark, sx, sTop + 0.55, -0.3, 0.58, 1.1, 0.58));
      mk(SPHERE_GEO, warm, 0, sTop + 2.1, -0.55, 0.22, 0.22, 0.22);
      labelY = sTop + 3.1;
      if (lv >= 2) {
        // Lv.2：双层重低音音箱塔 + 顶部金属灯光桁架与 4 盏聚光灯 + 舞台律动灯环
        [-1.55, 1.55].forEach((sx) => {
          mk(UNIT_BOX, dark, sx, sTop + 1.48, -0.3, 0.5, 0.72, 0.5);
          mk(CYL_GEO, accent, sx, sTop + 0.55, 0.01, 0.18, 0.06, 0.18, Math.PI / 2, 0, 0);
        });
        [-2.05, 2.05].forEach((tx) => mk(CYL_GEO, dark, tx, sTop + 1.55, 0.35, 0.08, 3.1, 0.08));
        mk(UNIT_BOX, dark, 0, sTop + 3.1, 0.35, 4.3, 0.14, 0.14);
        [-1.3, -0.45, 0.45, 1.3].forEach((lx) => mk(SPHERE_GEO, warm, lx, sTop + 2.94, 0.38, 0.13, 0.13, 0.13));
        const deckRing = new THREE.Mesh(new THREE.TorusGeometry(2.18, 0.06, 10, 36), warm);
        deckRing.rotation.x = Math.PI / 2; deckRing.position.y = sTop + 0.03; g.add(deckRing);
        labelY = sTop + 3.9;
      }
      if (lv >= 3) {
        // Lv.3：全息三重声光隧道拱门 + 中央自转黄金星钻灯球 + 前沿迎宾星火柱
        const neonCyan = std({ color: '#22d3ee', emissive: '#22d3ee', emissiveIntensity: 1.0 });
        mk(new THREE.TorusGeometry(2.25, 0.11, 12, 32, Math.PI), gold, 0, sTop + 0.15, -0.15);
        mk(new THREE.TorusGeometry(1.62, 0.1, 12, 28, Math.PI), neonCyan, 0, sTop + 0.15, -0.95);
        const star = new THREE.Mesh(new THREE.OctahedronGeometry(0.42, 0), gold);
        star.position.set(0, sTop + 2.35, 0.1);
        g.add(star);
        spinners.push(star);
        labelY = sTop + 4.4;
      }
    } else {
      // maker 共享创客舱（修正太阳能板高度，与斜屋顶留足 0.15m 间距彻底消除闪烁）
      mk(UNIT_BOX, dark, 0, topY + 1.4, 0, 4.2, 2.8, 3.5);
      mk(UNIT_BOX, glass, 0, topY + 1.4, 1.8, 3.5, 2.1, 0.06);
      mk(UNIT_BOX, glass, 0, topY + 1.4, -1.8, 3.5, 2.1, 0.06);
      let roofBase = topY + 2.8;
      if (lv >= 2) {
        // Lv.2：加建二层模块化观测科技舱 + 环形能量灯带 + 两侧外挂储能电池仓
        mk(UNIT_BOX, accent, 0, roofBase + 0.08, 0, 4.35, 0.14, 3.65);
        mk(UNIT_BOX, dark, 0, roofBase + 0.98, -0.1, 3.4, 1.65, 2.8);
        mk(UNIT_BOX, glass, 0, roofBase + 0.98, 1.34, 2.7, 1.1, 0.06);
        [-2.28, 2.28].forEach((bx) => mk(CYL_GEO, trim, bx, topY + 1.1, -0.4, 0.26, 1.8, 0.26));
        roofBase += 1.82;
      }
      if (lv >= 3) {
        // Lv.3：三层未来母舰控制室 + 左右展开太阳能双翼阵列 + 旋转全息能量球
        mk(UNIT_BOX, gold, 0, roofBase + 0.07, -0.1, 3.52, 0.12, 2.92);
        mk(UNIT_BOX, dark, 0, roofBase + 0.72, -0.1, 2.4, 1.15, 2.0);
        mk(UNIT_BOX, warm, 0, roofBase + 0.72, 0.94, 1.8, 0.65, 0.06);
        [-2.05, 2.05].forEach((wx) => {
          mk(UNIT_BOX, dark, wx, roofBase + 0.45, -0.1, 1.35, 0.08, 1.7, 0.2, 0, 0);
          mk(UNIT_BOX, accent, wx, roofBase + 0.54, -0.1, 1.2, 0.05, 1.5, 0.2, 0, 0);
        });
        roofBase += 1.3;
        const core = new THREE.Group();
        core.position.set(0, roofBase + 0.85, -0.1);
        const orb = new THREE.Mesh(new THREE.OctahedronGeometry(0.36, 0), accent); core.add(orb);
        const ring = new THREE.Mesh(new THREE.TorusGeometry(0.58, 0.05, 10, 24), gold); ring.rotation.x = 0.9; core.add(ring);
        g.add(core);
        spinners.push(core);
      }
      if (lv < 3) {
        const pw = lv === 2 ? 3.6 : 4.4, pd = lv === 2 ? 3.0 : 3.7;
        mk(UNIT_BOX, trim, 0, roofBase + 0.12, 0, pw, 0.18, pd, 0.12, 0, 0);
        mk(UNIT_BOX, accent, 0, roofBase + 0.27, 0, pw - 0.5, 0.08, pd - 0.5, 0.12, 0, 0);
        mk(CYL_GEO, accent, 1.35, roofBase + 1.1, -0.9, 0.07, 1.8, 0.07);
      }
      labelY = roofBase + (lv >= 3 ? 2.0 : 2.3);
    }

    const tag = makeLabelSprite(makePlotLabelText(proj, lv, built, lang), { height: 0.4, bg: 'rgba(15,23,42,0.88)' });
    tag.position.set(0, labelY, 0);
    g.add(tag);
    g.userData.labelSprite = tag;
    g.userData.labelY = labelY;
  }

  g.position.set(plotDef.pos[0], CITY.CURB, plotDef.pos[1]);
  g.rotation.y = plotDef.rot || 0;
  g.userData.spinners = spinners;
  g.traverse((o) => { o.userData.plotId = plotDef.id; });
  return g;
}

// 玩家可驾驶 Q 版盲盒座驾 3D 模型（小电驴 / 奶油甲壳虫 / 霓虹超跑 / 皇家黄金敞篷）
function createPlayerVehicleMesh(carId) {
  const cfg = VEHICLES_CONFIG.find((c) => c.id === carId);
  if (!cfg) return null;
  const g = new THREE.Group();
  const bodyMat = clayMat(cfg.color, { roughness: carId === 'car_gold' ? 0.16 : 0.24, clearcoat: 1.0, metalness: carId === 'car_gold' ? 0.55 : 0.08 });
  const accMat = clayMat(cfg.accent, { roughness: 0.22, clearcoat: 0.9, emissive: carId === 'car_cyber' ? cfg.accent : '#000000', emissiveIntensity: carId === 'car_cyber' ? 0.85 : 0 });
  const tireMat = clayMat('#1f2937', { roughness: 0.72, clearcoat: 0.2 });
  const glassMat = clayMat('#bae6fd', { roughness: 0.08, clearcoat: 1.0, transparent: true, opacity: 0.72 });
  const lampMat = clayMat('#fef9c3', { emissive: '#fde047', emissiveIntensity: 1.1 });

  const addPart = (geo, mat, x, y, z, sx, sy, sz, rx = 0, ry = 0, rz = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.scale.set(sx, sy, sz);
    m.rotation.set(rx, ry, rz);
    m.castShadow = true;
    g.add(m);
    return m;
  };

  if (carId === 'car_scooter') {
    // 薄荷小电驴
    addPart(capsuleGeo(0.22, 0.95, 12), bodyMat, 0, 0.34, -0.05, 1, 0.85, 1.35, Math.PI / 2, 0, 0);
    addPart(CYL_GEO, bodyMat, 0, 0.72, 0.45, 0.07, 0.72, 0.07, -0.22, 0, 0);
    addPart(CYL_GEO, accMat, 0, 1.06, 0.38, 0.05, 0.62, 0.05, 0, 0, Math.PI / 2);
    addPart(SPHERE_GEO, lampMat, 0, 0.98, 0.5, 0.13, 0.13, 0.1);
    addPart(CYL_GEO, tireMat, 0, 0.22, 0.52, 0.22, 0.14, 0.22, 0, 0, Math.PI / 2);
    addPart(CYL_GEO, tireMat, 0, 0.22, -0.52, 0.22, 0.14, 0.22, 0, 0, Math.PI / 2);
  } else {
    // 敞篷 Q 版跑车 / 甲壳虫（让可爱的盲盒角色上半身刚好露在驾驶舱里）
    const wide = carId === 'car_cyber' ? 1.38 : 1.24;
    const len = carId === 'car_cyber' ? 1.28 : 1.12;
    addPart(capsuleGeo(0.45, 1.85, 16), bodyMat, 0, 0.44, 0, wide, 0.76, len, Math.PI / 2, 0, 0);
    addPart(UNIT_BOX, accMat, 0, 0.48, 0, wide * 0.92, 0.16, len * 1.95);
    // 前挡风玻璃
    addPart(UNIT_BOX, glassMat, 0, 0.82, 0.48, wide * 0.78, 0.34, 0.08, -0.38, 0, 0);
    // 四个胖胖车轮
    [[-0.66, 0.72], [0.66, 0.72], [-0.66, -0.72], [0.66, -0.72]].forEach(([wx, wz]) => {
      addPart(CYL_GEO, tireMat, wx, 0.26, wz, 0.26, 0.22, 0.26, 0, 0, Math.PI / 2);
    });
    // 圆圆前车灯
    addPart(SPHERE_GEO, lampMat, -0.42, 0.52, 1.15 * len, 0.15, 0.15, 0.1);
    addPart(SPHERE_GEO, lampMat, 0.42, 0.52, 1.15 * len, 0.15, 0.15, 0.1);
    // 超跑 / 黄金敞篷专属尾翼
    if (carId === 'car_cyber' || carId === 'car_gold') {
      addPart(UNIT_BOX, accMat, 0, 0.86, -1.05 * len, wide * 0.96, 0.08, 0.28);
      addPart(UNIT_BOX, bodyMat, -0.38, 0.72, -1.0 * len, 0.08, 0.26, 0.16);
      addPart(UNIT_BOX, bodyMat, 0.38, 0.72, -1.0 * len, 0.08, 0.26, 0.16);
    }
  }
  return g;
}

// 六大核心建筑的局部轮廓参数（与 buildFunctionalBuilding 严格对齐，零穿模）
const LANDMARK_SPECS = {
  talent_center: { podiumW: 27.0, podiumD: 21.0, podiumZ: 3, podiumY: 6.72, pilH: 6.2, gateZ: 17.8, gateX: 5.4, crownPos: [0, 60.8, -1], badgePos: [0, 10.6, 13.4] },
  stock_exchange: { podiumW: 26.6, podiumD: 22.6, podiumZ: 0, podiumY: 2.05, pilH: 11.2, gateZ: 12.2, gateX: 6.4, crownPos: [0, 19.6, 4], badgePos: [0, 19.8, 9.4] },
  incubator: { podiumW: 28.7, podiumD: 24.7, podiumZ: 0, podiumY: 6.62, pilH: 6.2, gateZ: 13.4, gateX: 5.8, crownPos: [0, 23.6, -3], badgePos: [0, 8.2, 12.4] },
  night_market: { podiumW: 26.6, podiumD: 9.6, podiumZ: -10, podiumY: 7.35, pilH: 6.8, gateZ: 15.6, gateX: 8.3, crownPos: [0, 11.8, -10], badgePos: [0, 12.0, 16.3] },
  hospital: { podiumW: 28.6, podiumD: 12.6, podiumZ: -4, podiumY: 15.32, pilH: 14.8, gateZ: 12.2, gateX: 5.4, crownPos: [0, 16.8, -4], badgePos: [0, 9.4, 13.0] },
  apartment: { podiumW: 24.6, podiumD: 20.6, podiumZ: 0, podiumY: 6.32, pilH: 6.0, gateZ: 11.2, gateX: 5.8, crownPos: [0, 61.8, -1], badgePos: [0, 10.2, 10.4] },
};

// 六大核心地标买断与升级模型（Lv.1 腰线金边+双侧旗杆 -> Lv.2 立面流光灯柱+门前花坛金雕 -> Lv.3 屋顶尖塔阵+天际光柱+纯金皇冠）
function buildLandmarkCrown(def, upg, lang = 'zh') {
  const lv = clamp(upg?.level || 1, 1, 3);
  const spec = LANDMARK_SPECS[def.id] || LANDMARK_SPECS.stock_exchange;
  const g = new THREE.Group();
  const spinners = [];
  const goldMat = clayMat('#facc15', { roughness: 0.18, metalness: 0.68, clearcoat: 1.0, emissive: '#f59e0b', emissiveIntensity: 0.38 + lv * 0.14 });
  const gemMat = clayMat(def.color, { roughness: 0.1, clearcoat: 1.0, emissive: def.color, emissiveIntensity: 1.15 });
  const marbleMat = clayMat('#fff7ed', { roughness: 0.35, clearcoat: 0.6 });
  const hedgeMat = clayMat('#34a853', { roughness: 0.5 });

  const mk = (geo, mat, x, y, z, sx = 1, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z); m.scale.set(sx, sy, sz); m.rotation.set(rx, ry, rz);
    m.castShadow = true;
    g.add(m);
    return m;
  };

  // ---- Lv.1+：裙楼整圈金色描边腰线 + 大门左右对称黄金迎宾旗杆 ----
  const hw = spec.podiumW / 2, hd = spec.podiumD / 2, pz = spec.podiumZ, py = spec.podiumY;
  mk(UNIT_BOX, goldMat, 0, py, pz + hd, spec.podiumW + 0.28, 0.24, 0.24);
  mk(UNIT_BOX, goldMat, 0, py, pz - hd, spec.podiumW + 0.28, 0.24, 0.24);
  mk(UNIT_BOX, goldMat, -hw, py, pz, 0.24, 0.24, spec.podiumD);
  mk(UNIT_BOX, goldMat, hw, py, pz, 0.24, 0.24, spec.podiumD);

  [-1, 1].forEach((side) => {
    const fx = side * spec.gateX, fz = spec.gateZ;
    mk(CYL_GEO, marbleMat, fx, CITY.CURB + 0.18, fz, 0.48, 0.36, 0.48);
    mk(CYL_GEO, goldMat, fx, CITY.CURB + 2.45, fz, 0.08, 4.4, 0.08);
    mk(SPHERE_GEO, goldMat, fx, CITY.CURB + 4.72, fz, 0.16, 0.16, 0.16);
    mk(UNIT_BOX, gemMat, fx - side * 0.58, CITY.CURB + 4.05, fz, 1.08, 0.68, 0.06);
  });

  // ---- Lv.2+：建筑四角竖向流光灯带柱 + 门前对称大理石花坛与旋转迷你金雕 ----
  if (lv >= 2) {
    [[-hw - 0.06, pz + hd + 0.06], [hw + 0.06, pz + hd + 0.06], [-hw - 0.06, pz - hd - 0.06], [hw + 0.06, pz - hd - 0.06]].forEach(([cx, cz]) => {
      mk(UNIT_BOX, gemMat, cx, CITY.CURB + spec.pilH / 2, cz, 0.24, spec.pilH, 0.24);
    });
    [-1, 1].forEach((side) => {
      const px = side * (spec.gateX - 1.75), fz = spec.gateZ + 0.4;
      mk(UNIT_BOX, marbleMat, px, CITY.CURB + 0.28, fz, 1.35, 0.56, 1.35);
      mk(UNIT_BOX, goldMat, px, CITY.CURB + 0.58, fz, 1.42, 0.08, 1.42);
      mk(UNIT_BOX, hedgeMat, px, CITY.CURB + 0.72, fz, 1.12, 0.24, 1.12);
      const miniGem = mk(new THREE.OctahedronGeometry(0.36, 0), goldMat, px, CITY.CURB + 1.36, fz);
      spinners.push(miniGem);
    });
  }

  // ---- 屋顶黄金冠冕（精准放置在建筑最高顶面之上） ----
  const crown = new THREE.Group();
  crown.position.set(spec.crownPos[0], CITY.CURB + spec.crownPos[1], spec.crownPos[2]);
  g.add(crown);

  const ring = new THREE.Mesh(new THREE.TorusGeometry(2.2 + lv * 0.45, 0.22, 14, 36), goldMat);
  ring.rotation.x = Math.PI / 2;
  crown.add(ring);

  const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.95 + lv * 0.28, 0), lv >= 3 ? goldMat : gemMat);
  gem.position.y = 1.6 + lv * 0.3;
  crown.add(gem);
  spinners.push(gem);

  if (lv >= 2) {
    const halo = new THREE.Mesh(new THREE.TorusGeometry(1.55 + lv * 0.28, 0.11, 10, 32), gemMat);
    halo.rotation.x = Math.PI / 3;
    halo.position.y = 1.6 + lv * 0.3;
    crown.add(halo);
    spinners.push(halo);
  }

  // ---- Lv.3：顶级摩天地标四角黄金尖塔阵 + 柔和天际光柱 + 门前迎宾火炬柱 ----
  if (lv >= 3) {
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2 + Math.PI / 4;
      const spire = new THREE.Mesh(new THREE.ConeGeometry(0.42, 2.9, 12), goldMat);
      spire.position.set(Math.cos(a) * 2.8, 1.45, Math.sin(a) * 2.8);
      crown.add(spire);
    }
    const beamMat = new THREE.MeshBasicMaterial({
      color: '#fde047',
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 1.85, 18, 24, 1, true), beamMat);
    beam.position.y = 9.5;
    crown.add(beam);

    [-1, 1].forEach((side) => {
      const tx = side * (spec.gateX + 1.35), tz = spec.gateZ;
      mk(CYL_GEO, goldMat, tx, CITY.CURB + 1.1, tz, 0.16, 2.2, 0.16);
      mk(SPHERE_GEO, gemMat, tx, CITY.CURB + 2.38, tz, 0.28, 0.28, 0.28);
    });
  }

  // 门楣上方平视清晰可见的董事长荣誉铭牌
  const bName = trEntity(def.id, lang, def.name);
  const badge = makeLabelSprite(`👑 ${bName} Lv.${lv} · ${upg.ownerName}`, {
    height: 0.58,
    bg: 'rgba(120,53,15,0.94)',
    color: '#fef08a',
  });
  badge.position.set(spec.badgePos[0], CITY.CURB + spec.badgePos[1], spec.badgePos[2]);
  g.add(badge);

  g.position.set(def.center[0], 0, def.center[1]);
  g.rotation.y = Math.atan2(def.facing[0], def.facing[1]);
  g.userData = { gem, spinners };
  return g;
}

const CityViewport = ({
  activeEvent, worldYear, stocks, tombstones, npcs, player, soulAccount, look, isPaused, turnSeconds, speed,
  onlineEnabled, clockOffsetRef,
  playerPosRef, teleportRef, remotePlayersRef, uiBlocked,
  cityPlots, buildingUpgrades, drivingCarId, selfChat, waveNonce, lang,
  onSelectBuilding, onSelectTombstone, onSelectNpc, onSelectPlot, onSelectRemote, onNearBuilding, onHover, onHoverPos,
}) => {
  const mountRef = useRef(null);
  const P = useRef({});
  P.current = { activeEvent, worldYear, stocks, tombstones, npcs, player, soulAccount, isPaused, turnSeconds, speed, onlineEnabled, clockOffsetRef, uiBlocked, cityPlots, buildingUpgrades, drivingCarId, lang, onSelectBuilding, onSelectTombstone, onSelectNpc, onSelectPlot, onSelectRemote, onNearBuilding, onHover, onHoverPos };
  const S = useRef(null);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;
    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    if ('outputColorSpace' in renderer) renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);
    renderer.domElement.style.touchAction = 'none';

    const scene = new THREE.Scene();
    scene.fog = new THREE.Fog('#cfe5f5', 110, 460);
    const camera = new THREE.PerspectiveCamera(42, width / height, 0.3, 1800);

    // 天空 + IBL
    const skyMat = createSkyMaterial();
    const sky = new THREE.Mesh(new THREE.SphereGeometry(1200, 32, 16), skyMat);
    sky.renderOrder = -1;
    scene.add(sky);
    const envScene = new THREE.Scene();
    envScene.add(new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), skyMat));
    const pmrem = new THREE.PMREMGenerator(renderer);
    let envRT = null;
    const refreshEnv = () => {
      const rt = pmrem.fromScene(envScene, 0.02, 0.1, 200);
      scene.environment = rt.texture;
      if (envRT) envRT.dispose();
      envRT = rt;
    };

    // 灯光
    const hemi = new THREE.HemisphereLight('#dbeafe', '#6b5b45', 0.6);
    scene.add(hemi);
    const sun = new THREE.DirectionalLight('#fff6e5', 2.4);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const sc = sun.shadow.camera;
    sc.near = 1; sc.far = 320; sc.left = -70; sc.right = 70; sc.top = 70; sc.bottom = -70;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.04;
    scene.add(sun, sun.target);

    const M = createMaterialLibrary();
    const city = buildCity(scene, M);
    const plotGroup = new THREE.Group();
    scene.add(plotGroup);
    const crownGroup = new THREE.Group();
    scene.add(crownGroup);
    const fxGroup = new THREE.Group();
    scene.add(fxGroup);

    // 玩家
    const playerHolder = new THREE.Group();
    scene.add(playerHolder);
    const plumbob = createPlumbob();
    playerHolder.add(plumbob);
    const vfx = new FootVfx(scene);
    const clickMarker = new THREE.Mesh(new THREE.RingGeometry(0.3, 0.45, 32), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0, depthWrite: false }));
    clickMarker.rotation.x = -Math.PI / 2;
    scene.add(clickMarker);

    // 命名 NPC + 普通市民
    const rnd = mulberry32(7);
    const agents = [];
    const spawnAgent = (data, named) => {
      const look = { skinTone: SKIN_TONES[Math.floor(rnd() * SKIN_TONES.length)], hairColor: HAIR_COLORS[Math.floor(rnd() * 5)], hairStyle: HAIR_STYLES[Math.floor(rnd() * HAIR_STYLES.length)].id, accessory: rnd() < 0.25 ? 'glasses' : 'none' };
      const outfit = { shirt: named ? data.color : SHIRT_COLORS[Math.floor(rnd() * SHIRT_COLORS.length)], inner: '#f8fafc', pants: PANTS_COLORS[Math.floor(rnd() * PANTS_COLORS.length)], shoes: rnd() < 0.5 ? '#f5f5f5' : '#222222', sole: '#ffffff' };
      const h = createHuman({ look, outfit, scale: 0.94 + rnd() * 0.12 });
      const start = named ? { x: data.spawn[0], z: data.spawn[1] } : randomSidewalkNode(rnd);
      h.root.position.set(start.x, CITY.CURB, start.z);
      h.root.traverse((o) => { if (named) o.userData.npcId = data.id; });
      scene.add(h.root);
      let label = null, bubble = null;
      if (named) {
        label = makeLabelSprite(data.name, { height: 0.34 });
        label.position.set(0, 2.25, 0);
        h.root.add(label);
        bubble = makeLabelSprite('💬', { height: 0.42, bg: 'rgba(255,255,255,0.92)' });
        bubble.position.set(0, 2.7, 0);
        h.root.add(bubble);
      }
      agents.push({ id: data?.id, named, h, label, bubble, x: start.x, z: start.z, path: [], wait: rnd() * 3, speed: 1.2 + rnd() * 0.6, curSpeed: 0, ry: 0 });
    };
    const NPC_SPAWNS = { npc_1: [-18.5, 18.5], npc_2: [18.5, -18.5], npc_3: [-18.5, -18.5], npc_4: [18.5, 18.5] };
    P.current.npcs.forEach((n) => spawnAgent({ ...n, spawn: NPC_SPAWNS[n.id] || [0, 18.5] }, true));
    for (let k = 0; k < 26; k++) spawnAgent(null, false);

    const remotes = new Map();
    const startPos = playerPosRef.current || { ...PLAYER_START, ry: 0 };

    const state = {
      renderer, scene, camera, sun, hemi, skyMat, M, city, plotGroup, crownGroup, fxGroup, playerHolder, plumbob, vfx, agents, remotes, clickMarker,
      plotMap: new Map(), landmarkMap: new Map(), popAnims: [], bursts: [], plotsReady: false, landmarksReady: false,
      character: null, playerVehicle: null, selfBubble: null, refreshEnv, lastEnvPhase: -1, lastEventId: null,
      yaw: 0.35, pitchAdj: 0, dist: 22, camTarget: new THREE.Vector3(startPos.x, 0, startPos.z),
      keys: {}, target: null, pendingOpen: null, nearId: null, ry: startPos.ry || 0, curSpeed: 0, dayT: 0.2, sub: 0, lastTurn: null,
      hoverAt: 0, lastHoverLabel: null, stuckT: 0, snow: null,
    };
    S.current = state;
    playerPosRef.current = { x: startPos.x, z: startPos.z, ry: startPos.ry || 0 };

    // 雪
    const snowGeo = new THREE.BufferGeometry();
    const SN = 2600;
    const snowPos = new Float32Array(SN * 3);
    for (let k = 0; k < SN; k++) { snowPos[k * 3] = (Math.random() - 0.5) * 120; snowPos[k * 3 + 1] = Math.random() * 60; snowPos[k * 3 + 2] = (Math.random() - 0.5) * 120; }
    snowGeo.setAttribute('position', new THREE.BufferAttribute(snowPos, 3));
    const snow = new THREE.Points(snowGeo, new THREE.PointsMaterial({ size: 0.28, map: makeDotTexture(), transparent: true, depthWrite: false, color: '#ffffff', opacity: 0.9 }));
    snow.frustumCulled = false; snow.visible = false;
    scene.add(snow);
    state.snow = snow;

    // ---------------- 输入 ----------------
    const isTyping = (e) => { const t = e.target; return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable); };
    const onKeyDown = (e) => { if (isTyping(e)) return; state.keys[e.code] = true; if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) { state.target = null; state.pendingOpen = null; } };
    const onKeyUp = (e) => { state.keys[e.code] = false; };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);

    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const pick = (cx, cy) => {
      const rect = renderer.domElement.getBoundingClientRect();
      ndc.set(((cx - rect.left) / rect.width) * 2 - 1, -((cy - rect.top) / rect.height) * 2 + 1);
      raycaster.setFromCamera(ndc, camera);
      const remoteRoots = Array.from(remotes.values()).map((r) => r.h.root);
      const objs = [...remoteRoots, ...agents.filter((a) => a.named).map((a) => a.h.root), plotGroup, city.tombGroup, ...city.interactive, ...city.doorRings];
      const hit = raycaster.intersectObjects(objs, true).find((h) => !(h.object.isSprite));
      if (hit) {
        const u = hit.object.userData;
        if (u.remoteId) return { kind: 'remote', id: u.remoteId };
        if (u.npcId) return { kind: 'npc', id: u.npcId };
        if (u.plotId) return { kind: 'plot', id: u.plotId };
        if (u.tombId) return { kind: 'tomb', id: u.tombId };
        if (u.buildingId) return { kind: 'building', id: u.buildingId };
      }
      const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -CITY.CURB);
      const pt = new THREE.Vector3();
      if (raycaster.ray.intersectPlane(plane, pt)) return { kind: 'ground', point: pt };
      return null;
    };
    let down = null;
    const onPointerDown = (e) => { down = { x: e.clientX, y: e.clientY, button: e.button, drag: false }; renderer.domElement.setPointerCapture?.(e.pointerId); };
    const onPointerMove = (e) => {
      if (down) {
        const dx = e.clientX - down.x, dy = e.clientY - down.y;
        if (!down.drag && Math.hypot(dx, dy) > 6) down.drag = true;
        if (down.drag) {
          state.yaw -= (e.movementX || 0) * 0.006;
          state.pitchAdj = clamp(state.pitchAdj + (e.movementY || 0) * 0.003, -0.35, 0.45);
        }
        return;
      }
      const pp = P.current;
      if (state.lastHoverLabel) pp.onHoverPos?.(e.clientX, e.clientY);
      const now = performance.now();
      if (now - state.hoverAt < 90) return;
      state.hoverAt = now;
      const r = pick(e.clientX, e.clientY);
      const tHover = I18N[pp.lang] || I18N.zh;
      let label = null;
      if (r?.kind === 'remote') {
        const rp = (remotePlayersRef.current || {})[r.id];
        label = rp ? `🌐 ${rp.name} · ${tHover.hoverInteract}` : null;
      } else if (r?.kind === 'npc') {
        const n = pp.npcs.find((q) => q.id === r.id);
        label = n ? `${trEntity(n.id, pp.lang, n.name)} · ${trEntity(`${n.id}_role`, pp.lang, n.roleTag)}` : null;
      } else if (r?.kind === 'plot') {
        const pd = CITY_PLOTS.find((q) => q.id === r.id);
        const built = pp.cityPlots?.[r.id];
        if (built) {
          const pj = PLOT_PROJECTS.find((p) => p.id === built.projectId);
          label = `${pj?.icon || '🏗️'} ${pj ? trEntity(pj.id, pp.lang, pj.name) : tHover.plotTitle} Lv.${built.level} (${built.ownerName})`;
        } else {
          label = pd ? `🏗️ ${trEntity(pd.id, pp.lang, pd.name)} · ${tHover.hoverBuild}` : null;
        }
      } else if (r?.kind === 'tomb') {
        const tb = pp.tombstones.find((q) => q.id === r.id);
        label = tb ? `🪦 ${trEntity(tb.id, pp.lang, tb.name)}` : null;
      } else if (r?.kind === 'building') {
        const b = BUILDINGS_LIST.find((q) => q.id === r.id);
        label = b ? `${b.icon} ${trEntity(b.id, pp.lang, b.name)} · ${trEntity(`${b.id}_desc`, pp.lang, b.desc)}` : null;
      }
      renderer.domElement.style.cursor = label ? 'pointer' : 'default';
      if (label !== state.lastHoverLabel) {
        state.lastHoverLabel = label;
        pp.onHover(label ? { x: e.clientX, y: e.clientY, label } : null);
      }
    };
    const onPointerUp = (e) => {
      const d = down; down = null;
      if (!d || d.drag || d.button !== 0) return;
      const pp = P.current;
      if (pp.player.status !== 'ALIVE' || pp.uiBlocked) return;
      const r = pick(e.clientX, e.clientY);
      if (!r) return;
      if (r.kind === 'remote') { const rp = (remotePlayersRef.current || {})[r.id]; if (rp) pp.onSelectRemote(rp); return; }
      if (r.kind === 'npc') { const n = pp.npcs.find((q) => q.id === r.id); if (n) pp.onSelectNpc(n); return; }
      if (r.kind === 'plot') { pp.onSelectPlot(r.id); return; }
      if (r.kind === 'tomb') { const t = pp.tombstones.find((q) => q.id === r.id); if (t) pp.onSelectTombstone(t); return; }
      if (r.kind === 'building') {
        const b = BUILDINGS_LIST.find((q) => q.id === r.id);
        const pos = playerPosRef.current;
        if (Math.hypot(pos.x - b.door[0], pos.z - b.door[1]) < 4) { pp.onSelectBuilding(b); return; }
        state.target = { x: b.door[0], z: b.door[1] };
        state.pendingOpen = b.id;
        clickMarker.position.set(b.door[0], CITY.CURB + 0.05, b.door[1]); clickMarker.material.opacity = 1;
        return;
      }
      if (r.kind === 'ground') {
        state.target = { x: r.point.x, z: r.point.z };
        state.pendingOpen = null;
        clickMarker.position.set(r.point.x, groundHeightAt(r.point.x, r.point.z) + 0.04, r.point.z);
        clickMarker.material.opacity = 1;
      }
    };
    const onWheel = (e) => { e.preventDefault(); state.dist = clamp(state.dist * (e.deltaY > 0 ? 1.1 : 0.9), 7, 95); };
    const onContext = (e) => e.preventDefault();
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('wheel', onWheel, { passive: false });
    renderer.domElement.addEventListener('contextmenu', onContext);

    const onResize = () => {
      const w = container.clientWidth || window.innerWidth, h = container.clientHeight || window.innerHeight;
      renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix();
    };
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onResize) : null;
    ro ? ro.observe(container) : window.addEventListener('resize', onResize);

    // ---------------- 90秒三阶段昼夜光影循环 ----------------
    // 0s~50s 白昼黄金期 | 50s~75s 黄昏收尾期(晚霞橘粉+路灯亮起) | 75s~90s 星夜结算预警(梦幻星夜+巨幕脉冲边框)
    const cTop = new THREE.Color(), cHor = new THREE.Color(), tmpC = new THREE.Color();
    const sunDirVec = new THREE.Vector3(), skySunVec = new THREE.Vector3(), nightDirVec = new THREE.Vector3(-0.4, 0.82, -0.3).normalize();
    const C = {
      dayTop: new THREE.Color('#257ce8'), dayHor: new THREE.Color('#ffe5bd'),
      duskTop: new THREE.Color('#7c4ddb'), duskHor: new THREE.Color('#ff8f70'),
      nightTop: new THREE.Color('#0a1128'), nightHor: new THREE.Color('#1d2d50'),
    };
    const applyTimeOfDay = (elapsedSec, ev, animT) => {
      const e = clamp(elapsedSec, 0, TURN_DURATION_SEC);
      // 阶段平滑权重：dayW (0~50s), duskW (50~75s), nightW (75~90s)
      const toDusk = smooth(PHASE_DAY_END - 4, PHASE_DAY_END + 6, e);
      const toNight = smooth(PHASE_DUSK_END - 4, PHASE_DUSK_END + 4, e);
      const dayW = 1 - toDusk;
      const duskW = toDusk * (1 - toNight);
      const nightW = toNight;

      cTop.copy(C.dayTop).lerp(C.duskTop, toDusk).lerp(C.nightTop, toNight);
      cHor.copy(C.dayHor).lerp(C.duskHor, toDusk).lerp(C.nightHor, toNight);
      cHor.lerp(tmpC.set(ev.skyTint), 0.14 * dayW);
      skyMat.uniforms.topColor.value.copy(cTop);
      skyMat.uniforms.horizonColor.value.copy(cHor);
      skyMat.uniforms.groundColor.value.copy(cHor).multiplyScalar(0.84);

      // 太阳高度：白昼高照 -> 黄昏落向地平线 -> 星夜落入地平线下（复用 Vector3，零临时分配）
      const sunProgress = clamp(e / PHASE_DUSK_END, 0, 1);
      const az = Math.PI * (0.14 + sunProgress * 0.78);
      const el = nightW > 0.5 ? -0.18 : lerp(0.52, 0.92, Math.sin(sunProgress * Math.PI * 0.65)) * (1 - toDusk * 0.78) + 0.04 * duskW;
      sunDirVec.set(Math.cos(az), Math.max(el, 0.06) * 1.1, 0.45).normalize();
      skySunVec.set(Math.cos(az), el, 0.45).normalize();
      skyMat.uniforms.sunDir.value.copy(skySunVec);
      skyMat.uniforms.sunStrength.value = 1 - nightW;

      const isNight = nightW > 0.45;
      state.lightDir = isNight ? nightDirVec : sunDirVec;
      sun.color.set('#fff8ed').lerp(tmpC.set('#ff9b6a'), duskW).lerp(tmpC.set('#a5b4fc'), nightW);
      sun.intensity = 2.8 * dayW + 1.45 * duskW + 0.52 * nightW;
      hemi.intensity = 0.70 * dayW + 0.48 * duskW + 0.30 * nightW;
      hemi.color.set('#e0f2fe').lerp(tmpC.set('#fbcfe8'), duskW * 0.65).lerp(tmpC.set('#818cf8'), nightW * 0.6);
      hemi.groundColor.set('#d6a88c');
      scene.fog.color.copy(cHor);
      scene.fog.near = ev.snow ? 45 : 135;
      scene.fog.far = ev.snow ? 260 : 520;
      if ('environmentIntensity' in scene) scene.environmentIntensity = 0.82 * dayW + 0.58 * duskW + 0.38 * nightW;

      // 路灯与窗户：黄昏收尾期(50s+)亮起，星夜更璀璨
      const lampOn = clamp(toDusk * 0.9 + nightW * 0.3, 0, 1);
      M.window.emissiveIntensity = lampOn * 1.65;
      city.towerMats.forEach((m) => { m.emissiveIntensity = 0.03 + lampOn * 1.7; });
      M.lamp.emissiveIntensity = lampOn * 4.4;
      M.neon.emissiveIntensity = 0.55 + lampOn * 1.75;
      state.night = nightW;

      // 梦幻星夜点阵（75s ~ 90s 渐显并闪烁）
      if (city.starMat) {
        city.starMat.opacity = nightW * (0.72 + 0.25 * Math.sin(animT * 2.2));
      }

      // 广场全息巨幕边框脉冲闪烁（75s ~ 90s 预警，最后 5 秒高频红金闪烁）
      if (city.jumbo?.frameMat) {
        const remaining = TURN_DURATION_SEC - e;
        if (e >= PHASE_DUSK_END) {
          const isFinal5 = remaining <= TRADE_LOCK_REMAINING;
          const pulse = 0.5 + 0.5 * Math.sin(animT * (isFinal5 ? 14 : 6));
          city.jumbo.frameMat.color.set(isFinal5 ? '#fb7185' : '#fbbf24').lerp(tmpC.set('#fde047'), pulse * 0.5);
          city.jumbo.frameMat.emissive.copy(city.jumbo.frameMat.color);
          city.jumbo.frameMat.emissiveIntensity = isFinal5 ? (1.4 + pulse * 2.8) : (0.9 + pulse * 1.6);
        } else if (e >= PHASE_DAY_END) {
          city.jumbo.frameMat.color.set('#fb923c');
          city.jumbo.frameMat.emissive.set('#fb923c');
          city.jumbo.frameMat.emissiveIntensity = 0.85;
        } else {
          city.jumbo.frameMat.color.set('#38bdf8');
          city.jumbo.frameMat.emissive.set('#38bdf8');
          city.jumbo.frameMat.emissiveIntensity = 0.5;
        }
      }

      // IBL 环境反射仅在「白昼 / 黄昏 / 星夜」三阶段切换或世界事件变化时更新（每90秒仅3次，消除每4秒周期性掉帧）
      const envPhase = e < PHASE_DAY_END ? 0 : e < PHASE_DUSK_END ? 1 : 2;
      if (state.lastEnvPhase !== envPhase || state.lastEventId !== ev.eventId) {
        state.lastEnvPhase = envPhase; state.lastEventId = ev.eventId;
        refreshEnv();
      }
    };

    // ---------------- 主循环 ----------------
    const clock = new THREE.Clock();
    const camPos = new THREE.Vector3();
    const wantCamTarget = new THREE.Vector3();
    const fallbackLightDir = new THREE.Vector3(0.5, 0.8, 0.3);
    const npcLookup = {};
    let raf;
    const resolveCollision = (x, z, r = 0.38) => {
      for (const c of city.colliders) {
        if (x > c.minX - r && x < c.maxX + r && z > c.minZ - r && z < c.maxZ + r) {
          const dl = x - (c.minX - r), dr = c.maxX + r - x, dt = z - (c.minZ - r), db = c.maxZ + r - z;
          const m = Math.min(dl, dr, dt, db);
          if (m === dl) x = c.minX - r; else if (m === dr) x = c.maxX + r; else if (m === dt) z = c.minZ - r; else z = c.maxZ + r;
        }
      }
      return [clamp(x, -260, 260), clamp(z, -260, 260)];
    };

    const loop = () => {
      raf = requestAnimationFrame(loop);
      const dt = Math.min(clock.getDelta(), 0.05);
      const pp = P.current;
      const t = performance.now() * 0.001;
      const alive = pp.player.status === 'ALIVE';

      // 全服同步 90 秒时钟（联机模式毫秒级 UTC 对齐；离线模式沿用本地暂停/倍速）
      let elapsedSec;
      if (pp.onlineEnabled) {
        elapsedSec = getWorldClockState(Date.now(), pp.clockOffsetRef?.current || 0).elapsed;
      } else {
        if (state.lastTurn !== pp.turnSeconds) { state.lastTurn = pp.turnSeconds; state.sub = 0; }
        else if (!pp.isPaused && alive) state.sub = Math.min(1, state.sub + dt * pp.speed);
        elapsedSec = clamp(TURN_DURATION_SEC - pp.turnSeconds + state.sub, 0, TURN_DURATION_SEC);
      }
      applyTimeOfDay(elapsedSec, pp.activeEvent, t);

      // 传送
      if (teleportRef.current) {
        const tp = teleportRef.current; teleportRef.current = null;
        playerPosRef.current = { x: tp.x, z: tp.z, ry: playerPosRef.current.ry };
        state.target = null; state.pendingOpen = null;
        state.camTarget.set(tp.x, 0, tp.z);
      }

      // 玩家移动
      let { x, z } = playerPosRef.current;
      let mvx = 0, mvz = 0;
      if (alive && !pp.uiBlocked) {
        const k = state.keys;
        const f = (k.KeyW || k.ArrowUp ? 1 : 0) - (k.KeyS || k.ArrowDown ? 1 : 0);
        const s = (k.KeyD || k.ArrowRight ? 1 : 0) - (k.KeyA || k.ArrowLeft ? 1 : 0);
        if (f || s) {
          const sy = Math.sin(state.yaw), cy = Math.cos(state.yaw);
          mvx = -sy * f + cy * s; mvz = -cy * f - sy * s;
        } else if (state.target) {
          const dx = state.target.x - x, dz = state.target.z - z;
          const dd = Math.hypot(dx, dz);
          if (dd < 0.25) {
            state.target = null;
            if (state.pendingOpen) { const b = BUILDINGS_LIST.find((q) => q.id === state.pendingOpen); state.pendingOpen = null; if (b) pp.onSelectBuilding(b); }
          } else { mvx = dx / dd; mvz = dz / dd; }
        }
      }
      const run = state.keys.ShiftLeft || state.keys.ShiftRight || (state.target && Math.hypot(state.target.x - x, state.target.z - z) > 25);
      const carCfg = pp.drivingCarId ? VEHICLES_CONFIG.find((c) => c.id === pp.drivingCarId) : null;
      const walkSpd = carCfg ? carCfg.walkSpeed : 4.6;
      const runSpd = carCfg ? carCfg.runSpeed : 9.0;
      const targetSpeed = mvx || mvz ? (run ? runSpd : walkSpd) : 0;
      state.curSpeed = lerp(state.curSpeed, targetSpeed, 1 - Math.exp(-dt * 10));
      if (mvx || mvz) {
        const len = Math.hypot(mvx, mvz);
        const nx = x + (mvx / len) * state.curSpeed * dt, nz = z + (mvz / len) * state.curSpeed * dt;
        const [rx, rz] = resolveCollision(nx, nz, carCfg ? 0.65 : 0.38);
        if (state.target && Math.hypot(rx - x, rz - z) < state.curSpeed * dt * 0.2) { state.stuckT += dt; if (state.stuckT > 0.6) { state.target = null; state.pendingOpen = null; state.stuckT = 0; } } else state.stuckT = 0;
        x = rx; z = rz;
        const want = Math.atan2(mvx, mvz);
        let diff = want - state.ry; diff = Math.atan2(Math.sin(diff), Math.cos(diff));
        state.ry += diff * (1 - Math.exp(-dt * 12));
      }
      playerPosRef.current = { x, z, ry: state.ry };
      const gy = groundHeightAt(x, z);
      playerHolder.position.set(x, lerp(playerHolder.position.y, gy, 0.3), z);
      if (state.playerVehicle) {
        state.playerVehicle.rotation.y = state.ry;
        state.playerVehicle.position.y = Math.sin(t * 12) * (state.curSpeed > 1 ? 0.025 : 0.005);
      }
      if (state.character) {
        state.character.root.rotation.y = state.ry;
        state.character.root.position.y = carCfg ? 0.22 : 0;
        state.character.update(dt, carCfg ? 0 : state.curSpeed);
      }
      playerHolder.visible = alive;
      plumbob.position.set(0, (carCfg ? 2.48 : 2.25) + Math.sin(t * 2) * 0.05, 0);
      plumbob.rotation.y += dt * 1.5;
      const mc = moodColor(pp.player.san, pp.player.maxSan);
      plumbob.material.color.set(mc); plumbob.material.emissive.set(mc);
      vfx.ring.visible = alive && !carCfg;
      vfx.update(dt, x, playerHolder.position.y, z, state.curSpeed > 0.5);
      clickMarker.material.opacity = Math.max(0, clickMarker.material.opacity - dt * 1.2);

      // 旋转共创建筑与买断地标的动态装饰（皇冠宝石、咖啡杯招牌、星象仪、艺术雕塑）
      crownGroup.children.forEach((cg) => {
        const sp = cg.userData?.spinners;
        if (sp) sp.forEach((m, idx) => { m.rotation.y += dt * (idx === 0 ? 1.4 : -1.0); });
      });
      plotGroup.children.forEach((pg) => {
        const sp = pg.userData?.spinners;
        if (sp) sp.forEach((m) => { m.rotation.y += dt * 1.1; });
      });

      // 新建 / 升级弹性生长动画 (backOut 0.42s)
      for (let i = state.popAnims.length - 1; i >= 0; i--) {
        const pa = state.popAnims[i];
        pa.t += dt;
        const p = clamp(pa.t / pa.dur, 0, 1);
        const c1 = 1.70158, c3 = c1 + 1;
        const eased = 1 + c3 * Math.pow(p - 1, 3) + c1 * Math.pow(p - 1, 2);
        const s = lerp(pa.fromScale, 1, eased);
        pa.obj.scale.set(Math.max(0.01, s), Math.max(0.01, s), Math.max(0.01, s));
        if (p >= 1) {
          pa.obj.scale.set(1, 1, 1);
          state.popAnims.splice(i, 1);
        }
      }

      // 升级庆贺粒子光环动画与自动释放
      for (let i = state.bursts.length - 1; i >= 0; i--) {
        const b = state.bursts[i];
        b.t += dt;
        const p = clamp(b.t / b.dur, 0, 1);
        const rs = 0.6 + p * 1.65;
        b.ring.scale.set(rs, rs, rs);
        b.ring.material.opacity = (1 - p) * 0.85;
        const arr = b.pts.geometry.attributes.position.array;
        for (let k = 0; k < b.vel.length / 3; k++) {
          b.vel[k * 3 + 1] -= 4.2 * dt;
          arr[k * 3] += b.vel[k * 3] * dt;
          arr[k * 3 + 1] += b.vel[k * 3 + 1] * dt;
          arr[k * 3 + 2] += b.vel[k * 3 + 2] * dt;
        }
        b.pts.geometry.attributes.position.needsUpdate = true;
        b.pts.material.opacity = 1 - p * p;
        if (p >= 1) {
          fxGroup.remove(b.ring);
          fxGroup.remove(b.pts);
          b.ring.geometry.dispose();
          b.ring.material.dispose();
          b.pts.geometry.dispose();
          b.pts.material.map?.dispose();
          b.pts.material.dispose();
          state.bursts.splice(i, 1);
        }
      }

      // 入口检测
      let near = null;
      BUILDINGS_LIST.forEach((b) => { if (Math.hypot(x - b.door[0], z - b.door[1]) < 3.6) near = b.id; });
      if (near !== state.nearId) { state.nearId = near; pp.onNearBuilding(near); }
      city.doorRings.forEach((r) => {
        const active = r.userData.buildingId === near;
        const s = active ? 1.25 + Math.sin(t * 6) * 0.08 : 1 + Math.sin(t * 2.5) * 0.05;
        r.scale.set(s, s, s);
        r.material.opacity = active ? 1 : 0.7;
      });

      // 市民 AI（预先构建 NPC 索引表，避免循环内重复线性查找）
      for (let i = 0; i < pp.npcs.length; i++) npcLookup[pp.npcs[i].id] = pp.npcs[i];
      agents.forEach((a) => {
        if (a.path.length === 0) {
          a.wait -= dt;
          a.curSpeed = lerp(a.curSpeed, 0, 0.15);
          if (a.wait <= 0) {
            const tgt = nearbySidewalkNode(a.x, a.z);
            a.path = [{ x: tgt.x, z: a.z }, tgt];
            a.wait = 1 + Math.random() * 4;
          }
        } else {
          const w = a.path[0];
          const dx = w.x - a.x, dz = w.z - a.z;
          const dd = Math.hypot(dx, dz);
          if (dd < 0.2) a.path.shift();
          else {
            a.curSpeed = lerp(a.curSpeed, a.speed, 0.1);
            a.x += (dx / dd) * a.curSpeed * dt; a.z += (dz / dd) * a.curSpeed * dt;
            const want = Math.atan2(dx, dz);
            let diff = want - a.ry; diff = Math.atan2(Math.sin(diff), Math.cos(diff));
            a.ry += diff * 0.15;
          }
        }
        a.h.root.position.set(a.x, groundHeightAt(a.x, a.z), a.z);
        a.h.root.rotation.y = a.ry;
        const dist = Math.hypot(a.x - x, a.z - z);
        a.h.root.visible = dist < 160;
        if (a.h.root.visible) a.h.update(dt, a.curSpeed);
        if (a.named) {
          a.label.rotation.y = -a.ry;
          a.label.visible = dist < 30;
          const npc = npcLookup[a.id];
          a.bubble.visible = dist < 30 && !!npc?.contractOffer && pp.player.partnerId !== a.id;
          a.bubble.position.y = 2.7 + Math.sin(t * 3) * 0.05;
        }
      });

      // 联网玩家（支持点击互动、3D头顶聊天气泡、挥手、座驾同步与跨世故人标识）
      const net = remotePlayersRef.current || {};
      const bondedMap = pp.soulAccount?.bondedPeers || {};
      Object.values(net).forEach((rp) => {
        const isReunion = bondedMap[rp.id] && ((rp.generation || 1) > (bondedMap[rp.id].theirGen || 1) || (pp.soulAccount?.generation || 1) > (bondedMap[rp.id].myGen || 1));
        const fullSig = `${rp.sig}_${rp.drivingCarId || ''}_${rp.generation || 1}_${isReunion ? 'R' : ''}`;
        let r = remotes.get(rp.id);
        if (!r || r.sig !== fullSig) {
          if (r) { scene.remove(r.holder); disposeObject(r.holder); }
          const holder = new THREE.Group();
          const h = createHuman({ look: rp.look || { skinTone: SKIN_TONES[1], hairColor: HAIR_COLORS[0], hairStyle: 'short' }, skinId: rp.skinId, halo: rp.halo });
          if (rp.drivingCarId) {
            const rv = createPlayerVehicleMesh(rp.drivingCarId);
            if (rv) holder.add(rv);
            h.root.position.y = 0.22;
          }
          holder.add(h.root);
          holder.traverse((o) => { o.userData.remoteId = rp.id; });
          const genTag = rp.generation > 1 ? ` · G${rp.generation}` : '';
          const reunionIcon = isReunion ? '✨ ' : '';
          const label = makeLabelSprite(`${reunionIcon}${rp.flag || '🌐'} ${rp.name}${genTag}`, {
            height: 0.35,
            bg: isReunion ? 'rgba(168,85,247,0.92)' : 'rgba(16,185,129,0.88)',
          });
          label.position.set(0, rp.drivingCarId ? 2.52 : 2.3, 0);
          holder.add(label);
          scene.add(holder);
          r = { holder, h, x: rp.x, z: rp.z, ry: rp.ry, sig: fullSig, chatText: '', chatSprite: null, waveNonce: rp.waveNonce || 0, driving: !!rp.drivingCarId };
          remotes.set(rp.id, r);
        }
        if (rp.waveNonce && rp.waveNonce !== r.waveNonce) {
          r.waveNonce = rp.waveNonce;
          r.h.triggerWave();
        }
        const chatTxt = resolveChatDisplay(rp.chat, rp.phraseId, pp.lang || 'zh');
        if (chatTxt !== r.chatText) {
          r.chatText = chatTxt;
          if (r.chatSprite) { r.holder.remove(r.chatSprite); r.chatSprite.material.map?.dispose(); r.chatSprite.material.dispose(); r.chatSprite = null; }
          if (chatTxt) {
            const sp = makeLabelSprite(`💬 ${chatTxt}`, { height: 0.38, bg: 'rgba(255,255,255,0.92)', color: '#0f172a' });
            sp.position.set(0, r.driving ? 2.95 : 2.75, 0);
            r.holder.add(sp);
            r.chatSprite = sp;
          }
        }
        const dx = rp.x - r.x, dz = rp.z - r.z;
        const sp = Math.hypot(dx, dz) / Math.max(dt, 0.001);
        r.x = lerp(r.x, rp.x, 0.18); r.z = lerp(r.z, rp.z, 0.18); r.ry = rp.ry;
        r.holder.position.set(r.x, groundHeightAt(r.x, r.z), r.z);
        r.holder.rotation.y = r.ry;
        r.h.update(dt, r.driving ? 0 : Math.min(sp * 0.15, 9));
      });
      remotes.forEach((r, id) => { if (!net[id]) { scene.remove(r.holder); disposeObject(r.holder); remotes.delete(id); } });

      // 车流
      city.cars.forEach((c) => {
        c.t += c.dir * c.speed * dt;
        if (c.t > CITY.EXTENT + 6) c.t = -CITY.EXTENT - 6;
        if (c.t < -CITY.EXTENT - 6) c.t = CITY.EXTENT + 6;
        const off = c.dir * 2;
        if (c.axis === 'z') { c.group.position.set(c.line - off, 0.02, c.t); c.group.rotation.y = c.dir > 0 ? 0 : Math.PI; }
        else { c.group.position.set(c.t, 0.02, c.line + off); c.group.rotation.y = c.dir > 0 ? Math.PI / 2 : -Math.PI / 2; }
      });
      city.cars[0] && (city.cars[0].group.children[3].material.emissiveIntensity = 0.2 + state.night * 3);
      city.clouds.forEach((c, i) => { c.position.x += dt * (1.5 + (i % 3)); if (c.position.x > 320) c.position.x = -320; });

      // 雪
      snow.visible = !!pp.activeEvent.snow;
      if (snow.visible) {
        const arr = snow.geometry.attributes.position.array;
        for (let k = 0; k < SN; k++) {
          arr[k * 3 + 1] -= dt * (3 + (k % 5) * 0.4);
          arr[k * 3] += Math.sin(t + k) * dt * 0.3;
          if (arr[k * 3 + 1] < 0) arr[k * 3 + 1] = 60;
        }
        snow.geometry.attributes.position.needsUpdate = true;
        snow.position.set(x, 0, z);
      }

      // 镜头（复用向量，零临时分配）
      wantCamTarget.set(x, gy + 1.2, z);
      state.camTarget.lerp(wantCamTarget, 1 - Math.exp(-dt * 6));
      const pitch = clamp(lerp(0.32, 0.95, (state.dist - 7) / 88) + state.pitchAdj, 0.12, 1.35);
      const hd = state.dist * Math.cos(pitch);
      camPos.set(state.camTarget.x + Math.sin(state.yaw) * hd, state.camTarget.y + state.dist * Math.sin(pitch), state.camTarget.z + Math.cos(state.yaw) * hd);
      camera.position.lerp(camPos, 1 - Math.exp(-dt * 8));
      camera.lookAt(state.camTarget);
      sky.position.copy(camera.position);

      // 阴影跟随（按 2m 步长网格对齐，消除移动时阴影边缘亚像素闪烁抖动）
      const ld = state.lightDir || fallbackLightDir;
      const sx = Math.round(x * 0.5) * 2;
      const sz = Math.round(z * 0.5) * 2;
      sun.target.position.set(sx, 0, sz);
      sun.position.set(sx + ld.x * 150, ld.y * 150, sz + ld.z * 150);

      renderer.render(scene, camera);
    };
    loop();

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      ro ? ro.disconnect() : window.removeEventListener('resize', onResize);
      renderer.domElement.removeEventListener('wheel', onWheel);
      pmrem.dispose();
      envRT?.dispose();
      renderer.dispose();
      container.innerHTML = '';
      S.current = null;
    };
  }, []);

  // 玩家外观重建
  const skinId = soulAccount.equippedSkin;
  const halo = player.traits.includes('T20');
  const lookKey = JSON.stringify(look);
  useEffect(() => {
    const st = S.current;
    if (!st) return;
    if (st.character) { st.playerHolder.remove(st.character.root); st.character.dispose(); }
    st.character = createHuman({ look, skinId, halo });
    st.playerHolder.add(st.character.root);
  }, [skinId, halo, lookKey]);

  useEffect(() => { S.current?.vfx.setVfx(soulAccount.equippedVfx); }, [soulAccount.equippedVfx]);

  // 巨幕随语言与时事动态刷新
  useEffect(() => {
    const st = S.current;
    if (!st) return;
    const { canvas, tex } = st.city.jumbo;
    drawJumbotron(canvas.getContext('2d'), canvas.width, canvas.height, activeEvent, worldYear, stocks, lang);
    tex.needsUpdate = true;
  }, [activeEvent, worldYear, stocks, lang]);

  // 六大建筑 3D 气泡招牌随语言实时切换
  useEffect(() => {
    const st = S.current;
    if (!st?.city?.buildingSigns) return;
    st.city.buildingSigns.forEach((s) => s?.userData?.updateSign?.(lang));
  }, [lang]);

  // 墓碑
  useEffect(() => {
    const st = S.current;
    if (!st) return;
    const g = st.city.tombGroup;
    while (g.children.length) { const c = g.children.pop(); c.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); o.material.map?.dispose(); o.material.dispose(); } }); }
    const stoneMat = new THREE.MeshStandardMaterial({ color: '#8b9096', roughness: 0.6, metalness: 0.1 });
    tombstones.slice(0, 6).forEach((tb, k) => {
      const t = new THREE.Group();
      t.position.set((k % 2) * 2.6, 0, Math.floor(k / 2) * 3 - 3);
      t.rotation.y = Math.PI / 2;
      const slab = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.2, 0.22), stoneMat); slab.position.y = 0.6;
      const top = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.22, 24, 1, false, 0, Math.PI), stoneMat); top.rotation.set(Math.PI / 2, Math.PI / 2, 0); top.position.y = 1.2;
      top.rotation.set(0, 0, 0); top.rotation.x = Math.PI / 2; top.rotation.z = -Math.PI / 2;
      const base = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.18, 0.7), stoneMat); base.position.y = 0.09;
      const c = makeCanvas(256, 256); const ctx = c.getContext('2d');
      ctx.fillStyle = '#e5e7eb'; ctx.textAlign = 'center';
      ctx.font = 'bold 34px "PingFang SC",sans-serif'; ctx.fillText(tb.name.slice(0, 7), 128, 90);
      ctx.font = '26px "PingFang SC",sans-serif'; ctx.fillStyle = '#cbd5e1'; ctx.fillText(`享年 ${tb.age}`, 128, 140);
      ctx.fillText(`💐${tb.flowers}  💦${tb.spits}`, 128, 190);
      const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.95, 0.95), new THREE.MeshStandardMaterial({ map: srgb(new THREE.CanvasTexture(c)), transparent: true, roughness: 0.8 }));
      plate.position.set(0, 0.7, 0.115);
      [slab, top, base].forEach((m) => { m.castShadow = true; m.receiveShadow = true; });
      t.add(slab, top, base, plate);
      if (tb.flowers > 0) {
        for (let f = 0; f < Math.min(tb.flowers, 8); f++) {
          const fl = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 6), new THREE.MeshStandardMaterial({ color: ['#f43f5e', '#facc15', '#f9fafb', '#a855f7'][f % 4] }));
          fl.position.set(-0.5 + f * 0.14, 0.24, 0.3);
          t.add(fl);
        }
      }
      t.traverse((o) => { o.userData.tombId = tb.id; });
      g.add(t);
    });
  }, [tombstones]);

  // 共创城市地块：增量单点更新（只更新变化的那一个地块，仅点赞只换头顶标签，新建/升级带弹性生长与粒子环）
  useEffect(() => {
    const st = S.current;
    if (!st) return;
    const g = st.plotGroup;
    const map = st.plotMap;
    const animate = st.plotsReady;

    CITY_PLOTS.forEach((pd) => {
      const built = cityPlots?.[pd.id] || null;
      const meshSig = built ? `${built.projectId}|${built.level || 1}` : `empty|${lang}`;
      const labelSig = built ? `${meshSig}|${built.ownerName || ''}|${built.likes || 0}|${lang}` : meshSig;
      const prev = map.get(pd.id);

      if (prev && prev.meshSig === meshSig) {
        // 3D 结构未变（如仅点赞或切换语言），只替换头顶文字 Sprite，建筑模型零闪烁
        if (prev.labelSig !== labelSig && built) {
          const proj = PLOT_PROJECTS.find((p) => p.id === built.projectId) || PLOT_PROJECTS[0];
          const lv = clamp(built.level || 1, 1, 3);
          const oldSp = prev.group.userData.labelSprite;
          if (oldSp) {
            prev.group.remove(oldSp);
            oldSp.material?.map?.dispose?.();
            oldSp.material?.dispose?.();
          }
          const newSp = makeLabelSprite(makePlotLabelText(proj, lv, built, lang), { height: 0.4, bg: 'rgba(15,23,42,0.88)' });
          newSp.position.set(0, prev.group.userData.labelY || 4.5, 0);
          newSp.userData.plotId = pd.id;
          prev.group.add(newSp);
          prev.group.userData.labelSprite = newSp;
          prev.labelSig = labelSig;
        }
        return;
      }

      const prevLv = prev?.level || 0;
      const nextLv = built ? clamp(built.level || 1, 1, 3) : 0;
      if (prev) {
        g.remove(prev.group);
        disposeObject(prev.group);
        st.popAnims = st.popAnims.filter((a) => a.obj !== prev.group);
      }
      const nextGroup = buildPlotStructure(pd, built, lang);
      g.add(nextGroup);
      map.set(pd.id, { meshSig, labelSig, level: nextLv, group: nextGroup });

      if (animate && built && nextLv >= prevLv) {
        const fromScale = prevLv === 0 ? 0.04 : 0.76;
        nextGroup.scale.setScalar(fromScale);
        st.popAnims.push({ obj: nextGroup, t: 0, dur: 0.42, fromScale });
        const proj = PLOT_PROJECTS.find((p) => p.id === built.projectId);
        spawnUpgradeBurst(st.fxGroup, st.bursts, pd.pos[0], CITY.CURB, pd.pos[1], proj?.color || '#facc15', 2.6);
      }
    });
    st.plotsReady = true;
  }, [cityPlots, lang]);

  // 玩家当前驾驶的 3D 座驾模型同步
  useEffect(() => {
    const st = S.current;
    if (!st) return;
    if (st.playerVehicle) {
      st.playerHolder.remove(st.playerVehicle);
      disposeObject(st.playerVehicle);
      st.playerVehicle = null;
    }
    if (drivingCarId) {
      const vm = createPlayerVehicleMesh(drivingCarId);
      if (vm) {
        st.playerHolder.add(vm);
        st.playerVehicle = vm;
      }
    }
  }, [drivingCarId]);

  // 六大核心建筑买断与升级：按单栋地标增量更新 + 升级弹性动画与黄金粒子光环
  useEffect(() => {
    const st = S.current;
    if (!st?.crownGroup) return;
    const g = st.crownGroup;
    const map = st.landmarkMap;
    const animate = st.landmarksReady;

    BUILDINGS_LIST.forEach((def) => {
      const upg = buildingUpgrades?.[def.id];
      const hasUpg = !!(upg && upg.level >= 1);
      const nextLv = hasUpg ? clamp(upg.level || 1, 1, 3) : 0;
      const sig = hasUpg ? `${nextLv}|${upg.ownerName || ''}|${lang}` : '';
      const prev = map.get(def.id);

      if ((prev?.sig || '') === sig) return;

      const prevLv = prev?.level || 0;
      if (prev?.group) {
        g.remove(prev.group);
        disposeObject(prev.group);
        st.popAnims = st.popAnims.filter((a) => a.obj !== prev.group);
      }
      if (!hasUpg) {
        map.delete(def.id);
        return;
      }
      const nextGroup = buildLandmarkCrown(def, upg, lang);
      g.add(nextGroup);
      map.set(def.id, { sig, level: nextLv, group: nextGroup });

      if (animate && nextLv > prevLv) {
        const fromScale = prevLv === 0 ? 0.65 : 0.85;
        nextGroup.scale.setScalar(fromScale);
        st.popAnims.push({ obj: nextGroup, t: 0, dur: 0.45, fromScale });
        spawnUpgradeBurst(st.fxGroup, st.bursts, def.door[0], CITY.CURB, def.door[1], '#facc15', 3.4);
      }
    });
    st.landmarksReady = true;
  }, [buildingUpgrades, lang]);

  // 玩家头顶 3D 聊天气泡
  useEffect(() => {
    const st = S.current;
    if (!st) return;
    if (st.selfBubble) {
      st.playerHolder.remove(st.selfBubble);
      st.selfBubble.material.map?.dispose();
      st.selfBubble.material.dispose();
      st.selfBubble = null;
    }
    if (selfChat) {
      const sp = makeLabelSprite(`💬 ${selfChat}`, { height: 0.38, bg: 'rgba(255,255,255,0.94)', color: '#0f172a' });
      sp.position.set(0, 2.75, 0);
      st.playerHolder.add(sp);
      st.selfBubble = sp;
    }
  }, [selfChat]);

  // 玩家挥手动画
  useEffect(() => {
    if (waveNonce > 0) S.current?.character?.triggerWave();
  }, [waveNonce]);

  return <div ref={mountRef} className="absolute inset-0" />;
};

// 试衣间 3D 展示台
const AvatarShowcase = ({ look, skinId, vfxId, halo, className = 'w-full h-72' }) => {
  const ref = useRef(null);
  const st = useRef(null);
  useEffect(() => {
    const el = ref.current;
    const w = el.clientWidth || 300, h = el.clientHeight || 300;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(w, h);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    if ('outputColorSpace' in renderer) renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    el.innerHTML = ''; el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const sky = createSkyMaterial();
    sky.uniforms.topColor.value.set('#c7d7ea'); sky.uniforms.horizonColor.value.set('#f4efe8'); sky.uniforms.sunStrength.value = 0;
    const envScene = new THREE.Scene(); envScene.add(new THREE.Mesh(new THREE.SphereGeometry(20, 16, 8), sky));
    const pmrem = new THREE.PMREMGenerator(renderer);
    const env = pmrem.fromScene(envScene, 0.04);
    scene.environment = env.texture;
    const camera = new THREE.PerspectiveCamera(30, w / h, 0.1, 50);
    camera.position.set(0, 1.35, 4.6); camera.lookAt(0, 1.0, 0);
    const key = new THREE.DirectionalLight('#ffffff', 2.2); key.position.set(2, 4, 3); key.castShadow = true; key.shadow.mapSize.set(1024, 1024);
    scene.add(key, new THREE.HemisphereLight('#ffffff', '#8a7a66', 0.6));
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.2, 0.12, 48), new THREE.MeshStandardMaterial({ color: '#e7e2da', roughness: 0.5 }));
    disc.position.y = -0.06; disc.receiveShadow = true; scene.add(disc);
    const holder = new THREE.Group(); scene.add(holder);
    const vfx = new FootVfx(scene);
    let raf; const clock = new THREE.Clock();
    let walkT = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const dt = Math.min(clock.getDelta(), 0.05);
      walkT += dt;
      holder.rotation.y += dt * 0.6;
      const walking = Math.sin(walkT * 0.5) > 0.2;
      st.current?.ch?.update(dt, walking ? 2.2 : 0);
      vfx.update(dt, 0, 0, 0, walking);
      renderer.render(scene, camera);
    };
    loop();
    st.current = { holder, vfx, ch: null };
    return () => { cancelAnimationFrame(raf); pmrem.dispose(); env.dispose(); renderer.dispose(); el.innerHTML = ''; };
  }, []);
  const lookKey = JSON.stringify(look);
  useEffect(() => {
    const s = st.current; if (!s) return;
    if (s.ch) { s.holder.remove(s.ch.root); s.ch.dispose(); }
    s.ch = createHuman({ look, skinId, halo });
    s.holder.add(s.ch.root);
  }, [skinId, halo, lookKey]);
  useEffect(() => { st.current?.vfx.setVfx(vfxId); }, [vfxId]);
  return <div ref={ref} className={className} />;
};


// ============================================================================
// 6. 联网同步适配器 (BroadcastChannel 本地多标签页联机，预留 WebSocket 接口)
// ============================================================================

/**
 * 联机适配器（三层无缝切换，后期扩容零改游戏代码）：
 *  1. 若配置了 VITE_WS_URL（独立 WebSocket / Cloudflare Workers），优先走原生 WebSocket
 *  2. 否则若配置了 VITE_SUPABASE_URL + VITE_SUPABASE_ANON_KEY，自动走 Supabase Free Realtime + Postgres
 *  3. 未配置时自动降级为 BroadcastChannel（同浏览器多标签页零配置联机）
 */
const DEFAULT_WS_BASE = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_WS_URL || '';

function createNetworkAdapter(roomName, selfId, onPeersChange, onEvent, wsBaseUrl = DEFAULT_WS_BASE) {
  if (!wsBaseUrl && isSupabaseConfigured()) {
    return createSupabaseRoomAdapter(roomName, selfId, onPeersChange, onEvent);
  }
  let channel = null;
  let ws = null;
  let reconnectTimer = null;
  let closed = false;
  const peers = {};
  let pruneTimer = null;

  const notify = () => onPeersChange({ ...peers });

  const handleIncoming = (msg) => {
    if (!msg || msg.id === selfId) return;
    if (msg.type === 'LEAVE') {
      delete peers[msg.id];
      notify();
    } else if (msg.type === 'STATE') {
      peers[msg.id] = { ...msg.payload, id: msg.id, lastSeen: Date.now() };
      notify();
    } else {
      onEvent?.(msg);
    }
  };

  const connectWs = () => {
    if (closed || !wsBaseUrl) return;
    try {
      const base = wsBaseUrl.replace(/\/+$/, '');
      ws = new WebSocket(`${base}/ws/${encodeURIComponent(roomName)}`);
      ws.onmessage = (e) => {
        try { handleIncoming(JSON.parse(e.data)); } catch (_) {}
      };
      ws.onclose = () => {
        if (!closed) reconnectTimer = setTimeout(connectWs, 2500);
      };
      ws.onerror = () => {
        try { ws?.close(); } catch (_) {}
      };
    } catch (_) {
      if (!closed) reconnectTimer = setTimeout(connectWs, 3000);
    }
  };

  if (wsBaseUrl) {
    connectWs();
  } else {
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        channel = new BroadcastChannel(`destiny_crossroad_${roomName}`);
        channel.onmessage = (e) => handleIncoming(e.data);
      }
    } catch (_) {
      // 沙箱或不支持 BroadcastChannel 时静默降级为单机
    }
  }

  pruneTimer = setInterval(() => {
    const now = Date.now();
    let changed = false;
    Object.keys(peers).forEach((id) => {
      if (now - peers[id].lastSeen > 5000) {
        delete peers[id];
        changed = true;
      }
    });
    if (changed) notify();
  }, 2000);

  const post = (obj) => {
    if (wsBaseUrl) {
      if (ws && ws.readyState === WebSocket.OPEN) {
        try { ws.send(JSON.stringify(obj)); } catch (_) {}
      }
    } else {
      try { channel?.postMessage(obj); } catch (_) {}
    }
  };

  return {
    mode: wsBaseUrl ? 'cloudflare-ws' : 'local-tab',
    sendState(payload) {
      post({ type: 'STATE', id: selfId, payload });
    },
    sendEvent(type, payload) {
      post({ type, id: selfId, payload });
    },
    disconnect() {
      closed = true;
      post({ type: 'LEAVE', id: selfId });
      clearInterval(pruneTimer);
      clearTimeout(reconnectTimer);
      try { ws?.close(); } catch (_) {}
      channel?.close();
    },
  };
}

// ============================================================================
// 7. 紧凑小地图组件 (2D Canvas，实时显示玩家、6大建筑、联机好友)
// ============================================================================

const MiniMap = ({
  playerPosRef,
  remotePlayersRef,
  cityPlots = {},
  buildingUpgrades = {},
  lang = 'zh',
  ui = {},
  onClickMap,
  onTeleport,
  mapLabel = '地图',
}) => {
  const canvasRef = useRef(null);
  const [hoverSpot, setHoverSpot] = useState(null);
  const cityPlotsRefLocal = useRef(cityPlots);
  cityPlotsRefLocal.current = cityPlots;
  const bldUpgRefLocal = useRef(buildingUpgrades);
  bldUpgRefLocal.current = buildingUpgrades;

  useEffect(() => {
    let raf;
    let lastDraw = 0;
    const draw = (now = 0) => {
      raf = requestAnimationFrame(draw);
      if (now - lastDraw < 95) return; // 约 10 FPS 刷新小地图，大幅节省 2D Canvas 开销
      lastDraw = now;
      const c = canvasRef.current;
      if (!c) return;
      const ctx = c.getContext('2d');
      const W = c.width, H = c.height;
      const scale = W / (CITY.EXTENT * 2 + 16);
      const toX = (x) => W / 2 + x * scale;
      const toY = (z) => H / 2 + z * scale;

      ctx.fillStyle = '#1e293b';
      ctx.fillRect(0, 0, W, H);

      // 街区底块
      for (let i = -CITY.N; i <= CITY.N; i++) {
        for (let j = -CITY.N; j <= CITY.N; j++) {
          const t = blockType(i, j);
          ctx.fillStyle =
            t === 'park' ? '#365314'
            : t === 'plaza' ? '#475569'
            : t === 'downtown' ? '#334155'
            : t === 'suburb' ? '#2d3f2e'
            : '#3b4a5e';
          const cx = toX(blockCenter(i)), cy = toY(blockCenter(j));
          const s = CITY.BLOCK_HALF * 2 * scale;
          ctx.fillRect(cx - s / 2, cy - s / 2, s, s);
        }
      }

      // 已建共创地块标记点
      const plotsMap = cityPlotsRefLocal.current || {};
      CITY_PLOTS.forEach((pl) => {
        if (!plotsMap[pl.id]) return;
        ctx.fillStyle = '#fbbf24';
        ctx.fillRect(toX(pl.pos[0]) - 2.5, toY(pl.pos[1]) - 2.5, 5, 5);
      });

      // 功能建筑标记点
      const upgs = bldUpgRefLocal.current || {};
      BUILDINGS_LIST.forEach((b) => {
        const bx = toX(b.center[0]), by = toY(b.center[1]);
        if (upgs[b.id]) {
          ctx.strokeStyle = '#fde047';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.arc(bx, by, 6.2, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.fillStyle = b.color;
        ctx.beginPath();
        ctx.arc(bx, by, 4.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.1;
        ctx.stroke();
      });

      // 联网玩家
      const remotes = remotePlayersRef.current || {};
      Object.values(remotes).forEach((rp) => {
        ctx.fillStyle = '#10b981';
        ctx.beginPath();
        ctx.arc(toX(rp.x), toY(rp.z), 3.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#052e16';
        ctx.lineWidth = 0.8;
        ctx.stroke();
      });

      // 玩家自身
      const p = playerPosRef.current;
      if (p) {
        const px = toX(p.x), py = toY(p.z);
        ctx.fillStyle = '#38bdf8';
        ctx.beginPath();
        ctx.arc(px, py, 4.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.8;
        ctx.stroke();
      }
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [playerPosRef, remotePlayersRef]);

  const screenToWorld = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = ((e.clientX - rect.left) / rect.width - 0.5) * (CITY.EXTENT * 2 + 16);
    const nz = ((e.clientY - rect.top) / rect.height - 0.5) * (CITY.EXTENT * 2 + 16);
    return { nx, nz };
  };

  const handleCanvasMove = (e) => {
    const { nx, nz } = screenToWorld(e);
    let best = null;
    let bestDist = 21;

    // 1. 六大核心功能建筑
    BUILDINGS_LIST.forEach((b) => {
      const d = Math.hypot(b.center[0] - nx, b.center[1] - nz);
      if (d < bestDist) {
        bestDist = d;
        const upg = buildingUpgrades?.[b.id];
        const ownerTxt = upg ? `👑 Lv.${upg.level || 1} (${upg.ownerName}) · ` : '';
        best = {
          color: b.color,
          title: `${b.icon} ${trEntity(b.id, lang, b.name)}`,
          sub: `${ownerTxt}${ui.minimapTeleport || 'Click to teleport'}`,
        };
      }
    });

    // 2. 在线联机玩家
    Object.values(remotePlayersRef.current || {}).forEach((rp) => {
      const d = Math.hypot((rp.x || 0) - nx, (rp.z || 0) - nz);
      if (d < Math.min(bestDist, 16)) {
        bestDist = d;
        best = {
          color: '#10b981',
          title: `${rp.flag || '🌐'} ${rp.name}${rp.generation > 1 ? ` (G${rp.generation})` : ''}`,
          sub: ui.minimapOnline || 'Online Citizen',
        };
      }
    });

    // 3. 共创地块
    CITY_PLOTS.forEach((pl) => {
      const built = cityPlots?.[pl.id];
      if (!built) return;
      const d = Math.hypot(pl.pos[0] - nx, pl.pos[1] - nz);
      if (d < Math.min(bestDist, 15)) {
        bestDist = d;
        const pj = PLOT_PROJECTS.find((x) => x.id === built.projectId);
        best = {
          color: '#fbbf24',
          title: `${pj?.icon || '🏗️'} ${pj ? trEntity(pj.id, lang, pj.name) : pl.name}`,
          sub: `${ui.minimapPlot || 'Co-op Plot'} · ${built.ownerName || ''}`,
        };
      }
    });

    // 4. 玩家自身位置
    const p = playerPosRef.current;
    if (p) {
      const d = Math.hypot(p.x - nx, p.z - nz);
      if (d < Math.min(bestDist, 15)) {
        bestDist = d;
        best = {
          color: '#38bdf8',
          title: `📍 ${ui.minimapYou || 'Your Location'}`,
          sub: `(${Math.round(p.x)}, ${Math.round(p.z)})`,
        };
      }
    }

    setHoverSpot(best);
  };

  const handleCanvasClick = (e) => {
    const { nx, nz } = screenToWorld(e);
    // 如果点在某个功能建筑附近，直接传送到门口
    const hitB = BUILDINGS_LIST.find((b) => Math.hypot(b.center[0] - nx, b.center[1] - nz) < 20);
    if (hitB) {
      onTeleport(hitB);
    } else {
      onClickMap();
    }
  };

  return (
    <div className="pointer-events-auto relative">
      {/* 悬停浮窗提示（锚定在小地图正上方，永不出界） */}
      {hoverSpot && (
        <div className="pointer-events-none absolute bottom-full right-0 mb-2 z-30 px-2.5 py-1.5 rounded-xl bg-slate-950/92 backdrop-blur-md border border-white/20 shadow-2xl text-right whitespace-nowrap">
          <div className="flex items-center justify-end gap-1.5 text-xs font-bold text-white">
            <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: hoverSpot.color }} />
            <span>{hoverSpot.title}</span>
          </div>
          {hoverSpot.sub && (
            <div className="text-[10px] text-sky-300/90 mt-0.5">{hoverSpot.sub}</div>
          )}
        </div>
      )}
      <div className="relative rounded-2xl overflow-hidden bg-slate-900/80 backdrop-blur-md border border-white/15 shadow-xl">
        <canvas
          ref={canvasRef}
          width={156}
          height={156}
          onMouseMove={handleCanvasMove}
          onMouseLeave={() => setHoverSpot(null)}
          onClick={handleCanvasClick}
          className="block w-[90px] h-[90px] sm:w-[144px] sm:h-[144px] cursor-pointer"
          title={ui.minimapHint || mapLabel}
        />
        <button
          onClick={onClickMap}
          className="absolute bottom-1 right-1 sm:bottom-1.5 sm:right-1.5 px-1.5 sm:px-2 py-0.5 rounded-md bg-slate-950/80 text-[9px] sm:text-[10px] text-slate-200 hover:bg-slate-800 border border-white/10 cursor-pointer"
        >
          {mapLabel}
        </button>
      </div>
    </div>
  );
};

// ============================================================================
// 8. 通用弹窗外壳（简洁玻璃风）
// ============================================================================

const ModalShell = ({ title, subtitle, onClose, maxWidth = 'max-w-lg', children }) => (
  <div
    className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/45 backdrop-blur-xs p-2.5 sm:p-4"
    onClick={onClose}
  >
    <div
      className={`w-full ${maxWidth} max-h-[84dvh] flex flex-col bg-slate-900/95 backdrop-blur-xl border border-white/15 rounded-2xl sm:rounded-3xl shadow-2xl overflow-hidden text-slate-100`}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex items-center justify-between gap-2 px-4 sm:px-6 py-3 sm:py-4 border-b border-white/10 shrink-0">
        <div className="min-w-0">
          <h3 className="text-base sm:text-lg font-bold tracking-tight text-white truncate">{title}</h3>
          {subtitle && <p className="text-[11px] sm:text-xs text-slate-400 mt-0.5 line-clamp-2">{subtitle}</p>}
        </div>
        <button
          onClick={onClose}
          className="p-1.5 rounded-full bg-white/5 hover:bg-white/15 text-slate-300 transition cursor-pointer shrink-0"
          aria-label="Close"
        >
          <IconX className="w-4 h-4" />
        </button>
      </div>
      <div className="p-4 sm:p-6 overflow-y-auto">{children}</div>
    </div>
  </div>
);

// ============================================================================
// 9. 主应用组件 (App)
// ============================================================================

export default function App() {
  const selfIdRef = useRef(storage.load('dc_v2_self_id', '') || (() => {
    const id = uid();
    storage.save('dc_v2_self_id', id);
    return id;
  })());

  // ---------------- 全服同步 90 秒世界时钟 ----------------
  const clockOffsetRef = useRef(0);
  const initClock = useMemo(() => getWorldClockState(Date.now(), 0), []);
  const lastSyncedCycleRef = useRef(initClock.cycleIdx);
  const lastPhaseRef = useRef(initClock.phase);
  const [worldYear, setWorldYear] = useState(initClock.worldYear);
  const [turnSeconds, setTurnSeconds] = useState(Math.ceil(initClock.remaining));
  const [isPaused, setIsPaused] = useState(false);
  const [speed, setSpeed] = useState(1); // 离线单机可用 1 | 2；联机强制 1× 同步
  const [eventIdx, setEventIdx] = useState(initClock.worldYear % WORLD_EVENTS_POOL.length);
  const activeEvent = WORLD_EVENTS_POOL[eventIdx];

  const [stocks, setStocks] = useState(() => computeSyncedStocks(initClock.cycleIdx));

  // ---------------- 玩家跨世档案（首次入城自动弹出角色创建，避免千人一面） ----------------
  const [needsOnboarding, setNeedsOnboarding] = useState(() => !storage.load('dc_v2_onboarded', false));
  const [profile, setProfile] = useState(() => {
    const saved = storage.load('dc_v2_profile', null);
    if (saved) return saved;
    const initLang = storage.load('dc_v2_lang', detectLang());
    const names = RANDOM_NAMES[initLang] || RANDOM_NAMES.en;
    const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
    return {
      name: pick(names),
      look: {
        skinTone: pick(SKIN_TONES),
        hairColor: pick(HAIR_COLORS),
        hairStyle: pick(HAIR_STYLES).id,
        topColor: pick(TOP_COLORS),
        accessory: pick(ACCESSORIES).id,
      },
      personalities: ['P_AMBITIOUS', 'P_CHEERFUL'],
      aspirationId: 'A_WEALTH',
      bio: '',
    };
  });

  const [soulAccount, setSoulAccount] = useState(() =>
    storage.load('dc_v2_soul', {
      totalKarma: 380,
      generation: 1,
      unlockedHeirlooms: ['H01', 'H02', 'H05', 'H07', 'H08'],
      heirloomGenerations: { H01: 1, H02: 1, H05: 1, H07: 1, H08: 1 },
      unlockedSkins: ['skin_default'],
      equippedSkin: 'skin_default',
      unlockedVfx: ['vfx_none'],
      equippedVfx: 'vfx_none',
      bondedPeers: {}, // 跨世羁绊记录：{ [peerId]: { name, myGen, theirGen, reunitedGen } }
    })
  );

  useEffect(() => { storage.save('dc_v2_profile', profile); }, [profile]);
  useEffect(() => { storage.save('dc_v2_soul', soulAccount); }, [soulAccount]);

  // ---------------- 本世肉身状态（自动存档：离线期间个人年龄冻结不老死，重新上线无缝续玩） ----------------
  const [player, setPlayer] = useState(() =>
    storage.load('dc_v2_player', {
      status: 'ALIVE',
      age: 18,
      hp: 92,
      san: 88,
      maxSan: 100,
      ap: 12,
      maxAp: 12,
      cash: 15000,
      peakNetWorth: 15000,
      stats: { PHY: 35, INT: 40, CHA: 30, FIN: 30, LUK: 30 },
      traits: ['T04', 'T20'],
      equippedHeirloom: null,
      housing: 'basement',
      housingLevel: 1,
      ownsHousing: false,
      ownsNightStall: false,
      ownedCars: [],
      drivingCarId: null,
      deathImmuneUsed: false,
      portfolio: { TECH_AI: 0, REAL_ESTATE: 0, CONSUMER: 0, BIOMED: 0 },
      partnerId: null,
      completedGoals: [],
      counters: { startupWins: 0, contracts: 0, flowers: 0 },
      achievements: ['gen_1'],
      causeOfDeath: '',
    })
  );
  useEffect(() => { storage.save('dc_v2_player', player); }, [player]);

  // ---------------- 市民与墓碑 ----------------
  const [npcs, setNpcs] = useState([
    { id: 'npc_1', name: '暴富哥', age: 29, roleTag: '创业导师', color: '#f59e0b', contractOffer: '合伙研发 AI，当场分红', isWanted: false },
    { id: 'npc_2', name: '财务老王', age: 42, roleTag: '风投大鳄', color: '#8b5cf6', contractOffer: '招夜市合伙人，现金结算', isWanted: true },
    { id: 'npc_3', name: '脆皮萌新', age: 19, roleTag: '初入凡尘', color: '#10b981', contractOffer: '互相帮忙，共享收益', isWanted: false },
    { id: 'npc_4', name: '冥灯散户', age: 34, roleTag: '股海常客', color: '#ec4899', contractOffer: null, isWanted: false },
  ]);

  const [tombstones, setTombstones] = useState(() =>
    storage.load('dc_v2_tombs', [
      { id: 'tomb_1', name: '杠杆战神阿强', age: 27, cause: '三倍杠杆做多地产爆仓', epitaph: '天台风很大，下辈子只存定期！', flowers: 14, spits: 5 },
      { id: 'tomb_2', name: '996卷王李姐', age: 38, cause: '连续透支加班猝死', epitaph: '老板画的饼，终究没能咽下去……', flowers: 32, spits: 1 },
      { id: 'tomb_3', name: '前世老赖赵总', age: 51, cause: '极寒暴雪中未及时就医', epitaph: '我有钱没花完啊！！！', flowers: 2, spits: 29 },
    ])
  );
  useEffect(() => { storage.save('dc_v2_tombs', tombstones); }, [tombstones]);

  // ---------------- 界面与共创城市状态（含街区站位自动记忆） ----------------
  const playerPosRef = useRef(storage.load('dc_v2_pos', { ...PLAYER_START, ry: 0 }));
  useEffect(() => {
    const savePos = () => storage.save('dc_v2_pos', playerPosRef.current);
    const posTimer = setInterval(savePos, 3000);
    window.addEventListener('beforeunload', savePos);
    return () => {
      clearInterval(posTimer);
      window.removeEventListener('beforeunload', savePos);
    };
  }, []);
  const teleportRef = useRef(null);
  const remotePlayersRef = useRef({});
  const netAdapterRef = useRef(null);
  const [remotePeers, setRemotePeers] = useState({});
  const [lang, setLang] = useState(() => storage.load('dc_v2_lang', detectLang()));
  const [region, setRegion] = useState(() => storage.load('dc_v2_region', 'global'));
  const [roomName, setRoomName] = useState(() => storage.load('dc_v2_room', 'global-01'));
  useEffect(() => { storage.save('dc_v2_room', roomName); }, [roomName]);
  const [onlineEnabled, setOnlineEnabled] = useState(true);
  useEffect(() => { storage.save('dc_v2_lang', lang); }, [lang]);
  useEffect(() => { storage.save('dc_v2_region', region); }, [region]);
  const t = I18N[lang] || I18N.zh;
  const myFlag = LANGUAGES.find((l) => l.code === lang)?.flag || '🌐';

  const [cityPlots, setCityPlots] = useState(() => storage.load('dc_v2_plots', {}));
  const cityPlotsRef = useRef(cityPlots);
  cityPlotsRef.current = cityPlots;
  useEffect(() => { storage.save('dc_v2_plots', cityPlots); }, [cityPlots]);

  // 六大核心地标产权买断与升级（同步存储在 city_plots 的 bld_<id> 键下，无需额外建表）
  const [buildingUpgrades, setBuildingUpgrades] = useState(() => storage.load('dc_v2_bld_upg', {}));
  const buildingUpgradesRef = useRef(buildingUpgrades);
  buildingUpgradesRef.current = buildingUpgrades;
  useEffect(() => { storage.save('dc_v2_bld_upg', buildingUpgrades); }, [buildingUpgrades]);

  // 左侧常驻滚动动态（世界时事 + 房间公屏聊天 + 私聊互动；手机端默认收起防遮挡，本地+云端持久化历史记录）
  const [feedOpen, setFeedOpen] = useState(() => (typeof window !== 'undefined' ? window.innerWidth >= 1024 : true));
  const [feedUnread, setFeedUnread] = useState(0);
  const [newsUnread, setNewsUnread] = useState(0);
  const [feedTab, setFeedTab] = useState('chat'); // 'chat' 房间聊天+私信 | 'news' 世界时事+系统动态
  const feedTabRef = useRef(feedTab);
  feedTabRef.current = feedTab;
  const feedOpenRef = useRef(feedOpen);
  feedOpenRef.current = feedOpen;
  useEffect(() => {
    if (feedOpen && feedTab === 'chat') setFeedUnread(0);
    if (feedOpen && feedTab === 'news') setNewsUnread(0);
  }, [feedOpen, feedTab]);

  const [feedInput, setFeedInput] = useState('');
  const [dmInput, setDmInput] = useState('');
  const [feedMessages, setFeedMessages] = useState(() => {
    const saved = storage.load('dc_v2_feed_v1', null);
    const curEv = WORLD_EVENTS_POOL[initClock.worldYear % WORLD_EVENTS_POOL.length];
    const bootLine = {
      id: `boot_${initClock.worldYear}`,
      kind: 'event',
      time: 'LIVE',
      text: `${curEv.icon} ${trEntity(curEv.eventId, storage.load('dc_v2_lang', detectLang()))}`,
    };
    if (Array.isArray(saved) && saved.length > 0) {
      return saved.some((x) => x && x.id === bootLine.id) ? saved.slice(-40) : [...saved.slice(-39), bootLine];
    }
    return [bootLine];
  });
  const feedMessagesRef = useRef(feedMessages);
  feedMessagesRef.current = feedMessages;
  useEffect(() => {
    storage.save('dc_v2_feed_v1', feedMessages.slice(-40));
  }, [feedMessages]);

  const packRecentPublicChats = useCallback((msgs) => {
    const pub = (msgs || [])
      .filter((m) => m && m.kind === 'chat' && m.sender && (m.rawText || m.text))
      .slice(-10)
      .map((m) => ({
        i: String(m.id || '').slice(0, 16),
        t: String(m.time || '').slice(0, 5),
        s: String(m.sender || '').slice(0, 12),
        f: String(m.flag || '🌐').slice(0, 4),
        g: Number(m.gen || 1),
        m: String(m.rawText || m.text || '').slice(0, 36),
        p: String(m.phraseId || '').slice(0, 12),
      }));
    while (pub.length > 1 && new TextEncoder().encode(JSON.stringify({ list: pub })).length > 1650) {
      pub.shift();
    }
    return { list: pub };
  }, []);

  const mergeCloudRecentChats = useCallback((cloudObj) => {
    if (!Array.isArray(cloudObj?.list) || cloudObj.list.length === 0) return;
    setFeedMessages((prev) => {
      const seen = new Set(prev.map((x) => x.id));
      const added = [];
      cloudObj.list.forEach((c) => {
        if (!c || !c.i || seen.has(c.i)) return;
        seen.add(c.i);
        added.push({
          id: c.i,
          time: c.t || '',
          kind: 'chat',
          sender: c.s || 'Citizen',
          flag: c.f || '🌐',
          gen: c.g || 1,
          text: c.m || '',
          rawText: c.m || '',
          phraseId: c.p || '',
        });
      });
      if (added.length === 0) return prev;
      return [...prev, ...added].slice(-40);
    });
  }, []);

  const appendFeed = useCallback((item) => {
    const now = new Date();
    const hm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const entry = { id: item.id || uid(), time: hm, ...item };
    setFeedMessages((prev) => {
      if (prev.some((x) => x.id === entry.id)) return prev;
      return [...prev.slice(-39), entry];
    });
    const isChat = entry.kind === 'chat' || entry.kind === 'dm';
    const viewing = feedOpenRef.current && feedTabRef.current === (isChat ? 'chat' : 'news');
    if (!viewing && !entry.self) {
      if (isChat) setFeedUnread((u) => Math.min(99, u + 1));
      else setNewsUnread((u) => Math.min(99, u + 1));
    }
    return entry;
  }, []);

  const [selfChat, setSelfChat] = useState('');
  const [selfPhraseId, setSelfPhraseId] = useState('');
  const [chatInput, setChatInput] = useState('');
  const [waveNonce, setWaveNonce] = useState(0);
  const selfChatTimerRef = useRef(null);

  const [nearbyBuilding, setNearbyBuilding] = useState(null);
  const [activeBuilding, setActiveBuilding] = useState(null);
  const [selectedNpc, setSelectedNpc] = useState(null);
  const [selectedTomb, setSelectedTomb] = useState(null);
  const [selectedPlotId, setSelectedPlotId] = useState(null);
  const [selectedRemote, setSelectedRemote] = useState(null);
  const [drawer, setDrawer] = useState(null); // 'life' | 'map' | 'wardrobe' | 'garage' | 'online' | 'event' | null
  // 悬停提示：文字变化才触发渲染，位置直接写 DOM（避免鼠标移动时整页高频重渲染）
  const [hoverLabel, setHoverLabel] = useState(null);
  const hoverElRef = useRef(null);
  const handleHoverPos = useCallback((x, y) => {
    const el = hoverElRef.current;
    if (el) el.style.transform = `translate(${x + 14}px, ${y + 14}px)`;
  }, []);
  const handleHover = useCallback((info) => {
    if (info) handleHoverPos(info.x, info.y);
    setHoverLabel(info ? info.label : null);
  }, [handleHoverPos]);
  // 聊天列表：停在底部时自动跟随新消息，向上翻看历史时不打断
  const feedListRef = useRef(null);
  const feedAtBottomRef = useRef(true);
  useEffect(() => {
    const el = feedListRef.current;
    if (el && feedAtBottomRef.current) el.scrollTop = el.scrollHeight;
  }, [feedMessages]);
  useEffect(() => {
    feedAtBottomRef.current = true;
    const el = feedListRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [feedTab, feedOpen]);
  const [toasts, setToasts] = useState([]);

  const pushToast = useCallback((text, tone = 'info') => {
    // 同文本合并计数、最多 3 条，由统一定时器回收，避免刷屏
    const life = tone === 'warn' || tone === 'bad' ? 4000 : 2600;
    setToasts((prev) => {
      const until = Date.now() + life;
      const same = prev.find((x) => x.text === text);
      if (same) return prev.map((x) => (x.id === same.id ? { ...x, count: (x.count || 1) + 1, until } : x));
      return [{ id: uid(), text, tone, count: 1, until }, ...prev].slice(0, 3);
    });
  }, []);
  useEffect(() => {
    const iv = setInterval(() => {
      setToasts((prev) => {
        if (prev.length === 0) return prev;
        const now = Date.now();
        const next = prev.filter((x) => x.until > now);
        return next.length === prev.length ? prev : next;
      });
    }, 300);
    return () => clearInterval(iv);
  }, []);

  const sayBubble = useCallback((text, phraseId = '', toId = '', toName = '') => {
    const clean = text.trim().slice(0, 36);
    if (!clean && !phraseId) return;
    setSelfChat(clean.slice(0, 24));
    setSelfPhraseId(phraseId);
    clearTimeout(selfChatTimerRef.current);
    selfChatTimerRef.current = setTimeout(() => { setSelfChat(''); setSelfPhraseId(''); }, 4500);
    // 同步写入侧栏滚动聊天框并广播给房间
    const shown = phraseId && QUICK_PHRASES[phraseId] ? (QUICK_PHRASES[phraseId][lang] || clean) : clean;
    const msgId = uid();
    const entry = appendFeed({
      id: msgId,
      self: true,
      kind: toId ? 'dm' : 'chat',
      sender: profile.name,
      flag: myFlag,
      gen: soulAccount.generation,
      toName,
      text: shown,
      rawText: clean,
      phraseId,
    });
    netAdapterRef.current?.sendEvent('CHAT_MSG', {
      msgId,
      fromId: selfIdRef.current,
      fromName: profile.name,
      flag: myFlag,
      gen: soulAccount.generation,
      toId,
      toName,
      text: clean,
      phraseId,
    });
    // 公屏发言同步将最近 10 条房间聊天持久化至 city_plots.__chat_recent__（私聊绝不写入公屏表）
    if (!toId) {
      const packed = packRecentPublicChats([...(feedMessagesRef.current || []), entry]);
      netAdapterRef.current?.sendEvent('PLOT_UPDATE', { plotId: '__chat_recent__', data: packed });
    }
  }, [appendFeed, lang, myFlag, packRecentPublicChats, profile.name, soulAccount.generation]);

  const triggerWave = useCallback(() => {
    setWaveNonce((n) => n + 1);
  }, []);

  const hasPersonality = useCallback((pid) => profile.personalities.includes(pid), [profile.personalities]);

  // 实时净资产（含股票 + 房产精装 + 夜市摊位 + 座驾 + 共创地块 + 买断地标）
  const netWorth = useMemo(() => {
    const stockVal = Object.entries(player.portfolio).reduce((acc, [k, n]) => acc + n * (stocks[k]?.price || 0), 0);
    const tierObj = HOUSING_TIERS.find((h) => h.id === player.housing);
    const houseVal = player.ownsHousing ? ((tierObj?.buyPrice || 0) + ((player.housingLevel || 1) - 1) * (tierObj?.upgradeBase || 0)) : 0;
    const stallVal = player.ownsNightStall ? 60000 : 0;
    const carsVal = (player.ownedCars || []).reduce((acc, cid) => acc + (VEHICLES_CONFIG.find((c) => c.id === cid)?.price || 0), 0);
    const plotsVal = Object.values(cityPlots).reduce((acc, pl) => {
      if (pl?.ownerId !== selfIdRef.current) return acc;
      const pj = PLOT_PROJECTS.find((x) => x.id === pl.projectId);
      return acc + (pj ? pj.cost * (pl.level || 1) : 0);
    }, 0);
    const landmarksVal = Object.entries(buildingUpgrades).reduce((acc, [bid, upg]) => {
      if (upg?.ownerId !== selfIdRef.current) return acc;
      const bDef = BUILDINGS_LIST.find((b) => b.id === bid);
      return acc + (bDef ? bDef.buyoutPrice * (upg.level || 1) : 0);
    }, 0);
    return Math.floor(player.cash + stockVal + houseVal + stallVal + carsVal + plotsVal + landmarksVal);
  }, [player.cash, player.portfolio, player.ownsHousing, player.housing, player.housingLevel, player.ownsNightStall, player.ownedCars, stocks, cityPlots, buildingUpgrades]);

  useEffect(() => {
    if (netWorth > player.peakNetWorth) {
      setPlayer((p) => ({ ...p, peakNetWorth: netWorth }));
    }
  }, [netWorth, player.peakNetWorth]);

  // 检查人生规划目标达成
  const currentAspiration = useMemo(
    () => ASPIRATIONS_CONFIG.find((a) => a.id === profile.aspirationId) || ASPIRATIONS_CONFIG[0],
    [profile.aspirationId]
  );

  useEffect(() => {
    if (player.status !== 'ALIVE') return;
    const newlyDone = currentAspiration.goals.filter(
      (g) => !player.completedGoals.includes(g.id) && g.check(player, netWorth)
    );
    if (newlyDone.length > 0) {
      setPlayer((p) => ({
        ...p,
        completedGoals: [...p.completedGoals, ...newlyDone.map((g) => g.id)],
        achievements: [...p.achievements, ...newlyDone.map((g) => g.label)],
      }));
      setSoulAccount((s) => ({ ...s, totalKarma: s.totalKarma + newlyDone.length * GOAL_KARMA }));
      newlyDone.forEach((g) => pushToast(`🎯 ${t.toastGoalDone}: ${trEntity(g.id, lang, g.label)} +${GOAL_KARMA} ${t.karma}`, 'good'));
    }
  }, [player, netWorth, currentAspiration, pushToast, lang, t.toastGoalDone, t.karma]);

  // 世界事件切换时自动推送到左侧实况滚动栏
  const prevFeedEventRef = useRef(activeEvent.eventId);
  useEffect(() => {
    if (prevFeedEventRef.current !== activeEvent.eventId) {
      prevFeedEventRef.current = activeEvent.eventId;
      appendFeed({
        id: `ev_${worldYear}_${activeEvent.eventId}`,
        kind: 'event',
        text: `${activeEvent.icon} [${worldYear}${t.yearUnit}] ${trEntity(activeEvent.eventId, lang, activeEvent.headline)}`,
      });
    }
  }, [activeEvent, worldYear, lang, t.yearUnit, appendFeed]);

  // 联网广播（多开浏览器标签页或公网同房间可实时同屏互动、私聊、前世重逢、飙车、买断地标）
  // 性能关键：所有频繁变化的值（聊天、挥手、外观、语言…）通过 liveRef 实时读取，
  // 连接只在「开关联网 / 切换房间」时重建，避免每发一句话就断线重连造成卡顿。
  const liveRef = useRef(null);
  liveRef.current = { profile, myFlag, soulAccount, player, currentAspiration, selfChat, selfPhraseId, waveNonce, lang, t, pushToast, appendFeed };
  const peerSigRef = useRef('');
  useEffect(() => {
    if (!onlineEnabled) {
      netAdapterRef.current = null;
      remotePlayersRef.current = {};
      peerSigRef.current = '';
      setRemotePeers({});
      return;
    }
    const adapter = createNetworkAdapter(
      roomName,
      selfIdRef.current,
      (peers) => {
        // 位置数据只写入 ref（3D 场景每帧读取），仅当在线名单 / 公开资料变化时才触发界面重渲染
        remotePlayersRef.current = peers;
        const sig = Object.values(peers)
          .map((p) => `${p.id}|${p.name}|${p.age}|${p.generation}|${p.flag}|${p.aspiration}|${p.bio}|${p.drivingCarId || ''}`)
          .sort()
          .join(';');
        if (sig !== peerSigRef.current) {
          peerSigRef.current = sig;
          setRemotePeers(peers);
        }
      },
      (msg) => {
        const L = liveRef.current;
        const tt = L.t;
        if (msg.type === 'CLOCK_SYNC' && typeof msg.payload?.serverNow === 'number') {
          clockOffsetRef.current = msg.payload.serverNow - Date.now();
          const ck = getWorldClockState(Date.now(), clockOffsetRef.current);
          lastSyncedCycleRef.current = ck.cycleIdx;
          lastPhaseRef.current = ck.phase;
          setWorldYear(ck.worldYear);
          setTurnSeconds(Math.max(1, Math.ceil(ck.remaining)));
          setEventIdx(ck.worldYear % WORLD_EVENTS_POOL.length);
          setStocks(computeSyncedStocks(ck.cycleIdx));
        } else if (msg.type === 'PLOT_UPDATE' && msg.payload?.plotId) {
          const pid = String(msg.payload.plotId);
          if (pid === '__chat_recent__') {
            mergeCloudRecentChats(msg.payload.data);
          } else if (pid.startsWith('bld_')) {
            const bid = pid.slice(4);
            setBuildingUpgrades((prev) => ({ ...prev, [bid]: msg.payload.data }));
          } else {
            setCityPlots((prev) => ({ ...prev, [pid]: msg.payload.data }));
          }
          // 他人的建造 / 买断通知只进入「动态」栏，不再弹 Toast 刷屏
          if (msg.payload.notice) {
            L.appendFeed({ kind: 'system', text: msg.payload.notice });
          }
        } else if (msg.type === 'SYNC_REQ') {
          const combined = { ...cityPlotsRef.current };
          Object.entries(buildingUpgradesRef.current || {}).forEach(([bid, data]) => {
            combined[`bld_${bid}`] = data;
          });
          combined.__chat_recent__ = packRecentPublicChats(feedMessagesRef.current);
          if (Object.keys(combined).length > 0) {
            adapter.sendEvent('PLOTS_SNAPSHOT', { plots: combined });
          }
        } else if (msg.type === 'PLOTS_SNAPSHOT' && msg.payload?.plots) {
          const nextPlots = {};
          const nextBlds = {};
          Object.entries(msg.payload.plots).forEach(([k, v]) => {
            if (k === '__chat_recent__') mergeCloudRecentChats(v);
            else if (k.startsWith('bld_')) nextBlds[k.slice(4)] = v;
            else nextPlots[k] = v;
          });
          if (Object.keys(nextPlots).length) setCityPlots((prev) => ({ ...nextPlots, ...prev }));
          if (Object.keys(nextBlds).length) setBuildingUpgrades((prev) => ({ ...nextBlds, ...prev }));
        } else if (msg.type === 'CHAT_MSG' && msg.payload) {
          const pl = msg.payload;
          if (pl.toId && pl.toId !== selfIdRef.current) return;
          const txt = resolveChatDisplay(pl.text, pl.phraseId, L.lang);
          L.appendFeed({
            id: pl.msgId || uid(),
            kind: pl.toId ? 'dm' : 'chat',
            sender: pl.fromName,
            flag: pl.flag || '🌐',
            gen: pl.gen || 1,
            toName: pl.toName,
            text: txt,
            rawText: pl.text,
            phraseId: pl.phraseId || '',
          });
          if (pl.toId === selfIdRef.current) {
            L.pushToast(`💌 ${pl.fromName} ${tt.dmReceived}: “${txt}”`, 'good');
          }
        } else if (msg.type === 'BOND' && msg.payload?.targetId === selfIdRef.current) {
          const fromId = msg.id;
          setSoulAccount((s) => ({
            ...s,
            bondedPeers: {
              ...(s.bondedPeers || {}),
              [fromId]: { name: msg.payload.fromName, myGen: s.generation, theirGen: msg.payload.fromGen || 1, reunitedGen: 0 },
            },
          }));
          setPlayer((p) => ({ ...p, san: Math.min(p.maxSan, p.san + 10) }));
          L.pushToast(`🤝 ${msg.payload.fromName} · ${tt.partnerToast}`, 'good');
        } else if (msg.type === 'REUNION' && msg.payload?.targetId === selfIdRef.current) {
          setPlayer((p) => ({ ...p, cash: p.cash + 3800, san: Math.min(p.maxSan, p.san + 15) }));
          setSoulAccount((s) => ({ ...s, totalKarma: s.totalKarma + 15 }));
          L.pushToast(`${msg.payload.fromName}: ${tt.reunionToast}`, 'good');
        } else if (msg.type === 'GIFT' && msg.payload?.targetId === selfIdRef.current) {
          const amt = msg.payload.amount || 1000;
          setPlayer((p) => ({ ...p, cash: p.cash + amt, san: Math.min(p.maxSan, p.san + 6) }));
          L.pushToast(`🎁 ${tt.toastGotGift}: ${msg.payload.fromName} (+¥${fmt(amt)})`, 'good');
        } else if (msg.type === 'GREET' && msg.payload?.targetId === selfIdRef.current) {
          setPlayer((p) => ({ ...p, san: Math.min(p.maxSan, p.san + 4) }));
          L.pushToast(`👋 ${msg.payload.fromName} ${tt.toastGotGreet}`, 'good');
        }
      }
    );
    netAdapterRef.current = adapter;
    adapter.sendEvent('SYNC_REQ', {});

    // 智能节流：移动/说话/挥手/开车时 220ms 同步，静止时 0 发包（仅每 4 秒轻量心跳保活）
    let lastSent = { x: NaN, z: NaN, ry: NaN, meta: '', at: 0 };
    const timer = setInterval(() => {
      const now = Date.now();
      const pos = playerPosRef.current;
      const { profile, myFlag, soulAccount, player, currentAspiration, selfChat, selfPhraseId, waveNonce } = liveRef.current;
      const rx = Number(pos.x.toFixed(2));
      const rz = Number(pos.z.toFixed(2));
      const rry = Number((pos.ry || 0).toFixed(2));
      const sig = `${soulAccount.equippedSkin}_${JSON.stringify(profile.look)}_${player.traits.includes('T20')}`;
      const meta = `${profile.name}|${myFlag}|${player.age}|${soulAccount.generation}|${player.drivingCarId || ''}|${selfChat}|${selfPhraseId}|${waveNonce}|${sig}`;
      const moved = Math.abs(rx - lastSent.x) > 0.08 || Math.abs(rz - lastSent.z) > 0.08 || Math.abs(rry - lastSent.ry) > 0.08;
      const changed = meta !== lastSent.meta;
      const heartbeat = now - lastSent.at >= 4000;
      if (!moved && !changed && !heartbeat) return;
      lastSent = { x: rx, z: rz, ry: rry, meta, at: now };
      adapter.sendState({
        name: profile.name,
        flag: myFlag,
        age: player.age,
        generation: soulAccount.generation,
        drivingCarId: player.drivingCarId || null,
        aspiration: currentAspiration.name,
        personalities: profile.personalities,
        bio: profile.bio,
        look: profile.look,
        skinId: soulAccount.equippedSkin,
        halo: player.traits.includes('T20'),
        chat: selfChat,
        phraseId: selfPhraseId,
        waveNonce,
        sig,
        x: rx,
        z: rz,
        ry: rry,
      });
    }, 220);
    return () => {
      clearInterval(timer);
      netAdapterRef.current = null;
      adapter.disconnect();
    };
  }, [onlineEnabled, roomName, mergeCloudRecentChats, packRecentPublicChats]);

  // 快捷键：E 进建筑，ESC 关闭弹窗，M 开地图
  useEffect(() => {
    const onKey = (e) => {
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.key === 'Escape') {
        setActiveBuilding(null); setSelectedNpc(null); setSelectedTomb(null); setSelectedPlotId(null); setSelectedRemote(null); setDrawer(null);
      } else if (e.key.toLowerCase() === 'e' && nearbyBuilding && player.status === 'ALIVE') {
        setDrawer(null); setSelectedNpc(null); setSelectedTomb(null); setSelectedPlotId(null); setSelectedRemote(null);
        setActiveBuilding((prev) => (prev ? null : nearbyBuilding));
      } else if (e.key.toLowerCase() === 'm' && player.status === 'ALIVE') {
        setDrawer((prev) => (prev === 'map' ? null : 'map'));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [nearbyBuilding, player.status]);

  // ---------------- 年度结算 ----------------
  const executeYearSettlement = useCallback((syncedCycleIdx = null) => {
    if (player.status !== 'ALIVE') return;
    if (syncedCycleIdx !== null) {
      setStocks(computeSyncedStocks(syncedCycleIdx));
    } else {
      setWorldYear((y) => y + 1);
      setStocks((prev) => {
        const next = { ...prev };
        Object.keys(next).forEach((k) => {
          const shock = activeEvent.stockShock[k] || 0;
          const noise = (Math.random() - 0.48) * 0.16;
          const curse = player.traits.includes('T16') && player.portfolio[k] >= 50 ? 0.18 : 0;
          const rate = clamp(shock * 0.55 + noise - curse, -0.45, 0.65);
          next[k] = { ...next[k], price: Math.max(5, Number((next[k].price * (1 + rate)).toFixed(1))), lastChange: rate };
        });
        return next;
      });
    }

    // 首次建角界面停留期间不扣房租不涨岁数，建完角色再正式开始人生结算
    if (needsOnboarding) return;

    setPlayer((prev) => {
      if (prev.status !== 'ALIVE') return prev;
      const nextAge = prev.age + 1;
      const house = HOUSING_TIERS.find((h) => h.id === prev.housing) || HOUSING_TIERS[0];
      const frugalMult = hasPersonality('P_FRUGAL') ? 0.8 : 1;
      const rentCost = prev.ownsHousing ? 0 : Math.floor(house.rent * activeEvent.buildingMod.rentMult * frugalMult);

      let passive = 0;
      if (prev.ownsNightStall || prev.equippedHeirloom === 'H01') passive += Math.floor(4500 * activeEvent.buildingMod.foodMult);
      if (prev.traits.includes('T11')) passive += 1500;
      if (prev.partnerId) passive += 3200;
      // 跨世挚友 / 在线合伙人羁绊分红
      const bondCount = Object.keys(soulAccount.bondedPeers || {}).length;
      if (bondCount > 0) passive += Math.min(bondCount, 4) * 2500;
      // 共创地块年分红
      Object.values(cityPlotsRef.current || {}).forEach((pl) => {
        if (pl?.ownerId === selfIdRef.current) {
          const pj = PLOT_PROJECTS.find((x) => x.id === pl.projectId);
          if (pj) passive += pj.income * (pl.level || 1);
        }
      });
      // 六大核心地标买断董事长年分红
      Object.entries(buildingUpgradesRef.current || {}).forEach(([bid, upg]) => {
        if (upg?.ownerId === selfIdRef.current) {
          const bDef = BUILDINGS_LIST.find((b) => b.id === bid);
          if (bDef) passive += bDef.baseDividend * (upg.level || 1);
        }
      });

      let nextCash = prev.cash + passive - rentCost;
      if (prev.traits.includes('T14') && nextCash > 0) nextCash = Math.floor(nextCash * 0.85);

      const hLvBonus = prev.ownsHousing ? ((prev.housingLevel || 1) - 1) * 4 : 0;
      const carSanBonus = prev.drivingCarId ? (VEHICLES_CONFIG.find((c) => c.id === prev.drivingCarId)?.sanYearly || 0) : 0;
      let hpDelta = house.hpRegen + hLvBonus + activeEvent.turnDelta.hp;
      let sanDelta = house.sanRegen + hLvBonus + carSanBonus + activeEvent.turnDelta.san + (hasPersonality('P_CHEERFUL') ? 3 : 0);
      if (prev.traits.includes('T13') && activeEvent.turnDelta.hp < 0) hpDelta += activeEvent.turnDelta.hp;
      if (prev.traits.includes('T14')) sanDelta += 6;
      if (nextAge > 50) {
        const decay = Math.floor((nextAge - 48) * 0.9);
        hpDelta -= prev.traits.includes('T08') ? Math.ceil(decay * 0.5) : decay;
      }
      if (nextCash < 0) sanDelta -= 18;

      const nextHp = clamp(prev.hp + hpDelta, 0, 100);
      const nextSan = clamp(prev.san + sanDelta, 0, prev.maxSan);

      if (nextHp <= 0 || nextSan <= 0 || nextAge >= 85) {
        if (prev.traits.includes('T05') && !prev.deathImmuneUsed && nextAge < 85) {
          pushToast(`🐟 ${t.toastKoi}`, 'good');
          return { ...prev, age: nextAge, hp: Math.max(25, nextHp), san: Math.max(25, nextSan), cash: nextCash + 15000, deathImmuneUsed: true, ap: prev.maxAp };
        }
        const reason = `${nextAge}${t.ageUnit}`;
        setActiveBuilding(null); setDrawer(null);
        return { ...prev, age: nextAge, hp: 0, san: 0, cash: nextCash, status: 'DEAD', causeOfDeath: reason };
      }

      const ageApMod = nextAge < 35 ? 0 : nextAge < 55 ? -1 : -3;
      const nextMaxAp = Math.max(5, 10 + Math.floor(prev.stats.PHY / 25) + (prev.traits.includes('T04') ? 2 : 0) + ageApMod + activeEvent.turnDelta.ap);
      pushToast(`${nextAge}${t.ageUnit} · ${t.toastPassive} +¥${fmt(passive)} · ${t.toastRent} -¥${fmt(rentCost)}`);
      return { ...prev, age: nextAge, hp: nextHp, san: nextSan, cash: nextCash, ap: nextMaxAp, maxAp: nextMaxAp };
    });
  }, [player.status, player.traits, player.portfolio, soulAccount.bondedPeers, activeEvent, hasPersonality, needsOnboarding, pushToast, appendFeed, t.toastKoi, t.ageUnit, t.toastPassive, t.toastRent]);

  // 当前回合阶段与最后 5 秒高风险交易锁
  const turnElapsed = TURN_DURATION_SEC - turnSeconds;
  const turnPhase = turnElapsed < PHASE_DAY_END ? 'day' : turnElapsed < PHASE_DUSK_END ? 'dusk' : 'night';
  const isTradeLocked = turnSeconds <= TRADE_LOCK_REMAINING;

  useEffect(() => {
    if (player.status !== 'ALIVE') return;
    if (onlineEnabled) {
      // 切回联机时先把基线对齐到当前周期，避免把离线跨越的周期误判为当场结算
      const bootCk = getWorldClockState(Date.now(), clockOffsetRef.current);
      lastSyncedCycleRef.current = bootCk.cycleIdx;
      lastPhaseRef.current = bootCk.phase;
      setWorldYear(bootCk.worldYear);
      setEventIdx(bootCk.worldYear % WORLD_EVENTS_POOL.length);
      setStocks(computeSyncedStocks(bootCk.cycleIdx));

      // 联机模式：全服统一 UTC 90秒时钟，锁定 1× 流速
      const timer = setInterval(() => {
        const ck = getWorldClockState(Date.now(), clockOffsetRef.current);
        setTurnSeconds(Math.max(1, Math.ceil(ck.remaining)));
        setWorldYear(ck.worldYear);

        if (ck.phase !== lastPhaseRef.current) {
          lastPhaseRef.current = ck.phase;
          if (!needsOnboarding) {
            if (ck.phase === 'dusk') pushToast(t.duskHint, 'warn');
            else if (ck.phase === 'night') pushToast(t.nightHint, 'warn');
          }
        }

        if (ck.cycleIdx !== lastSyncedCycleRef.current) {
          lastSyncedCycleRef.current = ck.cycleIdx;
          const nextEvIdx = ck.worldYear % WORLD_EVENTS_POOL.length;
          setEventIdx(nextEvIdx);
          executeYearSettlement(ck.cycleIdx);
        }
      }, 250);
      return () => clearInterval(timer);
    }

    // 离线单机模式：90秒/年，支持暂停与 1x/2x
    if (isPaused) return;
    const timer = setInterval(() => {
      setTurnSeconds((s) => {
        const nextS = s - 1;
        const el = TURN_DURATION_SEC - nextS;
        if (el === PHASE_DAY_END) pushToast(t.duskHint, 'warn');
        else if (el === PHASE_DUSK_END) pushToast(t.nightHint, 'warn');
        if (s <= 1) {
          setEventIdx((idx) => (idx + 1) % WORLD_EVENTS_POOL.length);
          executeYearSettlement();
          return TURN_DURATION_SEC;
        }
        return nextS;
      });
    }, 1000 / speed);
    return () => clearInterval(timer);
  }, [onlineEnabled, isPaused, speed, player.status, executeYearSettlement, pushToast, t.duskHint, t.nightHint]);

  // ---------------- 快捷传送 & 建筑交互 ----------------
  const teleportToBuilding = (b, openModal = true) => {
    teleportRef.current = { x: b.door[0], z: b.door[1] };
    setNearbyBuilding(b.id);
    setDrawer(null);
    if (openModal) setActiveBuilding(b.id);
  };

  const handleWorkJob = (job) => {
    const ambMult = hasPersonality('P_AMBITIOUS') ? 1.15 : 1;
    if (job === 'labor') {
      if (player.ap < 3) return pushToast(`${t.toastNeedAp} (3 AP)`, 'warn');
      const base = 3200 + player.stats.PHY * 65;
      const mult = (player.traits.includes('T04') ? 1.25 : 1) * (player.traits.includes('T13') ? 1.2 : 1) * ambMult;
      const pay = Math.floor(base * activeEvent.buildingMod.wageMult * activeEvent.statMult.PHY * mult) + (player.traits.includes('T20') ? 800 : 0);
      const hpCost = hasPersonality('P_ATHLETE') ? 3 : 6;
      setPlayer((p) => ({ ...p, ap: p.ap - 3, hp: Math.max(5, p.hp - hpCost), cash: p.cash + pay }));
      pushToast(`💼 ${t.toastWorkDone} +¥${fmt(pay)}`, 'good');
    } else {
      const reqInt = hasPersonality('P_GENIUS') ? 25 : 35;
      if (player.ap < 4) return pushToast(`${t.toastNeedAp} (4 AP)`, 'warn');
      if (player.stats.INT < reqInt) return pushToast(`${t.toastNeedInt} ≥ ${reqInt}`, 'warn');
      const pay = Math.floor((5800 + player.stats.INT * 95) * activeEvent.buildingMod.wageMult * activeEvent.statMult.INT * ambMult);
      setPlayer((p) => ({ ...p, ap: p.ap - 4, san: Math.max(5, p.san - 8), cash: p.cash + pay }));
      pushToast(`💻 ${t.toastTechDone} +¥${fmt(pay)}`, 'good');
    }
  };

  const handleTradeStock = (ticker, isBuy, shares) => {
    if (isTradeLocked) return pushToast(`🔒 ${t.tradeLocked}`, 'warn');
    if (player.ap < 1) return pushToast(`${t.toastNeedAp} (1 AP)`, 'warn');
    const st = stocks[ticker];
    const stLabel = trEntity(ticker, lang, st.name);
    const raw = st.price * shares;
    const fee = player.traits.includes('T03') ? 0 : Math.max(0.005, 0.03 - player.stats.FIN * 0.0003);
    if (isBuy) {
      const cost = Math.floor(raw * (1 + fee));
      if (player.cash < cost) return pushToast(`${t.toastNeedCash} (¥${fmt(cost)})`, 'warn');
      setPlayer((p) => ({ ...p, ap: p.ap - 1, cash: p.cash - cost, portfolio: { ...p.portfolio, [ticker]: p.portfolio[ticker] + shares } }));
      pushToast(`📈 ${t.toastBuyStock} ${shares} ${stLabel} (-¥${fmt(cost)})`);
    } else {
      if (player.portfolio[ticker] < shares) return pushToast(t.toastNoShares, 'warn');
      const gain = Math.floor(raw * (1 - fee) * (player.equippedHeirloom === 'H08' ? 1.08 : 1));
      setPlayer((p) => ({ ...p, ap: p.ap - 1, cash: p.cash + gain, portfolio: { ...p.portfolio, [ticker]: p.portfolio[ticker] - shares } }));
      pushToast(`💰 ${t.toastSellStock} ${shares} ${stLabel} (+¥${fmt(gain)})`, 'good');
    }
  };

  const handleStartup = () => {
    if (isTradeLocked) return pushToast(`🔒 ${t.tradeLocked}`, 'warn');
    if (player.ap < 5 || player.cash < 20000) return pushToast(`${t.toastNeedAp} / ${t.toastNeedCash} (5 AP, ¥20,000)`, 'warn');
    const prob = 0.35 + (player.stats.INT + player.stats.CHA) * 0.004 + activeEvent.buildingMod.incubatorBonus + (player.traits.includes('T01') ? 0.2 : 0) + (hasPersonality('P_RISK') ? 0.08 : 0);
    if (Math.random() < prob) {
      const payout = Math.floor(20000 * (2.4 + player.stats.FIN / 50) * activeEvent.statMult.INT);
      setPlayer((p) => ({
        ...p, ap: p.ap - 5, cash: p.cash - 20000 + payout, san: Math.min(p.maxSan, p.san + 15),
        counters: { ...p.counters, startupWins: p.counters.startupWins + 1 },
        achievements: p.achievements.includes('startup') ? p.achievements : [...p.achievements, 'startup'],
      }));
      pushToast(`🚀 ${t.toastStartupWin} +¥${fmt(payout)}`, 'good');
    } else {
      setPlayer((p) => ({ ...p, ap: p.ap - 5, cash: p.cash - 20000, san: Math.max(5, p.san - 18) }));
      pushToast(`💥 ${t.toastStartupFail}`, 'bad');
    }
  };

  const handleNightMarket = (action) => {
    const mult = activeEvent.buildingMod.foodMult;
    const buff = player.traits.includes('T09') ? 2 : 1;
    if (action === 'skewer' || action === 'skewers') {
      const cost = Math.floor(1500 * mult);
      if (player.ap < 2 || player.cash < cost) return pushToast(`${t.toastNeedAp} / ${t.toastNeedCash} (2 AP, ¥${fmt(cost)})`, 'warn');
      const hpG = Math.floor(15 * buff);
      const sanG = Math.floor(22 * buff) + (hasPersonality('P_SOCIAL') ? 5 : 0);
      setPlayer((p) => ({ ...p, ap: p.ap - 2, cash: p.cash - cost, hp: Math.min(100, p.hp + hpG), san: Math.min(p.maxSan, p.san + sanG) }));
      pushToast(`🍢 ${t.toastSkewer} +${hpG} ${t.hp} / +${sanG} ${t.san}`, 'good');
    } else {
      const price = player.traits.includes('T02') ? 51000 : 60000;
      if (player.ownsNightStall || player.cash < price) return pushToast(t.toastAlreadyStall, 'warn');
      setPlayer((p) => ({ ...p, cash: p.cash - price, ownsNightStall: true, achievements: [...p.achievements, 'stall'] }));
      pushToast(`📜 ${t.toastStallBought}`, 'good');
    }
  };

  const handleHospital = (action) => {
    const vip = player.equippedHeirloom === 'H05' ? 0.3 : player.traits.includes('T11') ? 1.3 : 1;
    const mod = activeEvent.buildingMod.hospitalMult * vip;
    if (action === 'heal') {
      const cost = Math.floor(3000 * mod);
      if (player.ap < 2 || player.cash < cost) return pushToast(`${t.toastNeedAp} / ${t.toastNeedCash} (2 AP, ¥${fmt(cost)})`, 'warn');
      setPlayer((p) => ({ ...p, ap: p.ap - 2, cash: p.cash - cost, hp: 100 }));
      pushToast(`🏥 ${t.toastHealed}`, 'good');
    } else {
      const cost = Math.floor(25000 * mod);
      if (player.ap < 4 || player.cash < cost) return pushToast(`${t.toastNeedAp} / ${t.toastNeedCash} (4 AP, ¥${fmt(cost)})`, 'warn');
      setPlayer((p) => ({
        ...p, ap: p.ap - 4, cash: p.cash - cost,
        stats: { PHY: p.stats.PHY + 10, INT: p.stats.INT + 10, CHA: p.stats.CHA + 10, FIN: p.stats.FIN + 10, LUK: p.stats.LUK + 10 },
      }));
      pushToast(`🧬 ${t.toastGeneDone}`, 'good');
    }
  };

  const handleApartment = (tierId, isBuy) => {
    const tier = HOUSING_TIERS.find((x) => x.id === tierId);
    if (!tier) return;
    const tierName = trEntity(tier.id, lang, tier.name);
    if (isBuy) {
      const price = Math.floor(tier.buyPrice * (player.traits.includes('T02') ? 0.85 : 1));
      if (player.cash < price) return pushToast(`${t.toastNeedCash} (¥${fmt(price)})`, 'warn');
      setPlayer((p) => ({ ...p, cash: p.cash - price, housing: tierId, housingLevel: 1, ownsHousing: true, achievements: [...p.achievements, tierId] }));
      pushToast(`🏡 ${t.toastBoughtHome}: ${tierName}`, 'good');
    } else {
      setPlayer((p) => ({ ...p, housing: tierId, housingLevel: 1, ownsHousing: false }));
      pushToast(`🔑 ${t.toastRentedHome}: ${tierName}`);
    }
  };

  // 房屋室内精装升级 (Lv.1 -> Lv.3，每级每年额外 +4 HP / +4 心态)
  const handleUpgradeHome = () => {
    const tier = HOUSING_TIERS.find((x) => x.id === player.housing);
    const curLv = player.housingLevel || 1;
    if (!tier || !player.ownsHousing || tier.upgradeBase <= 0 || curLv >= 3) return;
    const cost = Math.floor(tier.upgradeBase * curLv);
    if (player.cash < cost) return pushToast(`${t.toastNeedCash} (¥${fmt(cost)})`, 'warn');
    setPlayer((p) => ({ ...p, cash: p.cash - cost, housingLevel: curLv + 1, san: Math.min(p.maxSan, p.san + 10) }));
    pushToast(`${t.homeUpgradedToast} (Lv.${curLv + 1})`, 'good');
  };

  // 购入或上下车切换 3D 座驾
  const handleBuyOrDriveCar = (carId) => {
    const cfg = VEHICLES_CONFIG.find((c) => c.id === carId);
    if (!cfg) return;
    const owned = (player.ownedCars || []).includes(carId);
    if (owned) {
      const isCur = player.drivingCarId === carId;
      setPlayer((p) => ({ ...p, drivingCarId: isCur ? null : carId }));
      const cName = trEntity(cfg.id, lang, cfg.name);
      pushToast(isCur ? `🚶 ${t.carPark}` : `${cfg.icon} ${t.carDriving}: ${cName}`, 'good');
      return;
    }
    if (player.cash < cfg.price) return pushToast(`${t.toastNeedCash} (¥${fmt(cfg.price)})`, 'warn');
    setPlayer((p) => ({
      ...p,
      cash: p.cash - cfg.price,
      ownedCars: [...(p.ownedCars || []), carId],
      drivingCarId: carId,
      san: Math.min(p.maxSan, p.san + 12),
      stats: { ...p.stats, CHA: p.stats.CHA + cfg.chaBonus },
    }));
    const cName = trEntity(cfg.id, lang, cfg.name);
    pushToast(`🎉 ${cfg.icon} ${cName} (${t.carDriving})`, 'good');
  };

  // 买断六大核心城市地标产权 & 升级黄金穹顶 (Lv.1 ~ Lv.3，全城实时可见)
  const handleBuyoutBuilding = (buildingId) => {
    const def = BUILDINGS_LIST.find((b) => b.id === buildingId);
    if (!def) return;
    const cur = buildingUpgrades[buildingId];
    const bName = trEntity(def.id, lang, def.name);
    if (!cur) {
      if (player.cash < def.buyoutPrice) return pushToast(`${t.toastNeedCash} (¥${fmt(def.buyoutPrice)})`, 'warn');
      const data = { ownerId: selfIdRef.current, ownerName: profile.name, level: 1, updatedAt: Date.now() };
      setPlayer((p) => ({ ...p, cash: p.cash - def.buyoutPrice, san: Math.min(p.maxSan, p.san + 18) }));
      setBuildingUpgrades((prev) => ({ ...prev, [buildingId]: data }));
      const notice = `👑 ${profile.name} → ${def.icon}${bName} Lv.1`;
      netAdapterRef.current?.sendEvent('PLOT_UPDATE', { plotId: `bld_${buildingId}`, data, notice });
      pushToast(t.landmarkBoughtToast, 'good');
      return;
    }
    // 已买断时可继续升级或更高价竞购接盘 (1.25x)
    if (cur.ownerId === selfIdRef.current) {
      if (cur.level >= 3) return;
      const upCost = Math.floor(def.buyoutPrice * 0.75 * cur.level);
      if (player.cash < upCost) return pushToast(`${t.toastNeedCash} (¥${fmt(upCost)})`, 'warn');
      const data = { ...cur, ownerName: profile.name, level: cur.level + 1, updatedAt: Date.now() };
      setPlayer((p) => ({ ...p, cash: p.cash - upCost, san: Math.min(p.maxSan, p.san + 12) }));
      setBuildingUpgrades((prev) => ({ ...prev, [buildingId]: data }));
      const notice = `🏛️ ${profile.name} ⬆️ ${def.icon}${bName} Lv.${data.level}`;
      netAdapterRef.current?.sendEvent('PLOT_UPDATE', { plotId: `bld_${buildingId}`, data, notice });
      pushToast(`${t.landmarkUpgradedToast} (Lv.${data.level})`, 'good');
    } else {
      const takeoverCost = Math.floor(def.buyoutPrice * (1 + cur.level * 0.35));
      if (player.cash < takeoverCost) return pushToast(`${t.toastNeedCash} (¥${fmt(takeoverCost)})`, 'warn');
      const data = { ownerId: selfIdRef.current, ownerName: profile.name, level: cur.level, updatedAt: Date.now() };
      setPlayer((p) => ({ ...p, cash: p.cash - takeoverCost, san: Math.min(p.maxSan, p.san + 18) }));
      setBuildingUpgrades((prev) => ({ ...prev, [buildingId]: data }));
      const notice = `👑 ${profile.name} → ${def.icon}${bName} Lv.${cur.level}`;
      netAdapterRef.current?.sendEvent('PLOT_UPDATE', { plotId: `bld_${buildingId}`, data, notice });
      pushToast(t.landmarkBoughtToast, 'good');
    }
  };

  const handleOvertime = () => {
    if (player.hp <= 18 || player.san <= 18) return pushToast(t.toastTired, 'warn');
    setPlayer((p) => ({ ...p, ap: p.ap + 4, hp: p.hp - 15, san: p.san - 15 }));
    pushToast(`☕ ${t.toastOvernight}`);
  };

  const handleHighFive = (npc) => {
    if (player.ap < 2) return pushToast(`${t.toastNeedAp} (2 AP)`, 'warn');
    const mult = (player.traits.includes('T06') ? 1.25 : 1) * (hasPersonality('P_SOCIAL') ? 1.2 : 1);
    const gain = Math.floor((6000 + player.stats.CHA * 80) * mult);
    setPlayer((p) => ({
      ...p, ap: p.ap - 2, cash: p.cash + gain, san: Math.min(p.maxSan, p.san + 8), partnerId: npc.id,
      counters: { ...p.counters, contracts: p.counters.contracts + 1 },
    }));
    pushToast(`🤝 ${t.toastContract} ${trEntity(npc.id, lang, npc.name)} +¥${fmt(gain)}`, 'good');
    setSelectedNpc(null);
  };

  const handleTombAction = (tomb, action) => {
    if (action === 'flower') {
      setPlayer((p) => ({ ...p, san: Math.min(p.maxSan, p.san + 6), counters: { ...p.counters, flowers: p.counters.flowers + 1 } }));
      setTombstones((l) => l.map((tb) => (tb.id === tomb.id ? { ...tb, flowers: tb.flowers + 1 } : tb)));
      pushToast(`💐 ${trEntity(tomb.id, lang, tomb.name)} · ${t.toastFlower}`, 'good');
    } else {
      const troll = player.traits.includes('T17');
      setPlayer((p) => ({ ...p, san: Math.min(p.maxSan, p.san + (troll ? 15 : 4)), cash: p.cash + (troll ? 1000 : 0) }));
      setTombstones((l) => l.map((tb) => (tb.id === tomb.id ? { ...tb, spits: tb.spits + 1 } : tb)));
      pushToast(troll ? `💦 +15 ${t.san} / +¥1,000` : `💦 ${t.toastSpit}`);
    }
    setSelectedTomb(null);
  };

  const buyOrEquipSkin = (skinId, karmaPool = soulAccount.totalKarma) => {
    const skin = AVATAR_SKINS_CONFIG.find((s) => s.id === skinId);
    if (!skin) return;
    const sName = trEntity(skin.id, lang, skin.name);
    if (soulAccount.unlockedSkins.includes(skinId)) {
      setSoulAccount((s) => ({ ...s, equippedSkin: skinId }));
      return pushToast(`✨ ${t.toastEquip}: ${sName}`, 'good');
    }
    if (karmaPool < skin.cost) return pushToast(`${t.toastLowKarma} (${skin.cost})`, 'warn');
    setSoulAccount((s) => ({ ...s, totalKarma: s.totalKarma - skin.cost, unlockedSkins: [...s.unlockedSkins, skinId], equippedSkin: skinId }));
    pushToast(`🎉 ${t.toastUnlock}: ${sName}`, 'good');
  };

  const buyOrEquipVfx = (vfxId, karmaPool = soulAccount.totalKarma) => {
    const vfx = FOOTSTEP_VFX_CONFIG.find((v) => v.id === vfxId);
    if (!vfx) return;
    const vName = trEntity(vfx.id, lang, vfx.name);
    if (soulAccount.unlockedVfx.includes(vfxId)) {
      setSoulAccount((s) => ({ ...s, equippedVfx: vfxId }));
      return pushToast(`👣 ${t.toastEquip}: ${vName}`, 'good');
    }
    if (karmaPool < vfx.cost) return pushToast(`${t.toastLowKarma} (${vfx.cost})`, 'warn');
    setSoulAccount((s) => ({ ...s, totalKarma: s.totalKarma - vfx.cost, unlockedVfx: [...s.unlockedVfx, vfxId], equippedVfx: vfxId }));
    pushToast(`🎉 ${t.toastUnlock}: ${vName}`, 'good');
  };

  const handleReincarnate = ({ selectedTraits, selectedHeirloom, epitaph, earnedKarma }) => {
    setTombstones((prev) => [
      { id: `tomb_${Date.now()}`, name: `${profile.name} (${t.genPrefix}${soulAccount.generation}${t.genSuffix})`, age: player.age, cause: player.causeOfDeath, epitaph: epitaph || t.defaultEpitaph, flowers: 0, spits: 0 },
      ...prev.slice(0, 5),
    ]);
    const stats = { PHY: 25, INT: 25, CHA: 25, FIN: 25, LUK: 25 };
    let cash = 8000;
    selectedTraits.forEach((tid) => {
      const tr = TRAITS_CONFIG.find((i) => i.id === tid);
      if (tr) { Object.entries(tr.stats).forEach(([k, v]) => { if (k === 'CASH') cash += v; else stats[k] += v; }); }
    });
    if (hasPersonality('P_GENIUS')) stats.INT += 8;
    if (hasPersonality('P_ATHLETE')) stats.PHY += 8;
    const sk = AVATAR_SKINS_CONFIG.find((s) => s.id === soulAccount.equippedSkin);
    if (sk?.statBonus) { Object.entries(sk.statBonus).forEach(([k, v]) => { if (k === 'CASH') cash += v; else stats[k] += v; }); }
    const portfolio = { TECH_AI: 0, REAL_ESTATE: 0, CONSUMER: 0, BIOMED: 0 };
    if (selectedHeirloom === 'H02') portfolio.TECH_AI = 200;
    if (selectedHeirloom === 'H07') { stats.CHA += 15; cash += 18000; }
    if (selectedHeirloom === 'H08') stats.FIN += 25;

    const nextGenNum = soulAccount.generation + 1;
    const nextGens = { ...soulAccount.heirloomGenerations };
    if (selectedHeirloom) nextGens[selectedHeirloom] = (nextGens[selectedHeirloom] || 1) + 1;
    setSoulAccount((s) => ({ ...s, totalKarma: s.totalKarma + earnedKarma, generation: nextGenNum, heirloomGenerations: nextGens }));

    const maxAp = 10 + Math.floor(stats.PHY / 25) + (selectedTraits.includes('T04') ? 2 : 0);
    const maxSan = selectedTraits.includes('T15') ? 75 : 100;
    teleportRef.current = { ...PLAYER_START };
    if (!onlineEnabled) setTurnSeconds(TURN_DURATION_SEC);
    setPlayer({
      status: 'ALIVE', age: 18, hp: 100, san: maxSan, maxSan, ap: maxAp, maxAp,
      cash, peakNetWorth: cash, stats, traits: selectedTraits, equippedHeirloom: selectedHeirloom,
      housing: 'basement', housingLevel: 1, ownsHousing: false, ownsNightStall: selectedHeirloom === 'H01',
      ownedCars: [], drivingCarId: null,
      deathImmuneUsed: false, portfolio, partnerId: null, completedGoals: [],
      counters: { startupWins: 0, contracts: 0, flowers: 0 },
      achievements: [`gen_${nextGenNum}`], causeOfDeath: '',
    });
    const notice = `🌀 ${profile.name} (${t.genPrefix}${nextGenNum}${t.genSuffix}) ${t.toastRebirth}`;
    pushToast(notice, 'good');
  };

  // ---------------- 共创城市建造 & 联网玩家互动 ----------------
  const handleBuildPlot = (plotId, projectId) => {
    const pj = PLOT_PROJECTS.find((p) => p.id === projectId);
    const pd = CITY_PLOTS.find((p) => p.id === plotId);
    if (!pj || !pd) return;
    if (player.ap < 2) return pushToast(`${t.toastNeedAp} (2 AP)`, 'warn');
    if (player.cash < pj.cost) return pushToast(`${t.toastNeedCash} (¥${fmt(pj.cost)})`, 'warn');
    const data = {
      projectId,
      level: 1,
      ownerId: selfIdRef.current,
      ownerName: profile.name,
      likes: 0,
      builtAt: Date.now(),
    };
    setPlayer((p) => ({ ...p, ap: p.ap - 2, cash: p.cash - pj.cost, san: Math.min(p.maxSan, p.san + 10) }));
    setCityPlots((prev) => ({ ...prev, [plotId]: data }));
    const pjName = trEntity(pj.id, lang, pj.name);
    const pdName = trEntity(pd.id, lang, pd.name);
    netAdapterRef.current?.sendEvent('PLOT_UPDATE', {
      plotId,
      data,
      notice: `🏗️ ${profile.name} · ${pj.icon}${pjName} (${pdName})`,
    });
    pushToast(`🎉 ${pj.icon}${pjName} ${t.toastBuiltPlot}`, 'good');
    setSelectedPlotId(null);
  };

  const handleUpgradePlot = (plotId) => {
    const cur = cityPlots[plotId];
    if (!cur) return;
    const pj = PLOT_PROJECTS.find((p) => p.id === cur.projectId);
    if (!pj || cur.level >= 3) return;
    const cost = Math.floor(pj.cost * 0.8 * cur.level);
    if (player.ap < 2 || player.cash < cost) return pushToast(`${t.toastNeedAp} / ${t.toastNeedCash} (2 AP, ¥${fmt(cost)})`, 'warn');
    const next = { ...cur, level: cur.level + 1 };
    setPlayer((p) => ({ ...p, ap: p.ap - 2, cash: p.cash - cost }));
    setCityPlots((prev) => ({ ...prev, [plotId]: next }));
    const pjName = trEntity(pj.id, lang, pj.name);
    netAdapterRef.current?.sendEvent('PLOT_UPDATE', {
      plotId,
      data: next,
      notice: `✨ ${profile.name} · ${pj.icon}${pjName} Lv.${next.level}`,
    });
    pushToast(`✨ Lv.${next.level} · ${t.toastUpgradedPlot}`, 'good');
  };

  const handleVisitPlot = (plotId) => {
    const cur = cityPlots[plotId];
    if (!cur) return;
    const pj = PLOT_PROJECTS.find((p) => p.id === cur.projectId);
    if (!pj) return;
    if (player.ap < 1) return pushToast(`${t.toastNeedAp} (1 AP)`, 'warn');
    const next = { ...cur, likes: (cur.likes || 0) + 1 };
    setCityPlots((prev) => ({ ...prev, [plotId]: next }));
    netAdapterRef.current?.sendEvent('PLOT_UPDATE', { plotId, data: next });
    setPlayer((p) => ({
      ...p,
      ap: p.ap - 1,
      hp: pj.id === 'garden' ? Math.min(100, p.hp + 10) : p.hp,
      san: Math.min(p.maxSan, p.san + (pj.id === 'cafe' ? 10 : 6)),
      stats: {
        ...p.stats,
        INT: pj.id === 'bookshop' || pj.id === 'maker' ? p.stats.INT + 2 : p.stats.INT,
        CHA: pj.id === 'gallery' || pj.id === 'stage' ? p.stats.CHA + 2 : p.stats.CHA,
      },
    }));
    pushToast(`❤️ ${trEntity(pj.id, lang, pj.name)} · ${t.toastLikedPlot}`, 'good');
    setSelectedPlotId(null);
  };

  const handleGreetRemote = (rp) => {
    triggerWave();
    sayBubble(QUICK_PHRASES.Q_HI[lang] || '👋', 'Q_HI', rp.id, rp.name);
    netAdapterRef.current?.sendEvent('GREET', { targetId: rp.id, fromName: profile.name });
    setPlayer((p) => ({ ...p, san: Math.min(p.maxSan, p.san + 4) }));
    pushToast(`👋 ${t.toastGreeted} ${rp.name}`, 'good');
  };

  const handleGiftRemote = (rp, amount = 1000) => {
    if (player.cash < amount) return pushToast(t.toastNeedCash, 'warn');
    setPlayer((p) => ({ ...p, cash: p.cash - amount, san: Math.min(p.maxSan, p.san + 6) }));
    netAdapterRef.current?.sendEvent('GIFT', { targetId: rp.id, fromName: profile.name, amount });
    sayBubble(`🎁 ¥${fmt(amount)}!`, '', rp.id, rp.name);
    pushToast(`🎁 ${t.toastGifted} ${rp.name} (¥${fmt(amount)})`, 'good');
  };

  // 与在线玩家缔结跨世挚友/合伙人羁绊（轮回后重逢可触发宿命相认奖励）
  const handleBondRemote = (rp) => {
    setSoulAccount((s) => ({
      ...s,
      bondedPeers: {
        ...(s.bondedPeers || {}),
        [rp.id]: { name: rp.name, myGen: s.generation, theirGen: rp.generation || 1, reunitedGen: 0 },
      },
    }));
    setPlayer((p) => ({ ...p, san: Math.min(p.maxSan, p.san + 10) }));
    netAdapterRef.current?.sendEvent('BOND', {
      targetId: rp.id,
      fromName: profile.name,
      fromGen: soulAccount.generation,
    });
    sayBubble(QUICK_PHRASES.Q_FRIEND[lang] || '🤝', 'Q_FRIEND', rp.id, rp.name);
    pushToast(t.partnerToast, 'good');
  };

  // 下一世与上一世还在（或同样转世）的故人宿命重逢相认
  const handleReunionRemote = (rp) => {
    const bond = soulAccount.bondedPeers?.[rp.id];
    if (!bond) return;
    setSoulAccount((s) => ({
      ...s,
      totalKarma: s.totalKarma + 15,
      bondedPeers: {
        ...(s.bondedPeers || {}),
        [rp.id]: { name: rp.name, myGen: s.generation, theirGen: rp.generation || 1, reunitedGen: s.generation },
      },
    }));
    setPlayer((p) => ({ ...p, cash: p.cash + 3800, san: Math.min(p.maxSan, p.san + 15) }));
    netAdapterRef.current?.sendEvent('REUNION', { targetId: rp.id, fromName: profile.name });
    pushToast(t.reunionToast, 'good');
  };

  // 90秒倒计时格式化 (MM:SS) 与三阶段显示
  const countdownStr = useMemo(() => {
    const s = Math.max(0, Math.floor(turnSeconds));
    const mm = Math.floor(s / 60);
    const ss = s % 60;
    return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
  }, [turnSeconds]);

  const phaseMeta = turnPhase === 'day'
    ? { icon: '☀️', label: t.phaseDay, pill: 'bg-sky-500/20 text-sky-200 border-sky-400/30', bar: 'bg-sky-400' }
    : turnPhase === 'dusk'
      ? { icon: '🌇', label: t.phaseDusk, pill: 'bg-orange-500/25 text-orange-200 border-orange-400/40', bar: 'bg-orange-400' }
      : { icon: '🌙', label: t.phaseNight, pill: isTradeLocked ? 'bg-rose-500/35 text-rose-100 border-rose-400/70 animate-pulse' : 'bg-indigo-500/30 text-amber-200 border-amber-400/50 animate-pulse', bar: isTradeLocked ? 'bg-rose-500' : 'bg-amber-400' };

  const uiBlocked = !!(needsOnboarding || activeBuilding || selectedNpc || selectedTomb || selectedPlotId || selectedRemote || drawer || player.status === 'DEAD');
  const peerList = Object.values(remotePeers);
  const currentNearObj = nearbyBuilding ? BUILDINGS_LIST.find((b) => b.id === nearbyBuilding) : null;

  return (
    <div className="relative w-screen h-screen bg-slate-950 overflow-hidden select-none font-sans text-slate-100">
      {/* ==================== 底层 3D 写实城市 ==================== */}
      <CityViewport
        activeEvent={activeEvent}
        worldYear={worldYear}
        stocks={stocks}
        tombstones={tombstones}
        npcs={npcs}
        player={player}
        soulAccount={soulAccount}
        look={profile.look}
        isPaused={isPaused}
        turnSeconds={turnSeconds}
        speed={speed}
        onlineEnabled={onlineEnabled}
        clockOffsetRef={clockOffsetRef}
        playerPosRef={playerPosRef}
        teleportRef={teleportRef}
        remotePlayersRef={remotePlayersRef}
        uiBlocked={uiBlocked}
        cityPlots={cityPlots}
        buildingUpgrades={buildingUpgrades}
        drivingCarId={player.drivingCarId}
        selfChat={resolveChatDisplay(selfChat, selfPhraseId, lang)}
        waveNonce={waveNonce}
        lang={lang}
        onSelectBuilding={(b) => setActiveBuilding(b.id)}
        onSelectTombstone={(t) => setSelectedTomb(t)}
        onSelectNpc={(n) => setSelectedNpc(n)}
        onSelectPlot={(id) => setSelectedPlotId(id)}
        onSelectRemote={(rp) => setSelectedRemote(rp)}
        onNearBuilding={(id) => setNearbyBuilding(id)}
        onHover={handleHover}
        onHoverPos={handleHoverPos}
      />

      {/* 悬停轻提示（位置由 DOM 直接驱动） */}
      <div
        ref={hoverElRef}
        className={`fixed left-0 top-0 z-30 pointer-events-none px-2.5 py-1 rounded-lg bg-slate-950/85 text-xs text-white border border-white/15 shadow-lg whitespace-nowrap ${hoverLabel && !uiBlocked ? '' : 'hidden'}`}
      >
        {hoverLabel}
      </div>

      {/* ==================== 顶部自适应 HUD（仅保留时钟、时事胶囊与右上角快捷菜单，与聊天区彻底分离） ==================== */}
      <div className="fixed top-2.5 inset-x-2.5 sm:top-4 sm:inset-x-4 z-20 pointer-events-none flex flex-col gap-1.5 lg:flex-row lg:items-start lg:justify-between">
        {/* 桌面端左侧平衡占位，确保时钟严格居中且不挡视线 */}
        <div className="hidden lg:block lg:w-52 shrink-0" />

        {/* 全服同步 90s 三阶段时钟 & 时事胶囊（手机第 1 排 / 桌面居中） */}
        <div className="flex items-center justify-between lg:justify-center gap-1.5 sm:gap-2 min-w-0">
          <div className={`pointer-events-auto shrink-0 relative overflow-hidden flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3.5 py-1.5 sm:py-2 rounded-full bg-slate-900/85 backdrop-blur-md border shadow-lg text-[11px] sm:text-xs whitespace-nowrap ${isTradeLocked ? 'border-rose-400/70 shadow-rose-500/20' : 'border-white/15'}`}>
            <span className="font-mono font-semibold text-white whitespace-nowrap">{worldYear}{t.yearUnit}</span>
            <span className={`px-1.5 sm:px-2 py-0.5 rounded-full border text-[10px] sm:text-[11px] font-medium flex items-center gap-1 whitespace-nowrap shrink-0 ${phaseMeta.pill}`}>
              <span>{phaseMeta.icon}</span>
              <span className="hidden sm:inline whitespace-nowrap">{phaseMeta.label}</span>
            </span>
            <span className={`font-mono font-bold whitespace-nowrap ${isTradeLocked ? 'text-rose-300' : 'text-slate-200'}`}>{countdownStr}</span>
            <div className="w-px h-3.5 bg-white/15 mx-0.5 shrink-0" />
            {onlineEnabled ? (
              <span className="px-1.5 sm:px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-400/30 text-[10px] font-mono whitespace-nowrap">
                🌐<span className="hidden md:inline"> {t.clockSynced}</span>
              </span>
            ) : (
              <>
                <button
                  onClick={() => setIsPaused((p) => !p)}
                  className="p-1 rounded-full hover:bg-white/10 text-slate-200 cursor-pointer"
                  title={isPaused ? 'Play' : 'Pause'}
                >
                  {isPaused ? <IconPlay className="w-3.5 h-3.5 text-emerald-400" /> : <IconPause className="w-3.5 h-3.5" />}
                </button>
                <button
                  onClick={() => setSpeed((s) => (s === 1 ? 2 : 1))}
                  className={`px-1.5 py-0.5 rounded-full text-[11px] font-mono cursor-pointer transition ${speed === 2 ? 'bg-sky-500/30 text-sky-300' : 'text-slate-400 hover:text-white'}`}
                  title="1x / 2x"
                >
                  {speed}x
                </button>
                <button
                  onClick={() => executeYearSettlement(null)}
                  className="p-1 rounded-full hover:bg-white/10 text-slate-300 cursor-pointer"
                  title="+1 Year"
                >
                  <IconSkip className="w-3.5 h-3.5" />
                </button>
              </>
            )}
            {/* 底部 90s 阶段进度细条 */}
            <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-white/10">
              <div className={`h-full transition-all duration-300 ${phaseMeta.bar}`} style={{ width: `${clamp((turnElapsed / TURN_DURATION_SEC) * 100, 0, 100)}%` }} />
            </div>
          </div>

          <button
            onClick={() => setDrawer((d) => (d === 'event' ? null : 'event'))}
            className="pointer-events-auto min-w-0 flex-1 lg:flex-initial flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3.5 py-1.5 sm:py-2 rounded-full bg-slate-900/80 hover:bg-slate-900/95 backdrop-blur-md border border-white/15 shadow-lg text-[11px] sm:text-xs text-slate-100 transition cursor-pointer max-w-[210px] sm:max-w-[240px]"
          >
            <span className="shrink-0">{activeEvent.icon}</span>
            <span className="truncate font-medium">{trEntity(activeEvent.eventId, lang, activeEvent.headline)}</span>
          </button>
        </div>

        {/* 右上角：语言切换 + 车库 + 4个极简图标入口 */}
        <div className="pointer-events-auto flex items-center justify-end gap-1 sm:gap-2 shrink-0">
          <button
            onClick={() => {
              const idx = LANGUAGES.findIndex((l) => l.code === lang);
              setLang(LANGUAGES[(idx + 1) % LANGUAGES.length].code);
            }}
            className="w-8 h-8 sm:w-auto sm:h-auto sm:px-2.5 sm:py-2 rounded-full bg-slate-900/80 hover:bg-slate-900/95 backdrop-blur-md border border-white/15 shadow-lg text-xs font-medium text-slate-100 transition cursor-pointer flex items-center justify-center whitespace-nowrap"
            title="切换界面语言 / Switch Language"
          >
            <span>{myFlag}</span>
            <span className="hidden sm:inline ml-1">{LANGUAGES.find((l) => l.code === lang)?.label}</span>
          </button>
          <button
            onClick={() => setDrawer((d) => (d === 'garage' ? null : 'garage'))}
            title={t.garageBtn}
            className={`w-8 h-8 sm:w-auto sm:h-auto sm:px-3 sm:py-2 rounded-full backdrop-blur-md border shadow-lg text-xs font-semibold transition cursor-pointer flex items-center justify-center ${
              drawer === 'garage'
                ? 'bg-amber-400 text-slate-950 border-amber-300'
                : player.drivingCarId
                ? 'bg-emerald-500/25 text-emerald-200 border-emerald-400/40 hover:bg-emerald-500/35'
                : 'bg-slate-900/80 hover:bg-slate-900/95 text-slate-200 border-white/15'
            }`}
          >
            <span>{player.drivingCarId ? (VEHICLES_CONFIG.find((c) => c.id === player.drivingCarId)?.icon || '🚗') : '🚗'}</span>
          </button>
          {[
            { id: 'life', icon: IconUser, label: t.life },
            { id: 'map', icon: IconMap, label: `${t.map} (M)` },
            { id: 'wardrobe', icon: IconShirt, label: t.wardrobe },
            { id: 'online', icon: IconGlobe, label: `${t.online} (${peerList.length + 1})`, badge: peerList.length > 0 ? peerList.length + 1 : null },
          ].map(({ id, icon: Ic, label, badge }) => (
            <button
              key={id}
              onClick={() => setDrawer((d) => (d === id ? null : id))}
              title={label}
              className={`relative w-8 h-8 sm:w-9 sm:h-9 rounded-full backdrop-blur-md border shadow-lg transition cursor-pointer flex items-center justify-center ${
                drawer === id
                  ? 'bg-sky-500 text-slate-950 border-sky-300'
                  : 'bg-slate-900/80 hover:bg-slate-900/95 text-slate-200 border-white/15'
              }`}
            >
              <Ic className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              {badge && (
                <span className="absolute -top-1 -right-1 min-w-[15px] h-3.5 px-1 rounded-full bg-emerald-500 text-[9px] font-bold text-slate-950 flex items-center justify-center">
                  {badge}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>

      {/* ==================== 顶部专属：自动消失的轻量提示区 (Toast · 合并计数 · 绝不与左下聊天重叠) ==================== */}
      <div className="fixed top-[84px] lg:top-16 left-1/2 -translate-x-1/2 z-30 flex flex-col items-center gap-1.5 pointer-events-none w-[90vw] max-w-md">
        {toasts.map((toast, idx) => (
          <div
            key={toast.id}
            className={`dc-toast-enter ${idx >= 2 ? 'hidden sm:flex' : 'flex'} items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium backdrop-blur-md border shadow-lg max-w-full ${
              toast.tone === 'good'
                ? 'bg-emerald-950/88 border-emerald-400/45 text-emerald-200'
                : toast.tone === 'warn'
                ? 'bg-amber-950/88 border-amber-400/45 text-amber-200'
                : toast.tone === 'bad'
                ? 'bg-rose-950/88 border-rose-400/45 text-rose-200'
                : 'bg-slate-900/88 border-white/15 text-slate-100'
            }`}
          >
            <span className="truncate">{toast.text}</span>
            {toast.count > 1 && (
              <span className="px-1.5 py-0.2 rounded-full bg-white/20 text-[10px] font-mono font-bold shrink-0">
                ×{toast.count}
              </span>
            )}
          </div>
        ))}
      </div>

      {/* ==================== 屏幕中下方：建筑门口互动提示（避开左下聊天区与右下小地图） ==================== */}
      {currentNearObj && !uiBlocked && (
        <button
          onClick={() => setActiveBuilding(currentNearObj.id)}
          className="fixed bottom-40 sm:bottom-8 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 px-4 sm:px-5 py-2 sm:py-2.5 rounded-full bg-slate-900/90 hover:bg-slate-800 backdrop-blur-md border border-white/25 shadow-2xl text-xs sm:text-sm font-medium text-white transition cursor-pointer whitespace-nowrap max-w-[90vw]"
        >
          <span>{currentNearObj.icon}</span>
          <span className="truncate">{t.enter} {trEntity(currentNearObj.id, lang, currentNearObj.name)}</span>
          <kbd className="hidden sm:inline px-1.5 py-0.5 rounded bg-white/15 text-[11px] font-mono">E</kbd>
        </button>
      )}

      {/* ==================== 左下角：独立聊天/动态分区面板（上） + 模拟人生市民卡（下） ==================== */}
      <div className="fixed bottom-2.5 left-2.5 sm:bottom-4 sm:left-4 z-20 flex flex-col items-start gap-2 pointer-events-none">
        {/* 上层：聊天 / 动态双标签面板（固定在市民卡正上方，高度恒定，不遮挡顶部 Toast） */}
        <div className="pointer-events-auto">
          {!feedOpen ? (
            <button
              onClick={() => setFeedOpen(true)}
              className="px-3 py-1.5 rounded-full bg-slate-900/88 hover:bg-slate-900/95 backdrop-blur-md border border-white/15 shadow-lg text-[11px] sm:text-xs font-medium text-slate-100 cursor-pointer flex items-center gap-1.5 whitespace-nowrap"
            >
              <span>{t.feedExpand}</span>
              <span className="px-1.5 py-0.2 rounded-full bg-emerald-500/25 text-emerald-300 text-[10px] font-mono">{peerList.length + 1}</span>
              {feedUnread > 0 ? (
                <span className="px-1.5 rounded-full bg-rose-500 text-white text-[10px] font-bold">{feedUnread}</span>
              ) : newsUnread > 0 ? (
                <span className="w-2 h-2 rounded-full bg-amber-400" />
              ) : null}
            </button>
          ) : (
            <div className="w-[min(296px,calc(100vw-20px))] sm:w-[272px] rounded-2xl bg-slate-900/88 sm:bg-slate-900/80 backdrop-blur-md border border-white/15 shadow-2xl overflow-hidden flex flex-col">
              {/* 标签切换栏：聊天（公屏+私信） / 动态（时事+系统建设） */}
              <div className="px-2.5 py-1.5 border-b border-white/10 flex items-center justify-between gap-1 text-[11px]">
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => { setFeedTab('chat'); setFeedUnread(0); }}
                    className={`px-2 py-0.5 rounded-lg font-semibold transition cursor-pointer flex items-center gap-1 ${
                      feedTab === 'chat' ? 'bg-sky-500/25 text-sky-200 border border-sky-400/40' : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <span>{t.tabChat || '💬 聊天'}</span>
                    {feedUnread > 0 && (
                      <span className="px-1 rounded-full bg-rose-500 text-white text-[9px] font-bold leading-tight">{feedUnread}</span>
                    )}
                  </button>
                  <button
                    onClick={() => { setFeedTab('news'); setNewsUnread(0); }}
                    className={`px-2 py-0.5 rounded-lg font-semibold transition cursor-pointer flex items-center gap-1 ${
                      feedTab === 'news' ? 'bg-amber-500/25 text-amber-200 border border-amber-400/40' : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <span>{t.tabNews || '📰 动态'}</span>
                    {newsUnread > 0 && (
                      <span className="px-1 rounded-full bg-amber-400 text-slate-950 text-[9px] font-bold leading-tight">{newsUnread}</span>
                    )}
                  </button>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="px-1.5 py-0.2 rounded-full bg-emerald-500/20 text-emerald-300 text-[10px] font-mono">{peerList.length + 1}</span>
                  <button
                    onClick={() => setFeedOpen(false)}
                    className="text-slate-300 hover:text-white text-[10px] px-2 py-0.5 rounded bg-white/10 cursor-pointer"
                  >
                    {t.feedCollapse}
                  </button>
                </div>
              </div>

              {/* 固定高度消息列表（停在底部自动滚到底；上翻历史不强制拉回） */}
              <div
                ref={feedListRef}
                onScroll={(e) => {
                  const el = e.currentTarget;
                  feedAtBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
                }}
                className="h-32 sm:h-36 overflow-y-auto px-3 py-2 space-y-1.5 text-[11px]"
              >
                {(() => {
                  const filtered = feedMessages
                    .filter((m) => (feedTab === 'chat' ? (m.kind === 'chat' || m.kind === 'dm') : (m.kind === 'event' || m.kind === 'system')))
                    .slice(-30);
                  if (filtered.length === 0) {
                    return (
                      <div className="h-full flex items-center justify-center text-[11px] text-slate-500 text-center px-2">
                        {feedTab === 'chat' ? (t.emptyChat || '还没有聊天，发句问候吧～') : (t.emptyNews || '暂无街区动态')}
                      </div>
                    );
                  }
                  return filtered.map((m) => (
                    <div key={m.id} className="leading-snug break-words">
                      {m.kind === 'event' ? (
                        <div className="px-2 py-1 rounded-lg bg-amber-500/15 border border-amber-400/30 text-amber-200 font-medium">
                          {m.text}
                        </div>
                      ) : m.kind === 'dm' ? (
                        <div className="px-2 py-1 rounded-lg bg-purple-500/20 border border-purple-400/35 text-purple-200">
                          <span className="font-semibold">💌 {m.sender}</span>
                          {m.toName ? <span className="opacity-75"> → {m.toName}</span> : null}
                          <span>: {m.text}</span>
                        </div>
                      ) : m.kind === 'system' ? (
                        <div className="px-2 py-0.5 rounded bg-white/5 text-emerald-300/90 text-[10px]">
                          {m.time && m.time !== 'LIVE' ? <span className="text-slate-500 mr-1">{m.time}</span> : null}
                          <span>{m.text}</span>
                        </div>
                      ) : (
                        <div className="text-slate-200">
                          <span className="text-sky-300 font-semibold">{m.flag || '🌐'}{m.sender}{m.gen > 1 ? `(G${m.gen})` : ''}</span>
                          {m.time ? <span className="text-[9px] text-slate-500 ml-1">{m.time}</span> : null}
                          <span className="text-slate-400">: </span>
                          <span>{m.phraseId ? resolveChatDisplay(m.rawText || m.text, m.phraseId, lang) : m.text}</span>
                        </div>
                      )}
                    </div>
                  ));
                })()}
              </div>

              {/* 聊天标签下显示快捷发言与输入框 */}
              {feedTab === 'chat' && (
                <div className="px-2.5 pt-1 pb-2 border-t border-white/10 space-y-1.5 bg-slate-950/45">
                  <div className="flex gap-1 overflow-x-auto no-scrollbar">
                    {Object.entries(QUICK_PHRASES).slice(0, 4).map(([pid, map]) => (
                      <button
                        key={pid}
                        onClick={() => sayBubble(map[lang] || map.en, pid)}
                        className="px-2 py-0.5 rounded-full bg-white/10 hover:bg-sky-500/30 text-[10px] text-slate-200 whitespace-nowrap cursor-pointer transition"
                      >
                        {map[lang] || map.en}
                      </button>
                    ))}
                  </div>
                  <div className="flex gap-1.5">
                    <input
                      value={feedInput}
                      onChange={(e) => setFeedInput(e.target.value.slice(0, 32))}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && feedInput.trim()) {
                          sayBubble(feedInput);
                          setFeedInput('');
                        }
                      }}
                      placeholder={t.feedInputPh}
                      className="flex-1 min-w-0 px-2.5 py-1 rounded-xl bg-slate-950/90 border border-white/15 text-[11px] text-white focus:outline-none focus:border-sky-400"
                    />
                    <button
                      onClick={() => {
                        if (feedInput.trim()) {
                          sayBubble(feedInput);
                          setFeedInput('');
                        }
                      }}
                      className="px-2.5 py-1 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold text-[11px] cursor-pointer shrink-0"
                    >
                      {t.send}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* 下层：模拟人生式极简市民卡 */}
        <div className="pointer-events-auto w-[calc(100vw-116px)] max-w-[238px] sm:w-[272px] sm:max-w-none rounded-2xl sm:rounded-3xl bg-slate-900/82 backdrop-blur-md border border-white/15 shadow-2xl p-2.5 sm:p-3.5">
          <div className="flex items-center justify-between gap-1.5">
            <button
              onClick={() => setDrawer('life')}
              className="flex items-center gap-1.5 sm:gap-2 text-left group cursor-pointer min-w-0"
              title={t.life}
            >
              <div
                className="w-7 h-7 sm:w-8 sm:h-8 rounded-full flex items-center justify-center shrink-0 border border-white/20 shadow-inner"
                style={{ backgroundColor: moodColor(player.san, player.maxSan) + '33' }}
              >
                <div className="w-2.5 h-2.5 sm:w-3 sm:h-3 rotate-45 rounded-[2px]" style={{ backgroundColor: moodColor(player.san, player.maxSan) }} />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1">
                  <span className="font-bold text-xs sm:text-sm text-white truncate group-hover:text-sky-300 transition">{profile.name}</span>
                  <span className="text-[10px] sm:text-[11px] text-slate-400 shrink-0">{player.age}{t.ageUnit}</span>
                </div>
                <div className="text-[11px] sm:text-xs font-mono font-semibold text-amber-300 truncate">¥{fmt(player.cash)}</div>
              </div>
            </button>

            <div className="flex items-center gap-1 shrink-0">
              {(player.ownedCars || []).length > 0 ? (
                <button
                  onClick={() => {
                    const nextCar = player.drivingCarId ? null : player.ownedCars[player.ownedCars.length - 1];
                    setPlayer((p) => ({ ...p, drivingCarId: nextCar }));
                  }}
                  className={`px-1.5 sm:px-2 py-1 sm:py-1.5 rounded-xl border text-[11px] font-semibold cursor-pointer transition ${
                    player.drivingCarId ? 'bg-emerald-500/25 border-emerald-400/50 text-emerald-200' : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/15'
                  }`}
                  title={t.garageBtn}
                >
                  {player.drivingCarId ? '🚘' : '🚶'}
                </button>
              ) : (
                <button
                  onClick={() => setDrawer('garage')}
                  className="px-1.5 sm:px-2 py-1 sm:py-1.5 rounded-xl bg-white/5 hover:bg-white/15 border border-white/10 text-[11px] text-slate-300 cursor-pointer"
                  title={t.garageBtn}
                >
                  🚗
                </button>
              )}
              <button
                onClick={handleOvertime}
                className="px-1.5 sm:px-2 py-1 sm:py-1.5 rounded-xl bg-white/5 hover:bg-amber-500/20 border border-white/10 text-[10px] sm:text-[11px] text-amber-300 flex items-center gap-0.5 sm:gap-1 transition cursor-pointer"
                title="+4 AP / -15 HP & SAN"
              >
                <IconCoffee className="w-3 h-3 sm:w-3.5 sm:h-3.5" /> +4
              </button>
            </div>
          </div>

          {/* 极简三色进度条：健康 / 心态 / 行动点 */}
          <div className="mt-2 sm:mt-3 space-y-1 sm:space-y-1.5">
            {[
              { label: t.hp, val: player.hp, max: 100, color: player.hp > 35 ? 'bg-emerald-400' : 'bg-rose-500' },
              { label: t.san, val: player.san, max: player.maxSan, color: player.san > 35 ? 'bg-sky-400' : 'bg-rose-500' },
              { label: t.ap, val: player.ap, max: player.maxAp, color: 'bg-amber-400', unit: 'AP' },
            ].map((bar) => (
              <div key={bar.label} className="flex items-center gap-1.5 sm:gap-2 text-[10px] sm:text-[11px]">
                <span className="w-8 sm:w-9 text-slate-400 truncate">{bar.label}</span>
                <div className="flex-1 h-1.5 rounded-full bg-white/10 overflow-hidden">
                  <div className={`h-full rounded-full transition-all ${bar.color}`} style={{ width: `${clamp((bar.val / bar.max) * 100, 0, 100)}%` }} />
                </div>
                <span className="w-9 sm:w-11 text-right font-mono text-slate-300">{bar.val}/{bar.max}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* ==================== 右下角：小地图（支持悬停显示地标/玩家信息 + 点击直达） ==================== */}
      <div className="fixed bottom-2.5 right-2.5 sm:bottom-4 sm:right-4 z-20 flex flex-col items-end gap-1.5 pointer-events-none">
        <MiniMap
          playerPosRef={playerPosRef}
          remotePlayersRef={remotePlayersRef}
          cityPlots={cityPlots}
          buildingUpgrades={buildingUpgrades}
          lang={lang}
          ui={t}
          onClickMap={() => setDrawer((d) => (d === 'map' ? null : 'map'))}
          onTeleport={(b) => teleportToBuilding(b, true)}
          mapLabel={t.map}
        />
        <div className="hidden sm:block text-[10px] text-white/60 drop-shadow px-1">{t.controlsHint}</div>
      </div>

      {/* ==================== 抽屉 1：性格与人生规划 (捏人/五维/愿望/重开) ==================== */}
      {drawer === 'life' && (
        <ModalShell
          title={`${profile.name} · ${t.genPrefix}${soulAccount.generation}${t.genSuffix}`}
          subtitle={`${t.netWorth} ¥${fmt(netWorth)} · ${t.karma} ${soulAccount.totalKarma}`}
          onClose={() => setDrawer(null)}
          maxWidth="max-w-2xl"
        >
          <div className="space-y-6">
            <div className="grid grid-cols-5 gap-2">
              {[
                ['PHY', t.statPHY], ['INT', t.statINT], ['CHA', t.statCHA], ['FIN', t.statFIN], ['LUK', t.statLUK],
              ].map(([k, label]) => (
                <div key={k} className="p-2.5 rounded-2xl bg-white/5 border border-white/10 text-center">
                  <div className="text-[11px] text-slate-400">{label}</div>
                  <div className="text-lg font-mono font-bold text-white mt-0.5">{player.stats[k]}</div>
                </div>
              ))}
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-slate-400 block mb-1">{t.citizenName}</label>
                <input
                  value={profile.name}
                  onChange={(e) => setProfile((p) => ({ ...p, name: e.target.value.slice(0, 12) }))}
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-white/15 text-sm text-white focus:outline-none focus:border-sky-400"
                />
              </div>
              <div>
                <label className="text-xs text-slate-400 block mb-1">{t.citizenBio}</label>
                <input
                  value={profile.bio}
                  onChange={(e) => setProfile((p) => ({ ...p, bio: e.target.value.slice(0, 32) }))}
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-white/15 text-sm text-white focus:outline-none focus:border-sky-400"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-semibold text-slate-300">{t.personalityTitle}</span>
                <span className="text-[11px] text-slate-400">{profile.personalities.length}/2</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {PERSONALITY_CONFIG.map((p) => {
                  const active = profile.personalities.includes(p.id);
                  return (
                    <button
                      key={p.id}
                      onClick={() => {
                        setProfile((prev) => {
                          const has = prev.personalities.includes(p.id);
                          if (has) return { ...prev, personalities: prev.personalities.filter((id) => id !== p.id) };
                          if (prev.personalities.length >= 2) return { ...prev, personalities: [prev.personalities[1], p.id] };
                          return { ...prev, personalities: [...prev.personalities, p.id] };
                        });
                      }}
                      className={`p-2.5 rounded-2xl text-left border transition cursor-pointer ${
                        active ? 'bg-sky-500/20 border-sky-400 text-white' : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
                      }`}
                    >
                      <div className="text-xs font-bold">{p.icon} {trEntity(p.id, lang, p.name)}</div>
                      <div className="text-[11px] text-slate-400 mt-0.5">{trEntity(`${p.id}_desc`, lang, p.desc)}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="text-xs font-semibold text-slate-300 mb-2">{t.aspirationTitle}</div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-3">
                {ASPIRATIONS_CONFIG.map((a) => (
                  <button
                    key={a.id}
                    onClick={() => setProfile((prev) => ({ ...prev, aspirationId: a.id }))}
                    className={`p-2.5 rounded-2xl text-left border transition cursor-pointer ${
                      profile.aspirationId === a.id ? 'bg-amber-500/20 border-amber-400 text-white' : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
                    }`}
                  >
                    <div className="text-xs font-bold">{a.icon} {trEntity(a.id, lang, a.name)}</div>
                    <div className="text-[10px] text-slate-400 mt-0.5">{trEntity(`${a.id}_desc`, lang, a.desc)}</div>
                  </button>
                ))}
              </div>
              <div className="space-y-1.5">
                {currentAspiration.goals.map((g) => {
                  const done = player.completedGoals.includes(g.id);
                  return (
                    <div key={g.id} className={`flex items-center justify-between px-3.5 py-2 rounded-xl border text-xs ${done ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-200' : 'bg-slate-950/60 border-white/10 text-slate-300'}`}>
                      <span>{done ? '✅' : '○'} {trEntity(g.id, lang, g.label)}</span>
                      <span className="font-mono text-[11px] opacity-80">{done ? t.goalDone : `+${GOAL_KARMA} ${t.karma}`}</span>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="pt-3 border-t border-white/10 flex items-center justify-between">
              <span className="text-xs text-slate-400">{t.currentHome}: {trEntity(player.housing, lang)} ({player.ownsHousing ? t.owned : t.rented})</span>
              <button
                onClick={() => {
                  setDrawer(null);
                  setPlayer((p) => ({ ...p, status: 'DEAD', causeOfDeath: `${p.age}${t.ageUnit}` }));
                }}
                className="px-3.5 py-1.5 rounded-xl bg-rose-500/20 hover:bg-rose-500/35 border border-rose-400/40 text-xs font-semibold text-rose-200 cursor-pointer"
              >
                {t.endLifeBtn}
              </button>
            </div>
          </div>
        </ModalShell>
      )}

      {/* ==================== 抽屉 2：城市地图与一键直达 ==================== */}
      {drawer === 'map' && (
        <ModalShell title={t.mapTitle} subtitle={t.mapSub} onClose={() => setDrawer(null)}>
          <div className="grid grid-cols-2 gap-2.5">
            {BUILDINGS_LIST.map((b) => (
              <button
                key={b.id}
                onClick={() => teleportToBuilding(b, true)}
                className="p-3.5 rounded-2xl bg-white/5 hover:bg-white/10 border border-white/10 text-left transition cursor-pointer flex items-center gap-3"
              >
                <div className="w-10 h-10 rounded-xl flex items-center justify-center text-lg shrink-0" style={{ backgroundColor: b.color + '26' }}>
                  {b.icon}
                </div>
                <div className="min-w-0">
                  <div className="font-semibold text-sm text-white truncate">{trEntity(b.id, lang, b.name)}</div>
                  <div className="text-[11px] text-slate-400 truncate">{trEntity(`${b.id}_desc`, lang, b.desc)}</div>
                </div>
              </button>
            ))}
          </div>
          <div className="mt-4 grid grid-cols-3 gap-2">
            {[
              { name: t.plaza, pos: [0, 14] },
              { name: t.park, pos: [-48, 12] },
              { name: t.shops, pos: [48, 0] },
            ].map((sp) => (
              <button
                key={sp.name}
                onClick={() => { teleportRef.current = { x: sp.pos[0], z: sp.pos[1] }; setDrawer(null); }}
                className="py-2 px-3 rounded-xl bg-slate-950/70 hover:bg-slate-800 border border-white/10 text-xs text-slate-200 cursor-pointer"
              >
                {sp.name}
              </button>
            ))}
          </div>
        </ModalShell>
      )}

      {/* ==================== 抽屉 3：衣橱 / 捏人与步迹特效 ==================== */}
      {drawer === 'wardrobe' && (
        <ModalShell
          title={t.wardrobeTitle}
          subtitle={`${t.wardrobeSub}: ${soulAccount.totalKarma}`}
          onClose={() => setDrawer(null)}
          maxWidth="max-w-3xl"
        >
          <div className="grid md:grid-cols-5 gap-5">
            <div className="md:col-span-2 flex flex-col items-center justify-between rounded-2xl bg-gradient-to-b from-amber-50/15 to-slate-950/80 border border-white/10 p-3">
              <AvatarShowcase
                look={profile.look}
                skinId={soulAccount.equippedSkin}
                vfxId={soulAccount.equippedVfx}
                halo={player.traits.includes('T20')}
                className="w-full h-64"
              />
              <div className="w-full space-y-2.5 pt-2 border-t border-white/10">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-slate-400">{t.skinTone}</span>
                  <div className="flex gap-1.5">
                    {SKIN_TONES.map((c) => (
                      <button
                        key={c}
                        onClick={() => setProfile((p) => ({ ...p, look: { ...p.look, skinTone: c } }))}
                        className={`w-5 h-5 rounded-full border-2 cursor-pointer ${profile.look.skinTone === c ? 'border-white scale-110' : 'border-transparent'}`}
                        style={{ backgroundColor: c }}
                      />
                    ))}
                  </div>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-slate-400">{t.hairColor}</span>
                  <div className="flex gap-1.5">
                    {HAIR_COLORS.map((c) => (
                      <button
                        key={c}
                        onClick={() => setProfile((p) => ({ ...p, look: { ...p.look, hairColor: c } }))}
                        className={`w-4 h-4 rounded-full border-2 cursor-pointer ${profile.look.hairColor === c ? 'border-white scale-110' : 'border-transparent'}`}
                        style={{ backgroundColor: c }}
                      />
                    ))}
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-400 shrink-0">{t.hairStyle}</span>
                  <div className="flex flex-wrap justify-end gap-1">
                    {HAIR_STYLES.map((hs) => (
                      <button
                        key={hs.id}
                        onClick={() => setProfile((p) => ({ ...p, look: { ...p.look, hairStyle: hs.id } }))}
                        className={`px-2 py-0.5 rounded-lg text-[11px] cursor-pointer ${profile.look.hairStyle === hs.id ? 'bg-sky-500 text-slate-950 font-bold' : 'bg-white/10 text-slate-300'}`}
                      >
                        {trEntity(hs.id, lang, hs.name)}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-slate-400">{t.topColor}</span>
                  <div className="flex gap-1.5">
                    {TOP_COLORS.map((c) => (
                      <button
                        key={c}
                        onClick={() => setProfile((p) => ({ ...p, look: { ...p.look, topColor: c } }))}
                        className={`w-4 h-4 rounded-full border-2 cursor-pointer ${(profile.look.topColor || '#0ea5e9') === c ? 'border-white scale-110' : 'border-transparent'}`}
                        style={{ backgroundColor: c }}
                      />
                    ))}
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-400 shrink-0">{t.accessory}</span>
                  <div className="flex flex-wrap justify-end gap-1">
                    {ACCESSORIES.map((ac) => (
                      <button
                        key={ac.id}
                        onClick={() => setProfile((p) => ({ ...p, look: { ...p.look, accessory: ac.id } }))}
                        className={`px-2 py-0.5 rounded-lg text-[11px] cursor-pointer ${(profile.look.accessory || 'none') === ac.id ? 'bg-amber-400 text-slate-950 font-bold' : 'bg-white/10 text-slate-300'}`}
                      >
                        {trEntity(ac.id, lang, ac.name)}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            <div className="md:col-span-3 space-y-4">
              <div>
                <div className="text-xs font-semibold text-slate-300 mb-2">{t.outfits}</div>
                <div className="space-y-2">
                  {AVATAR_SKINS_CONFIG.map((s) => {
                    const owned = soulAccount.unlockedSkins.includes(s.id);
                    const equipped = soulAccount.equippedSkin === s.id;
                    return (
                      <div key={s.id} className={`p-3 rounded-2xl border flex items-center justify-between gap-2 ${equipped ? 'bg-sky-500/15 border-sky-400' : 'bg-white/5 border-white/10'}`}>
                        <div>
                          <div className="text-sm font-semibold text-white">{trEntity(s.id, lang, s.name)}</div>
                          <div className="text-[11px] text-slate-400">{trEntity(`${s.id}_desc`, lang, s.bonusText)}</div>
                        </div>
                        <button
                          onClick={() => buyOrEquipSkin(s.id)}
                          className={`px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer ${
                            equipped ? 'bg-sky-400 text-slate-950' : owned ? 'bg-white/15 hover:bg-white/25 text-white' : 'bg-amber-500 hover:bg-amber-400 text-slate-950'
                          }`}
                        >
                          {equipped ? t.wearing : owned ? t.equip : `${s.cost} ${t.karma}`}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className="text-xs font-semibold text-slate-300 mb-2">{t.footVfx}</div>
                <div className="grid grid-cols-2 gap-2">
                  {FOOTSTEP_VFX_CONFIG.map((v) => {
                    const owned = soulAccount.unlockedVfx.includes(v.id);
                    const equipped = soulAccount.equippedVfx === v.id;
                    return (
                      <button
                        key={v.id}
                        onClick={() => buyOrEquipVfx(v.id)}
                        className={`p-2.5 rounded-2xl border text-left cursor-pointer transition ${equipped ? 'bg-sky-500/15 border-sky-400' : 'bg-white/5 border-white/10 hover:bg-white/10'}`}
                      >
                        <div className="flex items-center justify-between text-xs font-semibold text-white">
                          <span>{trEntity(v.id, lang, v.name)}</span>
                          <span className="text-[11px] text-amber-300">{equipped ? t.inUse : owned ? t.switchBtn : `${v.cost}`}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </ModalShell>
      )}

      {/* ==================== 抽屉 4：联机广场与城市共创 ==================== */}
      {drawer === 'online' && (
        <ModalShell
          title={t.online}
          subtitle={t.onlineSub}
          onClose={() => setDrawer(null)}
          maxWidth="max-w-xl"
        >
          <div className="space-y-4">
            <div className="flex items-center justify-between p-3.5 rounded-2xl bg-white/5 border border-white/10">
              <div>
                <div className="text-sm font-semibold text-white">{t.room}: {roomName}</div>
                <div className="text-xs text-slate-400">{t.onlineCount} {peerList.length + 1} · {t.builtPlots} {Object.keys(cityPlots).length}/{CITY_PLOTS.length}</div>
              </div>
              <button
                onClick={() => setOnlineEnabled((v) => !v)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer ${onlineEnabled ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40' : 'bg-white/10 text-slate-400'}`}
              >
                {onlineEnabled ? t.connected : t.offline}
              </button>
            </div>

            <div>
              <div className="text-xs font-semibold text-slate-300 mb-2">{t.regionTitle}</div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                {REGIONS.map((rg) => (
                  <button
                    key={rg.id}
                    onClick={() => { setRegion(rg.id); setRoomName(`${rg.id}-01`); pushToast(`${rg.flag} ${rg.names[lang] || rg.names.en}`); }}
                    className={`px-2.5 py-2 rounded-xl border text-xs font-semibold transition cursor-pointer ${region === rg.id ? 'bg-sky-500/20 border-sky-400 text-white' : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'}`}
                  >
                    {rg.flag} {rg.names[lang] || rg.names.en}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="text-xs font-semibold text-slate-300 mb-2">{t.quickPhraseTitle}</div>
              <div className="flex flex-wrap gap-1.5">
                {Object.entries(QUICK_PHRASES).map(([pid, map]) => (
                  <button
                    key={pid}
                    onClick={() => { triggerWave(); sayBubble(map[lang] || map.en, pid); setDrawer(null); }}
                    className="px-2.5 py-1.5 rounded-xl bg-white/5 hover:bg-sky-500/20 border border-white/10 text-xs text-slate-100 transition cursor-pointer"
                  >
                    {map[lang] || map.en}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex gap-2">
              <input
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value.slice(0, 20))}
                onKeyDown={(e) => { if (e.key === 'Enter' && chatInput.trim()) { sayBubble(chatInput); setChatInput(''); } }}
                className="flex-1 px-3 py-2 rounded-xl bg-slate-950 border border-white/15 text-xs text-white"
                placeholder={t.chatPlaceholder}
              />
              <button
                onClick={() => { if (chatInput.trim()) { sayBubble(chatInput); setChatInput(''); } }}
                className="px-3 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold text-xs cursor-pointer"
              >
                {t.send}
              </button>
              <button
                onClick={() => { triggerWave(); sayBubble(QUICK_PHRASES.Q_HI[lang], 'Q_HI'); setDrawer(null); }}
                className="px-3 py-2 rounded-xl bg-amber-400/20 hover:bg-amber-400/35 border border-amber-400/40 text-amber-200 text-xs font-semibold cursor-pointer"
              >
                👋 {t.wave}
              </button>
            </div>

            <div>
              <div className="text-xs font-semibold text-slate-300 mb-2">{t.plotsTitle}</div>
              <div className="grid grid-cols-2 gap-2">
                {CITY_PLOTS.map((pd) => {
                  const built = cityPlots[pd.id];
                  const pj = built ? PLOT_PROJECTS.find((x) => x.id === built.projectId) : null;
                  return (
                    <button
                      key={pd.id}
                      onClick={() => {
                        teleportRef.current = { x: pd.pos[0], z: pd.pos[1] + 4 };
                        setDrawer(null);
                        setSelectedPlotId(pd.id);
                      }}
                      className={`p-2.5 rounded-2xl border text-left transition cursor-pointer ${built ? 'bg-emerald-500/10 border-emerald-400/30 hover:bg-emerald-500/20' : 'bg-white/5 border-white/10 hover:bg-white/10'}`}
                    >
                      <div className="text-xs font-bold text-white truncate">
                        {pj ? `${pj.icon} ${trEntity(pj.id, lang, pj.name)} Lv.${built.level}` : `🏗️ ${trEntity(pd.id, lang, pd.name)}`}
                      </div>
                      <div className="text-[11px] text-slate-400 mt-0.5 truncate">
                        {built ? `${built.ownerName} (${t.builtBy}) · ❤️${built.likes || 0}` : t.emptyPlot}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>{t.citizensTitle}</span>
                <div className="flex items-center gap-2">
                  <input
                    value={roomName}
                    onChange={(e) => setRoomName(e.target.value.replace(/\s+/g, '').slice(0, 16) || 'global-01')}
                    className="w-24 px-2 py-0.5 rounded-lg bg-slate-950 border border-white/15 text-[11px] text-white"
                  />
                  <button
                    onClick={() => {
                      navigator.clipboard?.writeText(JSON.stringify({ profile, soulAccount }));
                      pushToast('📋 JSON', 'good');
                    }}
                    className="text-[11px] text-sky-300 hover:underline cursor-pointer"
                  >
                    {t.exportProfile}
                  </button>
                </div>
              </div>
              {peerList.length === 0 ? (
                <div className="p-3.5 rounded-2xl bg-slate-950/60 border border-white/10 text-center text-xs text-slate-400">
                  {t.noPeers}
                </div>
              ) : (
                peerList.map((rp) => (
                  <div key={rp.id} className="p-3 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-bold text-white truncate">{rp.flag || '🌐'} {rp.name} · {rp.age}{t.ageUnit}</div>
                      <div className="text-slate-400 mt-0.5 truncate">{rp.aspiration} · “{rp.bio}”</div>
                    </div>
                    <div className="flex gap-1.5 shrink-0">
                      <button
                        onClick={() => { teleportRef.current = { x: rp.x + 2, z: rp.z + 2 }; setDrawer(null); }}
                        className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                      >
                        {t.visit}
                      </button>
                      <button
                        onClick={() => { setDrawer(null); setSelectedRemote(rp); }}
                        className="px-2 py-1 rounded-lg bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/35 cursor-pointer"
                      >
                        {t.interact}
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </ModalShell>
      )}

      {/* ==================== 抽屉 5：当前世界时事详情 ==================== */}
      {drawer === 'event' && (
        <ModalShell title={`${activeEvent.icon} ${trEntity(activeEvent.eventId, lang, activeEvent.headline)}`} subtitle={`${t.eventSub}: ${worldYear}`} onClose={() => setDrawer(null)}>
          <p className="text-sm text-slate-300 leading-relaxed">{trEntity(`${activeEvent.eventId}_desc`, lang, activeEvent.subtext)}</p>
          <div className="mt-4 grid grid-cols-3 gap-2 text-center text-xs">
            <div className="p-2.5 rounded-xl bg-white/5"><div className="text-slate-400">{t.wageMult}</div><div className="font-mono font-bold text-white mt-0.5">{activeEvent.buildingMod.wageMult}x</div></div>
            <div className="p-2.5 rounded-xl bg-white/5"><div className="text-slate-400">{t.foodMult}</div><div className="font-mono font-bold text-white mt-0.5">{activeEvent.buildingMod.foodMult}x</div></div>
            <div className="p-2.5 rounded-xl bg-white/5"><div className="text-slate-400">{t.rentMult}</div><div className="font-mono font-bold text-white mt-0.5">{activeEvent.buildingMod.rentMult}x</div></div>
          </div>
          {!onlineEnabled && (
            <button
              onClick={() => {
                const next = (eventIdx + 1) % WORLD_EVENTS_POOL.length;
                setEventIdx(next);
                pushToast(`${WORLD_EVENTS_POOL[next].icon} ${trEntity(WORLD_EVENTS_POOL[next].eventId, lang, WORLD_EVENTS_POOL[next].headline)}`);
              }}
              className="mt-5 w-full py-2.5 rounded-2xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold text-xs cursor-pointer"
            >
              {t.nextEventBtn}
            </button>
          )}
        </ModalShell>
      )}

      {/* ==================== 抽屉 6：潮玩车行与我的座驾车库 ==================== */}
      {drawer === 'garage' && (
        <ModalShell
          title={`🚗 ${t.garageTitle}`}
          subtitle={`${t.cash} ¥${fmt(player.cash)} · ${t.garageSub}`}
          onClose={() => setDrawer(null)}
          maxWidth="max-w-xl"
        >
          <div className="grid sm:grid-cols-2 gap-3">
            {VEHICLES_CONFIG.map((car) => {
              const owned = (player.ownedCars || []).includes(car.id);
              const driving = player.drivingCarId === car.id;
              return (
                <div
                  key={car.id}
                  className={`p-4 rounded-2xl border flex flex-col justify-between gap-3 transition ${
                    driving ? 'bg-emerald-500/15 border-emerald-400' : owned ? 'bg-sky-500/10 border-sky-400/40' : 'bg-white/5 border-white/10'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between">
                      <span className="text-base font-bold text-white flex items-center gap-1.5">
                        <span className="text-xl">{car.icon}</span>
                        <span>{trEntity(car.id, lang, car.name)}</span>
                      </span>
                      <span className="w-3.5 h-3.5 rounded-full border border-white/40" style={{ backgroundColor: car.color }} />
                    </div>
                    <div className="text-xs text-slate-300 mt-1.5 leading-relaxed">
                      {trEntity(`${car.id}_desc`, lang, '')}
                    </div>
                  </div>
                  <button
                    onClick={() => handleBuyOrDriveCar(car.id)}
                    className={`w-full py-2 rounded-xl font-bold text-xs cursor-pointer transition ${
                      driving
                        ? 'bg-emerald-400 hover:bg-emerald-300 text-slate-950'
                        : owned
                        ? 'bg-sky-500 hover:bg-sky-400 text-slate-950'
                        : 'bg-amber-400 hover:bg-amber-300 text-slate-950'
                    }`}
                  >
                    {driving ? `🚶 ${t.carPark}` : owned ? `🚘 ${t.carDriveNow}` : `¥${fmt(car.price)}`}
                  </button>
                </div>
              );
            })}
          </div>
        </ModalShell>
      )}

      {/* ==================== 六大建筑交互弹窗（含房屋精装升级 + 地标产权买断与黄金穹顶升级） ==================== */}
      {activeBuilding && player.status === 'ALIVE' && (
        <ModalShell
          title={`${BUILDINGS_LIST.find((b) => b.id === activeBuilding)?.icon} ${trEntity(activeBuilding, lang, BUILDINGS_LIST.find((b) => b.id === activeBuilding)?.name)}`}
          subtitle={`${t.cash} ¥${fmt(player.cash)} · ${t.remainAp} ${player.ap} AP`}
          onClose={() => setActiveBuilding(null)}
        >
          {activeBuilding === 'talent_center' && (
            <div className="space-y-3">
              <div className="p-4 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-between gap-3">
                <div>
                  <div className="font-semibold text-sm">{t.jobLabor}</div>
                  <div className="text-xs text-slate-400 mt-0.5">{t.jobLaborDesc}</div>
                </div>
                <button onClick={() => handleWorkJob('labor')} className="px-4 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold text-xs cursor-pointer">{t.jobLaborBtn}</button>
              </div>
              <div className="p-4 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-between gap-3">
                <div>
                  <div className="font-semibold text-sm">{t.jobTech}</div>
                  <div className="text-xs text-slate-400 mt-0.5">{t.jobTechDesc}</div>
                </div>
                <button onClick={() => handleWorkJob('tech')} className="px-4 py-2 rounded-xl bg-indigo-500 hover:bg-indigo-400 text-white font-bold text-xs cursor-pointer">{t.jobTechBtn}</button>
              </div>
            </div>
          )}

          {activeBuilding === 'stock_exchange' && (
            <div className="space-y-2.5">
              {isTradeLocked && (
                <div className="px-3.5 py-2.5 rounded-xl bg-rose-500/20 border border-rose-400/50 text-rose-200 text-xs font-medium flex items-center gap-2 animate-pulse">
                  <span>🔒</span>
                  <span>{t.tradeLocked} ({countdownStr})</span>
                </div>
              )}
              {Object.entries(stocks).map(([ticker, st]) => {
                const held = player.portfolio[ticker] || 0;
                const up = st.lastChange >= 0;
                return (
                  <div key={ticker} className="p-3.5 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2 text-sm font-semibold">
                        <span>{trEntity(ticker, lang, st.name)}</span>
                        <span className={`text-xs font-mono ${up ? 'text-emerald-400' : 'text-rose-400'}`}>
                          ¥{st.price.toFixed(1)} ({up ? '+' : ''}{(st.lastChange * 100).toFixed(0)}%)
                        </span>
                      </div>
                      <div className="text-xs text-slate-400 mt-0.5">{t.heldShares} {held} {t.sharesUnit}</div>
                    </div>
                    <div className="flex gap-1.5">
                      <button onClick={() => handleTradeStock(ticker, true, 100)} disabled={isTradeLocked} className="px-3 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:bg-white/10 disabled:text-slate-500 text-slate-950 font-bold text-xs cursor-pointer">{t.buy100}</button>
                      <button onClick={() => handleTradeStock(ticker, false, 100)} disabled={isTradeLocked || held < 100} className="px-3 py-1.5 rounded-xl bg-rose-500 hover:bg-rose-400 disabled:bg-white/10 disabled:text-slate-500 text-white font-bold text-xs cursor-pointer">{t.sell100}</button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {activeBuilding === 'incubator' && (
            <div className="p-4 rounded-2xl bg-white/5 border border-white/10 space-y-3">
              {isTradeLocked && (
                <div className="px-3 py-2 rounded-xl bg-rose-500/20 border border-rose-400/50 text-rose-200 text-xs font-medium flex items-center gap-2 animate-pulse">
                  <span>🔒</span>
                  <span>{t.tradeLocked} ({countdownStr})</span>
                </div>
              )}
              <div className="font-semibold text-sm">{t.startupTitle}</div>
              <p className="text-xs text-slate-400 leading-relaxed">{t.startupDesc}</p>
              <button onClick={handleStartup} disabled={isTradeLocked} className="w-full py-2.5 rounded-xl bg-violet-500 hover:bg-violet-400 disabled:bg-white/10 disabled:text-slate-500 text-white font-bold text-xs cursor-pointer">
                {t.startupBtn}
              </button>
            </div>
          )}

          {activeBuilding === 'night_market' && (
            <div className="space-y-3">
              <div className="p-4 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-between gap-3">
                <div>
                  <div className="font-semibold text-sm">{t.skewerTitle}</div>
                  <div className="text-xs text-slate-400 mt-0.5">{t.skewerDesc}</div>
                </div>
                <button onClick={() => handleNightMarket('skewer')} className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs cursor-pointer">
                  ¥{fmt(1500 * activeEvent.buildingMod.foodMult)}
                </button>
              </div>
              <div className="p-4 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-between gap-3">
                <div>
                  <div className="font-semibold text-sm">{t.stallTitle}</div>
                  <div className="text-xs text-slate-400 mt-0.5">{t.stallDesc}</div>
                </div>
                <button
                  onClick={() => handleNightMarket('buy_stall')}
                  disabled={player.ownsNightStall}
                  className="px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:bg-white/10 disabled:text-slate-500 text-slate-950 font-bold text-xs cursor-pointer"
                >
                  {player.ownsNightStall ? t.ownedBtn : `¥${player.traits.includes('T02') ? '51,000' : '60,000'}`}
                </button>
              </div>
            </div>
          )}

          {activeBuilding === 'hospital' && (
            <div className="space-y-3">
              <div className="p-4 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-between gap-3">
                <div>
                  <div className="font-semibold text-sm">{t.healTitle}</div>
                  <div className="text-xs text-slate-400 mt-0.5">{t.healDesc}</div>
                </div>
                <button onClick={() => handleHospital('heal')} className="px-4 py-2 rounded-xl bg-rose-500 hover:bg-rose-400 text-white font-bold text-xs cursor-pointer">{t.healBtn}</button>
              </div>
              <div className="p-4 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-between gap-3">
                <div>
                  <div className="font-semibold text-sm">{t.geneTitle}</div>
                  <div className="text-xs text-slate-400 mt-0.5">{t.geneDesc}</div>
                </div>
                <button onClick={() => handleHospital('gene_mod')} className="px-4 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs cursor-pointer">{t.geneBtn}</button>
              </div>
            </div>
          )}

          {activeBuilding === 'apartment' && (
            <div className="space-y-2.5">
              {HOUSING_TIERS.map((tier) => {
                const cur = player.housing === tier.id;
                const hLv = cur && player.ownsHousing ? (player.housingLevel || 1) : 1;
                const bonus = cur && player.ownsHousing ? (hLv - 1) * 4 : 0;
                const upCost = tier.upgradeBase * hLv;
                return (
                  <div key={tier.id} className={`p-3.5 rounded-2xl border ${cur ? 'bg-cyan-500/15 border-cyan-400' : 'bg-white/5 border-white/10'}`}>
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="font-semibold text-sm text-white flex items-center gap-1.5">
                          <span>{trEntity(tier.id, lang, tier.name)}</span>
                          {cur && <span className="text-xs text-cyan-300">({t.currentTag}{player.ownsHousing ? ` · ${t.homeLvLabel} Lv.${hLv}` : ''})</span>}
                        </div>
                        <div className="text-xs text-slate-400 mt-0.5">
                          {tier.hpRegen + bonus >= 0 ? `+${tier.hpRegen + bonus}` : tier.hpRegen + bonus} {t.hp} / {tier.sanRegen + bonus >= 0 ? `+${tier.sanRegen + bonus}` : tier.sanRegen + bonus} {t.san}
                        </div>
                      </div>
                      <div className="flex gap-1.5 shrink-0">
                        {!cur && (
                          <button onClick={() => handleApartment(tier.id, false)} className="px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-xs cursor-pointer">
                            {t.rentBtn} ¥{fmt(tier.rent)}
                          </button>
                        )}
                        {tier.buyPrice > 0 && !(cur && player.ownsHousing) && (
                          <button onClick={() => handleApartment(tier.id, true)} className="px-2.5 py-1.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs cursor-pointer">
                            {t.buyBtn} ¥{fmt(Math.floor(tier.buyPrice * (player.traits.includes('T02') ? 0.85 : 1)))}
                          </button>
                        )}
                        {cur && player.ownsHousing && tier.upgradeBase > 0 && (
                          hLv < 3 ? (
                            <button onClick={handleUpgradeHome} className="px-2.5 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs cursor-pointer">
                              {t.homeUpgradeBtn} ¥{fmt(upCost)}
                            </button>
                          ) : (
                            <span className="px-2.5 py-1.5 rounded-xl bg-emerald-500/20 text-emerald-300 text-xs font-semibold">{t.homeMaxLv}</span>
                          )
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* 所有六大核心建筑底部通用：地标产权买断与 3D 黄金冠冕升级 */}
          {(() => {
            const bDef = BUILDINGS_LIST.find((b) => b.id === activeBuilding);
            if (!bDef) return null;
            const upg = buildingUpgrades[activeBuilding];
            const isMine = upg?.ownerId === selfIdRef.current;
            const lv = upg?.level || 0;
            const nextCost = !upg
              ? bDef.buyoutPrice
              : isMine
              ? Math.floor(bDef.buyoutPrice * 0.75 * lv)
              : Math.floor(bDef.buyoutPrice * (1 + lv * 0.35));
            return (
              <div className="mt-4 pt-4 border-t border-white/10">
                <div className="p-3.5 rounded-2xl bg-gradient-to-r from-amber-500/15 to-yellow-500/5 border border-amber-400/35 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-bold text-amber-200">{t.buyoutTitle}</div>
                    {upg && (
                      <span className="px-2 py-0.5 rounded-full bg-amber-400/20 text-amber-200 text-[11px] font-semibold">
                        👑 {t.landmarkOwner}: {upg.ownerName} (Lv.{lv})
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-300 leading-relaxed">{t.buyoutDesc}</p>
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <span className="text-xs text-emerald-300 font-mono">
                      {t.landmarkIncome}: +¥{fmt(bDef.baseDividend * Math.max(1, lv))}/{t.yearUnit || 'yr'}
                    </span>
                    {isMine && lv >= 3 ? (
                      <span className="px-3 py-1.5 rounded-xl bg-amber-400/25 text-amber-200 font-bold text-xs">
                        ✨ {t.landmarkMax}
                      </span>
                    ) : (
                      <button
                        onClick={() => handleBuyoutBuilding(activeBuilding)}
                        className="px-3.5 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs cursor-pointer"
                      >
                        {isMine ? `${t.landmarkUpgradeBtn} Lv.${lv + 1}` : t.buyoutBtn} (¥{fmt(nextCost)})
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })()}
        </ModalShell>
      )}

      {/* ==================== 市民互动弹窗 ==================== */}
      {selectedNpc && player.status === 'ALIVE' && (
        <ModalShell title={`${trEntity(selectedNpc.id, lang, selectedNpc.name)} · ${selectedNpc.age}${t.ageUnit}`} subtitle={trEntity(`${selectedNpc.id}_role`, lang, selectedNpc.roleTag)} onClose={() => setSelectedNpc(null)} maxWidth="max-w-sm">
          <p className="text-xs text-slate-300 leading-relaxed mb-4">
            {selectedNpc.contractOffer ? trEntity(`${selectedNpc.id}_offer`, lang, selectedNpc.contractOffer) : t.npcIdle}
          </p>
          <button
            onClick={() => handleHighFive(selectedNpc)}
            className="w-full py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs cursor-pointer"
          >
            {t.highFiveBtn}
          </button>
        </ModalShell>
      )}

      {/* ==================== 墓碑互动弹窗 ==================== */}
      {selectedTomb && player.status === 'ALIVE' && (
        <ModalShell title={`🪦 ${trEntity(selectedTomb.id, lang, selectedTomb.name)}`} subtitle={`${t.diedAt} ${selectedTomb.age}${t.ageUnit}`} onClose={() => setSelectedTomb(null)} maxWidth="max-w-sm">
          <blockquote className="p-3 rounded-2xl bg-slate-950/70 border-l-2 border-amber-400 text-xs text-amber-200 italic mb-4">
            “{trEntity(`${selectedTomb.id}_epitaph`, lang, selectedTomb.epitaph)}”
          </blockquote>
          <div className="flex gap-2">
            <button onClick={() => handleTombAction(selectedTomb, 'flower')} className="flex-1 py-2 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/35 text-emerald-200 text-xs font-semibold cursor-pointer">
              {t.flowerBtn} ({selectedTomb.flowers})
            </button>
            <button onClick={() => handleTombAction(selectedTomb, 'spit')} className="flex-1 py-2 rounded-xl bg-purple-500/20 hover:bg-purple-500/35 text-purple-200 text-xs font-semibold cursor-pointer">
              {t.spitBtn} ({selectedTomb.spits})
            </button>
          </div>
        </ModalShell>
      )}

      {/* ==================== 共创城市地块建造 / 打卡 / 升级弹窗 ==================== */}
      {selectedPlotId && player.status === 'ALIVE' && (() => {
        const pd = CITY_PLOTS.find((p) => p.id === selectedPlotId);
        const built = cityPlots[selectedPlotId];
        const pj = built ? PLOT_PROJECTS.find((p) => p.id === built.projectId) : null;
        if (!pd) return null;
        return (
          <ModalShell
            title={pj ? `${pj.icon} ${trEntity(pj.id, lang, pj.name)} · Lv.${built.level}` : `🏗️ ${trEntity(pd.id, lang, pd.name)}`}
            subtitle={built ? `${built.ownerName} (${t.builtBy}) · ❤️ ${built.likes || 0}` : `${t.cash} ¥${fmt(player.cash)} · ${player.ap} AP · ${t.plotSubEmpty}`}
            onClose={() => setSelectedPlotId(null)}
            maxWidth="max-w-lg"
          >
            {!built ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {PLOT_PROJECTS.map((item) => (
                  <button
                    key={item.id}
                    onClick={() => handleBuildPlot(selectedPlotId, item.id)}
                    className="p-3.5 rounded-2xl bg-white/5 hover:bg-white/10 border border-white/10 text-left transition cursor-pointer"
                  >
                    <div className="flex items-center justify-between text-sm font-bold text-white">
                      <span>{item.icon} {trEntity(item.id, lang, item.name)}</span>
                      <span className="text-xs font-mono text-amber-300">¥{fmt(item.cost)}</span>
                    </div>
                    <div className="text-[11px] text-slate-400 mt-1">{trEntity(`${item.id}_desc`, lang, item.desc)}</div>
                    <div className="text-[11px] text-emerald-400 mt-1.5">{t.plotAnnual} +¥{fmt(item.income)} · 2 AP</div>
                  </button>
                ))}
              </div>
            ) : (
              <div className="space-y-4">
                <p className="text-xs text-slate-300 leading-relaxed">{pj ? trEntity(`${pj.id}_desc`, lang, pj.desc) : ''}</p>
                <div className="grid grid-cols-2 gap-2 text-center text-xs">
                  <div className="p-2.5 rounded-xl bg-white/5"><div className="text-slate-400">{t.plotLevel}</div><div className="font-mono font-bold text-white mt-0.5">Lv.{built.level} / 3</div></div>
                  <div className="p-2.5 rounded-xl bg-white/5"><div className="text-slate-400">{t.plotIncome}</div><div className="font-mono font-bold text-emerald-400 mt-0.5">¥{fmt((pj?.income || 0) * built.level)}</div></div>
                </div>
                <div className="flex gap-2">
                  <button
                    onClick={() => handleVisitPlot(selectedPlotId)}
                    className="flex-1 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold text-xs cursor-pointer"
                  >
                    {t.plotLikeBtn}
                  </button>
                  {built.level < 3 && (
                    <button
                      onClick={() => handleUpgradePlot(selectedPlotId)}
                      className="flex-1 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs cursor-pointer"
                    >
                      {t.plotUpgradeBtn} (¥{fmt(Math.floor((pj?.cost || 10000) * 0.8 * built.level))})
                    </button>
                  )}
                </div>
              </div>
            )}
          </ModalShell>
        );
      })()}

      {/* ==================== 在线玩家深度互动 & 私聊 & 跨世故人重逢对话框 ==================== */}
      {selectedRemote && player.status === 'ALIVE' && (() => {
        const rp = remotePeers[selectedRemote.id] || selectedRemote;
        const bond = soulAccount.bondedPeers?.[rp.id];
        const theirGen = rp.generation || 1;
        const isPastLifeReunion = bond && (soulAccount.generation > (bond.myGen || 1) || theirGen > (bond.theirGen || 1)) && bond.reunitedGen !== soulAccount.generation;
        const dmHistory = feedMessages.filter(
          (m) => (m.kind === 'dm' || m.kind === 'chat') && (m.sender === rp.name || (m.sender === profile.name && m.toName === rp.name))
        ).slice(-6);

        return (
          <ModalShell
            title={`${rp.flag || '🌐'} ${rp.name} · ${rp.age}${t.ageUnit} (${t.genPrefix}${theirGen}${t.genSuffix})`}
            subtitle={`${rp.aspiration || ''}${rp.bio ? ` · “${rp.bio}”` : ''}`}
            onClose={() => setSelectedRemote(null)}
            maxWidth="max-w-md"
          >
            <div className="space-y-3">
              {/* 跨世故人重逢彩蛋横幅 */}
              {isPastLifeReunion && (
                <div className="p-3 rounded-2xl bg-gradient-to-r from-purple-500/25 to-pink-500/20 border border-purple-400/50 space-y-2">
                  <div className="text-xs font-bold text-purple-200">{t.reunionTag}</div>
                  <p className="text-[11px] text-slate-200 leading-relaxed">{t.reunionSub}</p>
                  <button
                    onClick={() => handleReunionRemote(rp)}
                    className="w-full py-2 rounded-xl bg-purple-400 hover:bg-purple-300 text-slate-950 font-bold text-xs cursor-pointer"
                  >
                    {t.reunionBtn}
                  </button>
                </div>
              )}

              {/* 与该玩家的实时对话记录 */}
              <div className="p-3 rounded-2xl bg-slate-950/70 border border-white/10 space-y-1.5 max-h-36 overflow-y-auto text-xs">
                {dmHistory.length === 0 ? (
                  <div className="text-slate-500 text-center py-2">{t.dmInputPh}</div>
                ) : (
                  dmHistory.map((m) => (
                    <div key={m.id} className={m.sender === profile.name ? 'text-right text-sky-300' : 'text-left text-emerald-300'}>
                      <span className="font-semibold">{m.sender}: </span>
                      <span className="text-slate-100">{m.text}</span>
                    </div>
                  ))
                )}
              </div>

              {/* 私聊快捷输入框 */}
              <div className="flex gap-1.5">
                <input
                  value={dmInput}
                  onChange={(e) => setDmInput(e.target.value.slice(0, 32))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && dmInput.trim()) {
                      sayBubble(dmInput, '', rp.id, rp.name);
                      setDmInput('');
                    }
                  }}
                  placeholder={t.dmInputPh}
                  className="flex-1 px-3 py-2 rounded-xl bg-slate-950 border border-white/15 text-xs text-white focus:outline-none focus:border-sky-400"
                />
                <button
                  onClick={() => {
                    if (dmInput.trim()) {
                      sayBubble(dmInput, '', rp.id, rp.name);
                      setDmInput('');
                    }
                  }}
                  className="px-3 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold text-xs cursor-pointer"
                >
                  {t.dmSend}
                </button>
              </div>

              {/* 互动动作按钮组 */}
              <div className="grid grid-cols-2 gap-2 pt-1">
                <button
                  onClick={() => handleGreetRemote(rp)}
                  className="py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white font-semibold text-xs cursor-pointer"
                >
                  👋 {t.greet}
                </button>
                <button
                  onClick={() => handleGiftRemote(rp, 1000)}
                  className="py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs cursor-pointer"
                >
                  🎁 {t.gift}
                </button>
              </div>

              {!bond && (
                <button
                  onClick={() => handleBondRemote(rp)}
                  className="w-full py-2.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/35 border border-emerald-400/40 text-emerald-200 font-bold text-xs cursor-pointer"
                >
                  {t.partnerInvite}
                </button>
              )}
            </div>
          </ModalShell>
        );
      })()}

      {/* ==================== 首次入城 · 专属初始角色创建大厅 ==================== */}
      {needsOnboarding && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-md p-4">
          <div className="w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-3xl bg-slate-900/95 border border-white/15 shadow-2xl p-6 text-slate-100">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-white/10">
              <div>
                <h2 className="text-lg font-bold text-white">{t.createTitle}</h2>
                <p className="text-xs text-slate-400 mt-0.5">{t.createSub}</p>
              </div>
              <div className="flex gap-1">
                {LANGUAGES.map((l) => (
                  <button
                    key={l.code}
                    onClick={() => {
                      setLang(l.code);
                      const pool = RANDOM_NAMES[l.code] || RANDOM_NAMES.en;
                      setProfile((p) => ({ ...p, name: pool[Math.floor(Math.random() * pool.length)] }));
                    }}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-semibold cursor-pointer transition ${
                      lang === l.code ? 'bg-sky-500 text-slate-950' : 'bg-white/10 text-slate-300 hover:bg-white/20'
                    }`}
                  >
                    {l.flag} {l.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid md:grid-cols-5 gap-5 mt-5">
              {/* 左侧 3D Q版盲盒实时预览 */}
              <div className="md:col-span-2 flex flex-col items-center justify-between rounded-2xl bg-gradient-to-b from-amber-50/15 to-slate-950/80 border border-white/10 p-3">
                <AvatarShowcase
                  look={profile.look}
                  skinId={soulAccount.equippedSkin}
                  vfxId={soulAccount.equippedVfx}
                  halo={false}
                  className="w-full h-60"
                />
                <button
                  onClick={() => {
                    const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
                    const names = RANDOM_NAMES[lang] || RANDOM_NAMES.en;
                    setProfile((p) => ({
                      ...p,
                      name: pick(names),
                      look: {
                        skinTone: pick(SKIN_TONES),
                        hairColor: pick(HAIR_COLORS),
                        hairStyle: pick(HAIR_STYLES).id,
                        topColor: pick(TOP_COLORS),
                        accessory: pick(ACCESSORIES).id,
                      },
                    }));
                  }}
                  className="w-full mt-2 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-semibold text-white cursor-pointer transition"
                >
                  {t.randomBtn}
                </button>
              </div>

              {/* 右侧 昵称 / 外观 / 性格 / 愿望 */}
              <div className="md:col-span-3 space-y-4">
                <div>
                  <label className="text-xs text-slate-400 block mb-1">{t.citizenName}</label>
                  <div className="flex gap-2">
                    <input
                      value={profile.name}
                      onChange={(e) => setProfile((p) => ({ ...p, name: e.target.value.slice(0, 12) }))}
                      placeholder={t.namePlaceholder}
                      className="flex-1 px-3 py-2 rounded-xl bg-slate-950 border border-white/15 text-sm text-white focus:outline-none focus:border-sky-400"
                    />
                    <button
                      onClick={() => {
                        const names = RANDOM_NAMES[lang] || RANDOM_NAMES.en;
                        setProfile((p) => ({ ...p, name: names[Math.floor(Math.random() * names.length)] }));
                      }}
                      className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs cursor-pointer"
                      title={t.randomBtn}
                    >
                      🎲
                    </button>
                  </div>
                </div>

                {/* 肤色 / 发色 / 上衣 / 发型 / 配饰 */}
                <div className="p-3 rounded-2xl bg-white/5 border border-white/10 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] text-slate-400">{t.skinTone}</span>
                    <div className="flex gap-1.5">
                      {SKIN_TONES.map((c) => (
                        <button
                          key={c}
                          onClick={() => setProfile((p) => ({ ...p, look: { ...p.look, skinTone: c } }))}
                          className={`w-5 h-5 rounded-full border-2 cursor-pointer ${profile.look.skinTone === c ? 'border-white scale-110' : 'border-transparent'}`}
                          style={{ backgroundColor: c }}
                        />
                      ))}
                    </div>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] text-slate-400">{t.hairColor}</span>
                    <div className="flex gap-1.5">
                      {HAIR_COLORS.map((c) => (
                        <button
                          key={c}
                          onClick={() => setProfile((p) => ({ ...p, look: { ...p.look, hairColor: c } }))}
                          className={`w-4 h-4 rounded-full border-2 cursor-pointer ${profile.look.hairColor === c ? 'border-white scale-110' : 'border-transparent'}`}
                          style={{ backgroundColor: c }}
                        />
                      ))}
                    </div>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] text-slate-400">{t.topColor}</span>
                    <div className="flex gap-1.5">
                      {TOP_COLORS.map((c) => (
                        <button
                          key={c}
                          onClick={() => setProfile((p) => ({ ...p, look: { ...p.look, topColor: c } }))}
                          className={`w-4 h-4 rounded-full border-2 cursor-pointer ${(profile.look.topColor || '#0ea5e9') === c ? 'border-white scale-110' : 'border-transparent'}`}
                          style={{ backgroundColor: c }}
                        />
                      ))}
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-400 shrink-0">{t.hairStyle}</span>
                    <div className="flex flex-wrap justify-end gap-1">
                      {HAIR_STYLES.map((hs) => (
                        <button
                          key={hs.id}
                          onClick={() => setProfile((p) => ({ ...p, look: { ...p.look, hairStyle: hs.id } }))}
                          className={`px-2 py-0.5 rounded-lg text-[11px] cursor-pointer ${profile.look.hairStyle === hs.id ? 'bg-sky-500 text-slate-950 font-bold' : 'bg-white/10 text-slate-300'}`}
                        >
                          {trEntity(hs.id, lang, hs.name)}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-400 shrink-0">{t.accessory}</span>
                    <div className="flex flex-wrap justify-end gap-1">
                      {ACCESSORIES.map((ac) => (
                        <button
                          key={ac.id}
                          onClick={() => setProfile((p) => ({ ...p, look: { ...p.look, accessory: ac.id } }))}
                          className={`px-2 py-0.5 rounded-lg text-[11px] cursor-pointer ${(profile.look.accessory || 'none') === ac.id ? 'bg-amber-400 text-slate-950 font-bold' : 'bg-white/10 text-slate-300'}`}
                        >
                          {trEntity(ac.id, lang, ac.name)}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* 初始性格 (选2项) */}
                <div>
                  <div className="flex items-center justify-between text-xs mb-1.5">
                    <span className="text-slate-300 font-semibold">{t.personalityTitle}</span>
                    <span className="text-slate-400 text-[11px]">{profile.personalities.length}/2</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {PERSONALITY_CONFIG.map((p) => {
                      const active = profile.personalities.includes(p.id);
                      return (
                        <button
                          key={p.id}
                          onClick={() => {
                            setProfile((prev) => {
                              const has = prev.personalities.includes(p.id);
                              if (has) return { ...prev, personalities: prev.personalities.filter((id) => id !== p.id) };
                              if (prev.personalities.length >= 2) return { ...prev, personalities: [prev.personalities[1], p.id] };
                              return { ...prev, personalities: [...prev.personalities, p.id] };
                            });
                          }}
                          className={`px-2.5 py-1 rounded-xl text-[11px] border cursor-pointer transition ${
                            active ? 'bg-sky-500/25 border-sky-400 text-white font-semibold' : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
                          }`}
                        >
                          {p.icon} {trEntity(p.id, lang, p.name)}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* 初始人生愿望 */}
                <div>
                  <div className="text-xs text-slate-300 font-semibold mb-1.5">{t.pickAspiration}</div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                    {ASPIRATIONS_CONFIG.map((a) => (
                      <button
                        key={a.id}
                        onClick={() => setProfile((prev) => ({ ...prev, aspirationId: a.id }))}
                        className={`px-2 py-1.5 rounded-xl text-[11px] border cursor-pointer transition text-center ${
                          profile.aspirationId === a.id ? 'bg-amber-500/25 border-amber-400 text-white font-semibold' : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
                        }`}
                      >
                        {a.icon} {trEntity(a.id, lang, a.name)}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            <button
              onClick={() => {
                const finalName = profile.name.trim() || (RANDOM_NAMES[lang] || RANDOM_NAMES.en)[0];
                setProfile((p) => ({ ...p, name: finalName }));
                storage.save('dc_v2_onboarded', true);
                setNeedsOnboarding(false);
                pushToast(`🎉 ${t.welcomeToast}, ${finalName}!`, 'good');
              }}
              className="mt-5 w-full py-3 rounded-2xl bg-gradient-to-r from-sky-500 to-indigo-500 hover:from-sky-400 hover:to-indigo-400 text-white font-bold text-sm cursor-pointer shadow-lg transition"
            >
              {t.startCityLife}
            </button>
          </div>
        </div>
      )}

      {/* ==================== 轮回转生大厅 ==================== */}
      {player.status === 'DEAD' && (
        <SamsaraLobby
          player={player}
          soulAccount={soulAccount}
          eraDifficulty={activeEvent.eraDifficulty}
          lang={lang}
          onSubmit={handleReincarnate}
        />
      )}
    </div>
  );
}

// ============================================================================
// 10. 轮回转生大厅（极简版 · 全4语言同步）
// ============================================================================

function SamsaraLobby({ player, soulAccount, eraDifficulty, lang = 'zh', onSubmit }) {
  const t = I18N[lang] || I18N.zh;
  const MAX_CAP = 10;
  const [selectedTraits, setSelectedTraits] = useState(['T04', 'T20']);
  const [selectedHeirloom, setSelectedHeirloom] = useState(null);
  const [epitaph, setEpitaph] = useState(t.defaultEpitaph);

  const earnedKarma = useMemo(() => {
    if (player.age < 21) return 0;
    const score = (player.age - 18) * 4 + Math.floor(Math.log10(Math.max(1000, player.peakNetWorth)) * 15) + player.achievements.length * 20;
    return Math.floor(score * eraDifficulty);
  }, [player, eraDifficulty]);

  const usedCap = useMemo(() => {
    let c = selectedTraits.reduce((s, id) => s + (TRAITS_CONFIG.find((tr) => tr.id === id)?.cost || 0), 0);
    if (selectedHeirloom) {
      const h = HEIRLOOMS_CONFIG.find((x) => x.id === selectedHeirloom);
      const gen = soulAccount.heirloomGenerations[selectedHeirloom] || 1;
      if (h) c += h.baseCost * Math.pow(2, gen - 1);
    }
    return c;
  }, [selectedTraits, selectedHeirloom, soulAccount.heirloomGenerations]);

  const toggleTrait = (tr) => {
    if (selectedTraits.includes(tr.id)) {
      setSelectedTraits(selectedTraits.filter((id) => id !== tr.id));
    } else {
      const cursed = selectedTraits.filter((id) => (TRAITS_CONFIG.find((x) => x.id === id)?.cost || 0) < 0).length;
      if (tr.cost < 0 && cursed >= 2) return;
      setSelectedTraits([...selectedTraits, tr.id]);
    }
  };

  return (
    <ModalShell
      title={`${t.genPrefix}${soulAccount.generation}${t.samsaraEnd} · ${t.diedAt} ${player.age}${t.ageUnit}`}
      subtitle={`${t.samsaraKarma} +${earnedKarma} ${t.karma}`}
      onClose={() => {}}
      maxWidth="max-w-2xl"
    >
      <div className="space-y-5">
        <div>
          <div className="flex justify-between text-xs mb-2">
            <span className="font-semibold text-slate-300">{t.selectTraits}</span>
            <span className={`font-mono font-bold ${usedCap > MAX_CAP ? 'text-rose-400' : 'text-sky-300'}`}>{t.capacity} {usedCap} / {MAX_CAP}</span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-56 overflow-y-auto pr-1">
            {TRAITS_CONFIG.map((tr) => {
              const on = selectedTraits.includes(tr.id);
              return (
                <button
                  key={tr.id}
                  onClick={() => toggleTrait(tr)}
                  className={`p-2.5 rounded-2xl border text-left transition cursor-pointer ${on ? 'bg-sky-500/20 border-sky-400 text-white' : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'}`}
                >
                  <div className="flex justify-between text-xs font-bold">
                    <span>{trEntity(tr.id, lang, tr.name)}</span>
                    <span className={tr.cost < 0 ? 'text-emerald-400' : 'text-amber-300'}>{tr.cost > 0 ? `+${tr.cost}` : tr.cost}</span>
                  </div>
                  <div className="text-[10px] text-slate-400 mt-0.5 line-clamp-2">{trEntity(`${tr.id}_desc`, lang, tr.desc)}</div>
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <div className="text-xs font-semibold text-slate-300 mb-2">{t.selectHeirloom}</div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {HEIRLOOMS_CONFIG.map((h) => {
              const on = selectedHeirloom === h.id;
              const gen = soulAccount.heirloomGenerations[h.id] || 1;
              const cost = h.baseCost * Math.pow(2, gen - 1);
              return (
                <button
                  key={h.id}
                  onClick={() => setSelectedHeirloom(on ? null : h.id)}
                  className={`p-2.5 rounded-2xl border text-left transition cursor-pointer ${on ? 'bg-amber-500/20 border-amber-400 text-white' : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'}`}
                >
                  <div className="flex justify-between text-xs font-bold">
                    <span>{h.icon} {trEntity(h.id, lang, h.name)}</span>
                    <span className="text-amber-300">+{cost}</span>
                  </div>
                  <div className="text-[10px] text-slate-400 mt-0.5">{trEntity(`${h.id}_desc`, lang, h.desc)}</div>
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <label className="text-xs text-slate-400 block mb-1">{t.epitaphLabel}</label>
          <input
            value={epitaph}
            onChange={(e) => setEpitaph(e.target.value.slice(0, 40))}
            className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-white/15 text-xs text-white"
          />
        </div>

        <button
          disabled={usedCap > MAX_CAP}
          onClick={() => onSubmit({ selectedTraits, selectedHeirloom, epitaph, earnedKarma })}
          className="w-full py-3 rounded-2xl bg-sky-500 hover:bg-sky-400 disabled:bg-white/10 disabled:text-slate-500 text-slate-950 font-bold text-sm cursor-pointer"
        >
          {usedCap > MAX_CAP ? t.overCap : `${t.startNextLife} (${t.genPrefix}${soulAccount.generation + 1}${t.genSuffix})`}
        </button>
      </div>
    </ModalShell>
  );
}
