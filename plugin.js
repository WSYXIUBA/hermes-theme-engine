import { host, Button, Input, Switch, Textarea, Tip, Badge, SegmentedControl, PALETTE_AREA, ROUTES_AREA, SIDEBAR_NAV_AREA } from '@hermes/plugin-sdk'
import { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { jsx, jsxs } from 'react/jsx-runtime'

// ═══════════════════════════════════════════════════════════════
//  主题引擎 v3.6 — 全面重构
//  · 壁纸持久化：文件本体存 IndexedDB，重启 / 切页 / 重载自动恢复
//  · 分区映射修正：应用根容器锁透明；设置/看板整页背景归「设置界面」层
//  · 兜底扫描：视口内大块不透明背景自动透明化，切到设置/看板等页面不再丢壁纸
//  · 玻璃双模式：全局（一套参数）/ 独立（9 分区）；覆盖全部高优先级 + !important
//  · 文字对比度向纯黑/纯白插值；背景媒体自动识别图片/视频
// ═══════════════════════════════════════════════════════════════

const VERSION = 'v4.0.0'
const ID = 'theme-engine'

// ── 分层定义 ──
// 双通道，同一份参数：
//   classic 通道  v0.23 及更早的壳：--ui-* / --dt-* 变量 + bg-(--ui-*) 工具类 + data-slot
//   portal 通道   v1.0.0 起的 Redesign 壳：--portal-* token + .portal-* / data-page-surface 容器
//                 + 官方 artwork 层（--artwork-*，本身不透明，是壁纸被挡的主因）
// 选择器全部取自 1.0.0 源码（apps/desktop/src/app/redesign/*.css 与 portal-sidebar.css）。
const LAYERS = [
  { key: 'chat',     name: '对话区',   desc: '消息列表底色、舞台面纱与新建对话页',  base: '--ui-bg-chrome',
    vars: ['--ui-chat-surface-background'],
    classes: [],
    blur: ['.bg-\\(--ui-chat-surface-background\\)', '.bg-\\(--ui-editor-surface-background\\):not([data-tree-group] *)'],
    portal: {
      vars: ['--portal-surface-stage', '--portal-surface-stage-veil', '--portal-surface-stage-veil-conversation'],
      sels: ['[data-zone-body]'],
      blur: ['[data-te-stage]'] } },
  { key: 'sidebar',  name: '左侧栏',   desc: '会话列表、导航轨与页面导航列', base: '--ui-bg-sidebar',
    vars: ['--ui-sidebar-surface-background'],
    classes: [],
    blur: ['.bg-\\(--ui-sidebar-surface-background\\):not(aside)', '[data-slot=sidebar]', '[data-tree-group] .bg-\\(--ui-editor-surface-background\\)'],
    portal: {
      vars: ['--portal-sidebar-background', '--portal-sidebar-panel-background', '--portal-page-sidebar-background'],
      sels: ['.portal-sidebar', '[data-page-surface] .page-sidebar-panel', '[data-page-surface] [data-tour=\'overlay-nav\']', '[data-slot=\'global-nav\']'],
      blur: ['.portal-sidebar', '[data-page-surface] [data-tour=\'overlay-nav\']', '[data-slot=\'global-nav\']'] } },
  { key: 'rightbar', name: '右侧栏',   desc: '右侧文件树与资料面板', base: '--ui-bg-elevated',
    vars: [],
    classes: ['aside.bg-\\(--ui-sidebar-surface-background\\)'],
    blur: ['aside.bg-\\(--ui-sidebar-surface-background\\)', '[data-slot=profile-rail]'],
    portal: {
      vars: ['--ui-editor-surface-background'],
      sels: ['[data-pane-host]', '[data-tree-group] > [data-zone-body]'],
      blur: ['[data-pane-host]'] } },
  { key: 'composer', name: '输入区',   desc: '底部输入框与 HUD 玻璃带', base: '--ui-bg-elevated',
    vars: ['--dt-card'],
    classes: [],
    blur: ['[data-slot=composer-surface]', '[data-hud-glass]'],
    portal: {
      vars: ['--portal-composer-fill'],
      sels: ['[data-room-composer-surface]', '[data-portal-composer]', '[data-slot=\'composer-status-stack\'] > div', '[data-hud-shell]'],
      blur: ['[data-room-composer-surface]', '[data-portal-composer]', '[data-hud-glass]'] } },
  { key: 'bubble',   name: '消息气泡', desc: '对话气泡、卡片与各类小弹窗', base: '--ui-bg-elevated',
    vars: ['--ui-chat-bubble-background', '--ui-card', '--ui-widget-surface-background'],
    classes: ['.bg-\\(--ui-bg-elevated\\)'],
    blur: ['.bg-\\(--ui-chat-bubble-background\\)', '.bg-\\(--dt-user-bubble\\)', '.bg-\\(--ui-card\\)', '.bg-\\(--ui-widget-surface-background\\)', '.bg-\\(--ui-bg-elevated\\)'],
    portal: {
      vars: ['--portal-surface-card', '--ui-chat-bubble-background', '--portal-agent-card-fill'],
      sels: ['.portal-card', '[data-te-card]'],
      blur: ['.portal-card'] } },
  { key: 'settings', name: '设置界面', desc: '设置/连接/智能体等整页画布、卡片与侧栏', base: '--ui-bg-elevated',
    vars: [],
    classes: [],
    blur: ['[data-overlay-surface] .bg-\\(--ui-chat-surface-background\\)', '[data-overlay-surface] .bg-\\(--ui-sidebar-surface-background\\)'],
    portal: {
      vars: ['--portal-page-background', '--portal-settings-card', '--portal-surface-collection', '--portal-surface-canvas'],
      sels: ['[data-page-surface]', '[data-overlay-surface]'],
      blur: ['[data-page-surface]'] } },
  { key: 'terminal', name: '终端',     desc: '内嵌终端底色',           base: '--ui-bg-chrome',
    vars: ['--ui-terminal-surface-background'],
    classes: [],
    blur: ['.bg-\\(--ui-terminal-surface-background\\)'],
    portal: {
      vars: ['--ui-terminal-surface-background'],
      sels: ['.portal-terminal-surface', '[data-slot=\'terminal-surface\']'],
      blur: [] } },
  { key: 'dialog',   name: '对话框',   desc: '模态弹窗与时间线气泡',   base: '--ui-bg-elevated', slots: 'dialog',
    portal: { vars: ['--portal-surface-elevated'], sels: ['[data-slot=dialog-content]', '[role=dialog]'], blur: ['[data-slot=dialog-content]'] } },
  { key: 'pop',      name: '菜单浮层', desc: '右键菜单、下拉与选择器', base: '--ui-bg-elevated', slots: 'pop',
    portal: { vars: ['--portal-surface-floating'], sels: ['[data-slot=dropdown-menu-content]', '[data-slot=select-content]', '[data-slot=popover-content]'], blur: ['[data-slot=dropdown-menu-content]', '[data-slot=select-content]', '[data-slot=popover-content]'] } },
]
const LAYER_MAP = Object.fromEntries(LAYERS.map(l => [l.key, l]))

// 默认即「全透明」效果：壁纸纯净无磨砂（模糊默认 0），可读性靠遮罩、分区不透明度与文字加深
const BARE = { glassBlur: 0, glassSat: 1.25, globalAlpha: 8,
  alphas: { chat: 3, sidebar: 8, rightbar: 8, composer: 6, bubble: 15, settings: 12, terminal: 40, dialog: 28, pop: 25 } }

// 旧版分层键 → 新版
const LAYER_MIGRATE = { chat: 'chat', sidebar: 'sidebar', rightbar: 'rightbar', composer: 'composer',
  bubble: 'bubble', widget: 'settings', settings: 'settings', terminal: 'terminal', dialog: 'dialog', pop: 'pop' }

function layerDefaults(alphas) {
  const o = {}
  for (const l of LAYERS) o[l.key] = { on: true, alpha: alphas[l.key], blurOn: false, blur: 20 }
  return o
}

function defaults() {
  return {
    ver: 3.17,
    enabled: true,
    glassOn: true,
    // 背景
    bgOn: false, mediaPath: '', mediaName: '', mediaKind: 'video',
    mediaStore: false, mediaTransient: false,
    bgFit: 'cover', bgOpacity: 100, bgBlur: 0, bgColor: '',
    overlayMode: 'auto', overlayStrength: 0,
    pauseHidden: true,
    // 玻璃（默认全透明：模糊 0，壁纸不被磨砂）
    baseKeep: 8, layerMode: 'global', globalAlpha: BARE.globalAlpha,
    glassBlur: BARE.glassBlur, glassSat: BARE.glassSat,
    layers: layerDefaults(BARE.alphas),
    // 文字
    fontContrast: 0, fontHalo: 0,
    // 高级
    outline: false, customCSS: '',
  }
}

// ── 配置读写与迁移（v2 / v3.0+ → v3.3）──
// 恰好等于旧默认值的字段会升到新默认，用户主动改过的值原样保留；v3.3 不重映射。
function migrate(raw, keepOld) {
  const remap = (v, oldD, newD) => (!keepOld && v === oldD ? newD : v)
  const n = defaults()
  if (raw == null || typeof raw !== 'object') return n
  n.enabled = raw.enabled !== false
  n.glassOn = raw.glass !== undefined ? raw.glass !== false : raw.glassOn !== false
  n.bgOn = !!raw.bgOn
  n.mediaPath = /^blob:/i.test(raw.mediaPath || '') ? '' : String(raw.mediaPath || '')
  n.mediaName = raw.mediaName || (n.mediaPath ? n.mediaPath.split(/[\\/]/).pop() : '')
  n.mediaKind = n.mediaPath ? (sniffKind(n.mediaPath) || (raw.mediaKind === 'image' ? 'image' : 'video')) : (raw.mediaKind === 'image' ? 'image' : 'video')
  n.mediaStore = !!raw.mediaStore
  n.mediaTransient = false
  n.bgFit = raw.bgFit === 'contain' ? 'contain' : 'cover'
  n.bgOpacity = num(remap(raw.bgOpacity, 70, 100), 100, 5, 100)
  n.bgBlur = num(raw.bgBlur, 0, 0, 30)
  n.bgColor = raw.bgColor || ''
  n.overlayMode = ['auto', 'dark', 'light'].includes(raw.overlayMode) ? raw.overlayMode : 'auto'
  n.overlayStrength = num(remap(raw.overlayStrength !== undefined ? raw.overlayStrength : raw.globalOverlay, 10, 0), 0, 0, 70)
  n.pauseHidden = raw.pauseHidden !== false
  n.baseKeep = num(raw.baseKeep, 8, 0, 100)
  n.glassBlur = num(remap(remap(raw.glassBlur, 14, 10), 10, 0), 0, 0, 40)
  n.glassSat = num(raw.glassSat, 1.25, 0.6, 2)
  n.globalAlpha = num(raw.globalAlpha, 8, 0, 100)
  n.layerMode = raw.layerMode === 'custom' ? 'custom' : 'global'
  n.fontContrast = num(raw.fontContrast, 0, 0, 100)
  n.fontHalo = num(raw.fontHalo, 0, 0, 100)
  n.outline = !!raw.outline
  n.customCSS = raw.customCSS || ''

  if (raw.layers && typeof raw.layers === 'object') {
    let customized = false
    for (const oldKey of Object.keys(raw.layers)) {
      const key = LAYER_MIGRATE[oldKey]
      const s = raw.layers[oldKey]
      if (!key || !s || typeof s !== 'object' || !(key in n.layers)) continue
      n.layers[key] = {
        on: s.on !== false,
        alpha: num(s.alpha, n.layers[key].alpha, 0, 100),
        blurOn: !!s.blurOn,
        blur: num(s.blur, 20, 0, 40),
      }
    }
    // 任何分区与默认不同、或动过独立模糊 → 自动进入独立模式，保留用户成果
    for (const key of Object.keys(n.layers)) {
      const s = n.layers[key], d = layerDefaults(BARE.alphas)[key]
      if (s.blurOn || !s.on || s.alpha !== d.alpha) customized = true
    }
    if (customized) n.layerMode = 'custom'
  } else if (raw.dialogGlass === false) {
    n.layers.dialog.on = false; n.layers.pop.on = false; n.layerMode = 'custom'
  }
  return n
}
function num(v, d, min, max) { const x = Number(v); return Number.isFinite(x) ? Math.min(max, Math.max(min, x)) : d }

function normalize(raw) {
  if (raw == null || typeof raw !== 'object') return migrate(raw)
  return migrate(raw, raw.ver === 3.17)
}

function loadConfig(ctx) {
  try {
    const raw0 = ctx.storage.get('config', null)
    let raw = raw0
    if (typeof raw === 'string') { try { raw = JSON.parse(raw) } catch { raw = null } }
    if (raw && typeof raw === 'object') {
      const n = normalize(raw)
      return n
    }
  } catch (e) {
  }
  return defaults()
}
function saveConfig(ctx, cfg) {
  try { ctx.storage.set('config', JSON.stringify(cfg)) } catch {}
}

// ── 环境与媒体工具 ──
function detectDark(mode) {
  if (mode === 'dark') return true
  if (mode === 'light') return false
  return document.documentElement.classList.contains('dark')
    || document.body.classList.contains('dark')
    || window.matchMedia('(prefers-color-scheme: dark)').matches
}

function sniffKind(pathOrUrl, mime) {
  if (mime) {
    if (mime.startsWith('video/')) return 'video'
    if (mime.startsWith('image/')) return 'image'
  }
  const clean = String(pathOrUrl || '').split('?')[0]
  if (/\.(mp4|webm|mov|mkv|m4v|avi)$/i.test(clean)) return 'video'
  if (/\.(jpe?g|png|webp|gif|bmp|avif|svg)$/i.test(clean)) return 'image'
  return null
}

// 本地路径 → file:// URL；已含 % 视为已编码，避免二次编码
function toFileUrl(p) {
  const s = String(p || '').trim()
  if (!s) return ''
  if (/^(https?|blob|data):/i.test(s)) return s
  const norm = s.replace(/\\/g, '/')
  const enc = norm.includes('%') ? norm : encodeURI(norm)
  if (/^[a-zA-Z]:\//.test(norm)) return 'file:///' + enc
  if (norm.startsWith('//')) return 'file:' + enc
  return 'file://' + (norm.startsWith('/') ? '' : '/') + enc
}

// ═══════════════════════════════════════════════════════════════
//  运行时：样式注入 / 背景媒体层
// ═══════════════════════════════════════════════════════════════
let styleEl = null, mediaWrap = null, curMedia = null, overlayEl = null, baseEl = null
let objectUrl = null, curCfg = null, errNotified = false

// 底衬：1.0.0 的 portal 壳把 window 底色画在 body 上，我们把它归零后，透出来的是 Electron
// 窗口自己的白底（不是壁纸）。所以壁纸层下面先垫一层主题底色，任何「全透」容器背后都是主题色。
function ensureBase() {
  if (baseEl && baseEl.isConnected) return baseEl
  baseEl = document.createElement('div')
  baseEl.id = 'te-base'
  baseEl.style.cssText = 'position:fixed;inset:0;z-index:-2147483640;pointer-events:none;'
  ;(document.body.firstChild ? document.body.insertBefore(baseEl, document.body.firstChild) : document.body.appendChild(baseEl))
  return baseEl
}

function ensureStyle() {
  if (!styleEl) {
    styleEl = document.createElement('style')
    styleEl.id = 'te-css'
    document.head.appendChild(styleEl)
  }
  return styleEl
}

function reportMediaError(detail) {
  window.dispatchEvent(new CustomEvent('te-media-error', { detail }))
  if (mediaWrap && !(curCfg && curCfg.bgColor)) mediaWrap.style.background = '#0d1117'
  if (!errNotified) {
    errNotified = true
    try { host.notify({ kind: 'error', message: `背景媒体加载失败：${detail}` }) } catch {}
  }
}

function destroyMedia() {
  if (curMedia) {
    if (curMedia.tagName === 'VIDEO') { try { curMedia.pause() } catch {} }
    curMedia.remove(); curMedia = null
  }
  if (mediaWrap) { mediaWrap.remove(); mediaWrap = null }
  if (overlayEl) { overlayEl.remove(); overlayEl = null }
}

// guessed：类型是猜的（扩展名识别不出）时，加载失败自动换另一类重试一次
function setMedia(kind, src, guessed) {
  const wrap = mediaWrap
  if (!wrap || !src) return
  if (curMedia && curMedia.dataset.kind !== kind) {
    if (curMedia.tagName === 'VIDEO') { try { curMedia.pause() } catch {} }
    curMedia.remove(); curMedia = null
  }
  if (!curMedia) {
    curMedia = document.createElement(kind === 'video' ? 'video' : 'img')
    curMedia.dataset.kind = kind
    curMedia.dataset.guessed = guessed ? '1' : '0'
    if (kind === 'video') {
      const v = curMedia
      v.autoplay = true; v.loop = true; v.muted = true; v.playsInline = true
      v.addEventListener('loadeddata', () => {
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { try { v.pause() } catch {} }
      })
    }
    curMedia.addEventListener('error', () => {
      if (curMedia && curMedia.dataset.guessed === '1') {
        // 猜错了类型：换成另一类重建后再试一次
        const alt = curMedia.dataset.kind === 'video' ? 'image' : 'video'
        const keep = curMedia.getAttribute('src')
        curMedia.remove(); curMedia = null
        setMedia(alt, keep, false)
        return
      }
      reportMediaError(kind === 'video'
        ? '无法播放视频（路径无效或格式不受支持）'
        : '无法加载图片（路径无效或格式不受支持）')
    })
    curMedia.style.cssText = 'width:100%;height:100%;display:block;'
    wrap.appendChild(curMedia)
  }
  // 每次都同步填充方式，修复切换后已存在元素不更新的问题
  curMedia.style.objectFit = curCfg && curCfg.bgFit === 'contain' ? 'contain' : 'cover'
  if (curMedia.getAttribute('src') !== src) {
    curMedia.setAttribute('src', src)
    errNotified = false
    if (kind === 'video') { try { curMedia.play().catch(() => {}) } catch {} }
  }
}

// ── 分区高亮：选中某分区时，对应区域闪蓝框，直观展示该层管哪里 ──
let flashEl = null, flashTimer = 0
function flashLayer(key) {
  const l = LAYER_MAP[key]
  if (!l) return
  const sels = [...(l.blur || [])]
  if (key === 'dialog') sels.push('[data-slot=dialog-content]', '[role=dialog]')
  if (key === 'pop') sels.push('[data-slot=dropdown-menu-content]', '[data-slot=select-content]', '[data-slot=popover-content]')
  if (key === 'bubble') sels.push('[data-slot=aui_user-message-root]', '[data-slot=aui_assistant-message-root]', '.bg-\\(--dt-user-bubble\\)')
  if (key === 'settings') sels.push('[data-te-auto]', '[data-overlay-surface] .bg-\\(--ui-chat-surface-background\\)', '.bg-\\(--ui-bg-chrome\\)')
  if (!sels.length) return
  if (!flashEl) {
    flashEl = document.createElement('style')
    flashEl.id = 'te-flash'
    document.head.appendChild(flashEl)
  }
  flashEl.textContent = sels.join(',') + `{animation:te-flash-anim 1.6s ease-out 1!important;outline:2px solid #4ea1ff!important;outline-offset:-2px;}` +
    `@keyframes te-flash-anim{0%{box-shadow:0 0 0 5px rgba(78,161,255,.65)}100%{box-shadow:0 0 0 0 rgba(78,161,255,0)}}`
  clearTimeout(flashTimer)
  flashTimer = setTimeout(() => { if (flashEl) flashEl.textContent = '' }, 1700)
}

// ── 壁纸持久化：文件本体存 IndexedDB，跨重启恢复（blob: 地址重启必失效）──
function idb(ms) {
  return new Promise((res, rej) => {
    let settled = false
    const timer = setTimeout(() => { if (!settled) { settled = true; rej(new Error('idb-open-timeout')) } }, ms || 4000)
    let r
    try { r = indexedDB.open('theme-engine', 1) } catch (e) { clearTimeout(timer); rej(e); return }
    r.onupgradeneeded = () => { try { r.result.createObjectStore('kv') } catch {} }
    r.onsuccess = () => { if (settled) return; settled = true; clearTimeout(timer); res(r.result) }
    r.onerror = () => { if (settled) return; settled = true; clearTimeout(timer); rej(r.error) }
    r.onblocked = () => { if (settled) return; settled = true; clearTimeout(timer); rej(new Error('idb-blocked')) }
  })
}

// 探针：真做一次小写入，判断「存储可用」而不是「能打开」
async function probeIdb() {
  try {
    const db = await idb(3000)
    await new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error('idb-write-timeout')), 3000)
      const tx = db.transaction('kv', 'readwrite')
      tx.objectStore('kv').put(1, '__te_probe__')
      tx.oncomplete = () => { clearTimeout(t); res(true) }
      tx.onerror = () => { clearTimeout(t); rej(tx.error) }
      tx.onabort = () => { clearTimeout(t); rej(new Error('idb-abort')) }
    })
    return true
  } catch (e) {
    return false
  }
}

async function idbSet(k, v) {
  const db = await idb()
  return new Promise((res, rej) => {
    const t = db.transaction('kv', 'readwrite')
    t.objectStore('kv').put(v, k)
    t.oncomplete = () => res(true)
    t.onerror = () => rej(t.error)
  })
}
async function idbGet(k) {
  const db = await idb()
  return new Promise((res, rej) => {
    const t = db.transaction('kv', 'readonly')
    const q = t.objectStore('kv').get(k)
    q.onsuccess = () => res(q.result)
    q.onerror = () => rej(q.error)
  })
}
async function idbDel(k) {
  const db = await idb()
  return new Promise((res) => {
    const t = db.transaction('kv', 'readwrite')
    t.objectStore('kv').delete(k)
    t.oncomplete = () => res(true)
    t.onerror = () => res(false)
  })
}

// ── 兜底扫描：视口内 ≥72% 面积且背景接近不透明的大块元素自动透明化。
//    有些页面用内联样式或未知类画整页底色，选择器穷举不现实，这里按几何+透明度判定。
//    这些整页背景（软件设置、看板等）统一跟随「设置界面」分区。
let autoFlatEl = null, scanTimer = 0, scanTimer2 = 0, lastScan = 0, lastPageMode = null
function settingsStyleOf(cfg) {
  if (!cfg) return { alpha: 0, blur: 0 }
  if (cfg.layerMode === 'global') return { alpha: cfg.globalAlpha, blur: cfg.glassBlur }
  const s = cfg.layers && cfg.layers.settings
  if (!s || !s.on) return { alpha: 0, blur: 0 }
  return { alpha: s.alpha, blur: s.blurOn ? s.blur : cfg.glassBlur }
}
function bgAlpha(cs) {
  const v = cs.backgroundColor || ''
  if (v.startsWith('rgba(') || v.startsWith('color(srgb') || v.startsWith('oklch(') || v.startsWith('lab(')) {
    const m = v.match(/\/\s*([\d.]+)%?\s*\)?$/) || v.match(/,\s*([\d.]+)\s*\)$/)
    if (m) { const a = parseFloat(m[1]); return m[1].includes('%') && a > 1 ? a / 100 : a }
    return 1
  }
  if (v.startsWith('rgb(')) return 1
  return 0 // 其他颜色空间按不透明处理不了，跳过
}
function scanFlatSurfaces() {
  lastScan = Date.now()
  // 页面路由感知（可见性为主、hash 兜底）：聊天页 = 输入框可见。
  // 设置等页面把聊天 DOM 藏在底下而不卸载，querySelector 会匹配隐藏元素，必须用可见性判定；
  // hash 白名单不可靠（应用实际聊天路由格式未知），仅作辅助
  const h = location.hash || ''
  const chatHash = h === '' || h === '#' || h === '#/'
  const vis = el => !!(el && el.getClientRects().length > 0)
  // v1.0.0 壳：整页路由渲染在 [data-page-surface]（浮层再加 [data-overlay-surface]），
  // 输入区改用 [data-room-composer-surface] / [data-portal-composer]；旧选择器保留兜底
  const visComposer = vis(document.querySelector('[data-room-composer-surface]'))
    || vis(document.querySelector('[data-portal-composer]'))
    || vis(document.querySelector('[data-slot=composer-root]'))
    || vis(document.querySelector('[data-slot=composer-rich-input]'))
  const visViewport = vis(document.querySelector('[data-slot=aui_thread-viewport]'))
  const visPage = vis(document.querySelector('[data-page-surface]')) || vis(document.querySelector('[data-overlay-surface]'))
  const onChat = !visPage && (visComposer || (chatHash && visViewport))
  if (lastPageMode === null || lastPageMode !== onChat) {
    lastPageMode = onChat
    try { console.log('[te] 页面判定:', onChat ? '聊天页' : '非聊天页', 'hash:', h || '(空)') } catch {}
  }
  if (onChat) document.documentElement.removeAttribute('data-te-page')
  else document.documentElement.setAttribute('data-te-page', '')

  const root = document.documentElement
  const active = curCfg && curCfg.enabled && root.hasAttribute('data-te-glass')
  if (!active) { if (autoFlatEl) autoFlatEl.textContent = ''; return }
  const vw = window.innerWidth, vh = window.innerHeight
  const need = vw * vh * 0.40
  const skipSel = 'video,img,canvas,iframe,svg,embed,object,.xterm,[data-te-flat-skip]'
  const cands = []
  // 已标记过的元素无条件保留：它们已经被我们改成半透明，按「不透明」判据会自我判死，
  // 导致下一次扫描清空兜底样式、页面闪回不透明。
  document.querySelectorAll('[data-te-auto]').forEach(el => {
    if (!el.isConnected) { el.removeAttribute('data-te-auto'); return }
    // 页面切走后这些块会隐藏/缩小，标记随之失效，不至于把别处的元素留在透明列表里
    const rr = el.getBoundingClientRect()
    if (rr.width * rr.height < need * 0.5) { el.removeAttribute('data-te-auto'); return }
    cands.push(el)
  })
  let seen = 0
  for (const el of document.body.querySelectorAll('*')) {
    if (seen > 1200) break
    seen++
    if (el.id === 'te-bg' || el.id === 'te-overlay' || el.id === 'te-flash') continue
    if (el.closest('#te-bg,#te-overlay')) continue
    if (el.matches(skipSel)) continue
    if (el.hasAttribute('data-te-auto')) continue
    const r = el.getBoundingClientRect()
    if (r.width * r.height < need) continue
    const cs = getComputedStyle(el)
    // 背景接近不透明，或用背景图/渐变画的（设置页整页大底是渐变画的，backgroundColor 查不到）
    if (bgAlpha(cs) < 0.85 && cs.backgroundImage === 'none') continue
    cands.push(el)
    if (cands.length >= 24) break
  }
  if (!cands.length) { if (autoFlatEl) autoFlatEl.textContent = ''; recordReport(); return }
  if (!autoFlatEl) { autoFlatEl = document.createElement('style'); autoFlatEl.id = 'te-auto-flat'; document.head.appendChild(autoFlatEl) }
  const st = settingsStyleOf(curCfg)
  // 色基用纯黑/纯白（宿主新壳的配方），不用 --ui-bg-elevated：1.0.0 里它不再是页面底色
  const flatBase = document.documentElement.hasAttribute('data-te-dark') ? '#000' : '#fff'
  const mix = `color-mix(in srgb, ${flatBase} ${st.alpha}%, transparent)`
  const bf = st.blur > 0
    ? `-webkit-backdrop-filter:blur(${st.blur}px)!important;backdrop-filter:blur(${st.blur}px)!important;` : ''
  // background 简写连背景图/渐变一起替换；双属性选择器保证压过应用侧任何同类规则
  const rules = cands.map((el, i) => {
    el.setAttribute('data-te-auto', String(i))
    return `:root[data-te-glass][data-te-v] [data-te-auto="${i}"]{background:${mix}!important;${bf}}`
  })
  autoFlatEl.textContent = rules.join('\n')
  recordReport()
}
function pageModeNow() {
  const vis = el => !!(el && el.getClientRects().length > 0)
  const h = location.hash || ''
  const chatHash = h === '' || h === '#' || h === '#/'
  const visComposer = vis(document.querySelector('[data-room-composer-surface]'))
    || vis(document.querySelector('[data-portal-composer]'))
    || vis(document.querySelector('[data-slot=composer-root]'))
    || vis(document.querySelector('[data-slot=composer-rich-input]'))
  const visViewport = vis(document.querySelector('[data-slot=aui_thread-viewport]'))
  const visPage = vis(document.querySelector('[data-page-surface]')) || vis(document.querySelector('[data-overlay-surface]'))
  return !visPage && (visComposer || (chatHash && visViewport))
}
function runScan() {
  if (Date.now() - lastScan < 800) { scheduleScan(900); return }
  const go = () => { try { scanFlatSurfaces() } catch {} }
  if (typeof requestIdleCallback === 'function') {
    try { requestIdleCallback(go, { timeout: 900 }); return } catch {}
  }
  go()
}
function scheduleScan(delay) {
  clearTimeout(scanTimer)
  scanTimer = setTimeout(runScan, delay || 650)
}
// 页面形态变化时扫两次：立即一次抢在页面首帧，1s 后再补一次兜住晚挂载的整页底色
function bumpScan() {
  scheduleScan(80)
  clearTimeout(scanTimer2)
  scanTimer2 = setTimeout(runScan, 1000)
}
function startScanLoop() {
  if (teScanStarted) return
  teScanStarted = true
  ownListener(window, 'resize', () => scheduleScan(500))
  ownListener(window, 'hashchange', bumpScan)
  ownListener(window, 'popstate', bumpScan)
  ownListener(document, 'visibilitychange', onVisibilityChange)
  // 路由形态靠低频探针发现；不再监听 body 的 childList（流式输出会持续触发全量扫描）
  ownTimer(() => {
    try {
      if (!curCfg || !curCfg.enabled) return
      const on = pageModeNow()
      if (lastPageMode !== on) { lastPageMode = on; bumpScan() }
    } catch {}
  }, 1200)
  bumpScan()
}

// ── 界面结构快照（排查用）：列出当前页面所有可见的带背景大元素，
//    标注尺寸、背景色、命中了哪些分区选择器。每次页面切换自动记录，
//    在主题引擎设置页一键复制，不依赖命令面板 ──
let lastReport = '', lastReportHash = null
function buildStructureReport() {
  const vw = window.innerWidth, vh = window.innerHeight
  const known = []
  for (const l of LAYERS) {
    for (const s of l.blur || []) known.push([s, l.name])
    for (const s of l.classes || []) known.push([s, l.name])
  }
  known.push(['[data-slot=dialog-content]', '对话框'], ['[role=dialog]', '对话框'])
  known.push(['[data-slot=dropdown-menu-content]', '菜单浮层'], ['[data-slot=select-content]', '菜单浮层'], ['[data-slot=popover-content]', '菜单浮层'])
  const lines = []
  lines.push(`# 页面 ${location.hash || '(主页)'} ${new Date().toLocaleTimeString()} 视口 ${vw}x${vh} glass=${document.documentElement.hasAttribute('data-te-glass')}`)
  lines.push(`# 配置: mode=${curCfg ? curCfg.layerMode : '?'} globalAlpha=${curCfg ? curCfg.globalAlpha : '?'} glassBlur=${curCfg ? curCfg.glassBlur : '?'}`)
  let count = 0
  for (const el of document.body.querySelectorAll('*')) {
    if (count >= 140) { lines.push('... (超过140条截断)'); break }
    if (el.id === 'te-bg' || el.id === 'te-overlay') continue
    const cs = getComputedStyle(el)
    const bg = cs.backgroundColor
    const r = el.getBoundingClientRect()
    if (r.width < 8 || r.height < 8) continue
    const areaPct = Math.round(r.width * r.height / (vw * vh) * 100)
    const hasBg = (bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') || cs.backgroundImage !== 'none'
    const isBig = areaPct >= 15
    if (!hasBg && !isBig) continue
    if (cs.display === 'none' || cs.visibility === 'hidden') continue
    const hits = []
    for (const [sel, name] of known) {
      try { if (el.matches(sel)) hits.push(name) } catch {}
    }
    if (el.hasAttribute('data-te-auto')) hits.push('兜底#' + el.getAttribute('data-te-auto'))
    const hops = []
    let n = el
    for (let i = 0; i < 4 && n && n !== document.body; i++) {
      let s = n.tagName.toLowerCase()
      if (n.id) s += '#' + n.id
      const slot = n.getAttribute && n.getAttribute('data-slot')
      if (slot) s += '[' + slot + ']'
      const cls = (n.className && typeof n.className === 'string') ? n.className.trim().split(/\s+/).slice(0, 3).join('.') : ''
      if (cls) s += '.' + cls
      hops.unshift(s)
      n = n.parentElement
    }
    lines.push(`${areaPct}% | ${Math.round(r.width)}x${Math.round(r.height)} | bg=${bg} img=${cs.backgroundImage === 'none' ? 0 : 1} | 命中=[${hits.join(',') || '-'}] | ${hops.join(' < ')}`)
    count++
  }
  return lines.join('\n')
}
function recordReport() {
  const h = location.hash || '(主页)'
  if (h === lastReportHash) return
  lastReportHash = h
  try { lastReport = buildStructureReport() } catch {}
}
function dumpStructure() {
  const text = lastReportHash === (location.hash || '(主页)') && lastReport ? lastReport : buildStructureReport()
  try { console.log(text) } catch {}
  const done = ok => {
    try { host.notify({ kind: ok ? 'success' : 'info', message: ok ? `结构快照已复制（${text.split('\n').length} 行），粘贴给开发者即可` : '复制失败，快照已打印到控制台' }) } catch {}
  }
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(() => done(true), () => done(false)).catch(() => done(false))
  } else done(false)
  return text
}

function apply(cfg, dark) {
  const st = ensureStyle()
  curCfg = cfg

  if (!cfg.enabled) {
    st.textContent = ''
    for (const a of ['data-hermes-glass', 'data-hermes-glass-on', 'data-te-glass', 'data-te-v', 'data-te-dark', 'data-te-page', 'data-te-outline'])
      document.documentElement.removeAttribute(a)
    destroyMedia()
    return
  }

  // 玻璃只在有壁纸时有意义：无壁纸时保持应用原生外观，避免界面不可读
  const hasBg = cfg.bgOn && (!!cfg.mediaPath || !!cfg.mediaStore)
  const effGlass = hasBg && cfg.glassOn
  if (effGlass) {
    document.documentElement.setAttribute('data-hermes-glass', '')
    document.documentElement.setAttribute('data-hermes-glass-on', '')
    document.documentElement.setAttribute('data-te-glass', '')
    document.documentElement.setAttribute('data-te-v', '')
    if (dark) document.documentElement.setAttribute('data-te-dark', '')
    else document.documentElement.removeAttribute('data-te-dark')
  } else {
    for (const a of ['data-hermes-glass', 'data-hermes-glass-on', 'data-te-glass', 'data-te-v'])
      document.documentElement.removeAttribute(a)
  }

  // ── 底衬（portal 壳）：主题色垫在壁纸层下面，避免透出 Electron 的白窗口底 ──
  const isPortal = document.documentElement.getAttribute('data-shell') === 'portal'
  if (effGlass && isPortal) {
    const b = ensureBase()
    b.style.display = ''
    b.style.background = 'var(--portal-skin-window, var(--theme-background-seed, #12121a))'
  } else if (baseEl) {
    baseEl.style.display = 'none'
  }

  // ── 背景媒体层 ──
  if (hasBg) {
    if (!mediaWrap) {
      mediaWrap = document.createElement('div')
      mediaWrap.id = 'te-bg'
      mediaWrap.style.cssText = 'position:fixed;z-index:-2147483000;pointer-events:none;overflow:hidden;'
      ;(document.body.firstChild ? document.body.insertBefore(mediaWrap, document.body.firstChild) : document.body.appendChild(mediaWrap))
    }
    mediaWrap.style.display = effGlass ? '' : 'none'
    mediaWrap.style.opacity = String(cfg.bgOpacity / 100)
    // 模糊时四边外扩，避免 blur 采样越界导致边缘发透明；饱和度直接作用于壁纸
    const m = cfg.bgBlur > 0 ? Math.min(60, cfg.bgBlur * 2) : 0
    mediaWrap.style.inset = m > 0 ? `${-m}px` : '0'
    mediaWrap.style.filter =
      (cfg.bgBlur > 0 ? `blur(${cfg.bgBlur}px)` : '') +
      (cfg.glassSat !== 1 ? ` saturate(${cfg.glassSat})` : '') || 'none'
    // 只有用户主动设置兜底色才垫底，避免系统浅色把壁纸洗白
    mediaWrap.style.background = cfg.bgColor || 'transparent'
    if (cfg.mediaStore) {
      // 存档模式：壁纸文件存在 IndexedDB，用恢复出的 objectURL；恢复未完成时暂不挂媒体
      if (objectUrl) setMedia(cfg.mediaKind === 'image' ? 'image' : 'video', objectUrl, false)
    } else {
      const guessed = sniffKind(cfg.mediaPath) === null
      setMedia(cfg.mediaKind === 'image' ? 'image' : 'video', toFileUrl(cfg.mediaPath), guessed)
    }

    if (!overlayEl) {
      overlayEl = document.createElement('div')
      overlayEl.id = 'te-overlay'
      overlayEl.style.cssText = 'position:fixed;inset:0;z-index:-2147482000;pointer-events:none;'
      ;(document.body.firstChild ? document.body.insertBefore(overlayEl, document.body.firstChild) : document.body.appendChild(overlayEl))
    }
    overlayEl.style.display = effGlass && cfg.overlayStrength > 0 ? 'block' : 'none'
    const ovDark = cfg.overlayMode === 'auto' ? dark : cfg.overlayMode === 'dark'
    overlayEl.style.background = `rgba(${ovDark ? '0,0,0' : '255,255,255'},${cfg.overlayStrength / 100})`
  } else {
    if (mediaWrap) mediaWrap.style.display = 'none'
    if (overlayEl) overlayEl.style.display = 'none'
  }

  // ── 玻璃样式 ──
  const parts = []
  if (effGlass) {
    const satStr = cfg.glassSat !== 1 ? ` saturate(${cfg.glassSat})` : ''
    // 有壁纸时官方基底薄纱归零（浅色主题下发白的根源），无壁纸时保留轻微信号色
    const keep = cfg.bgOn && cfg.mediaPath ? 0 : cfg.baseKeep
    parts.push(`:root[data-te-glass][data-te-v]{--translucency-glass-keep:${keep}%!important;}`)

    // 分层变量覆盖：双属性选择器 + !important，压过应用重注入的同名规则
    // 全局模式：所有分区共用 globalAlpha / glassBlur；独立模式：各分区各自的值
    const alphaOf = k => {
      if (cfg.layerMode === 'global') return { on: true, alpha: cfg.globalAlpha, blur: cfg.glassBlur }
      const s = cfg.layers[k]
      if (!s || !s.on) return null
      return { on: true, alpha: s.alpha, blur: s.blurOn ? s.blur : cfg.glassBlur }
    }
    for (const l of LAYERS) {
      const a = alphaOf(l.key)
      if (!l.vars && !(l.classes && l.classes.length)) continue
      if (!a) continue
      const mix = `color-mix(in srgb, var(${l.base}) ${a.alpha}%, transparent)`
      const raisedMix = `color-mix(in srgb, var(${l.base}) ${Math.max(a.alpha, 30)}%, transparent)`
      const opaqueMix = `color-mix(in srgb, var(${l.base}) ${Math.max(a.alpha, 55)}%, transparent)`
      for (const v of l.vars || []) {
        parts.push(`:root[data-te-glass][data-te-v]{${v}:${mix}!important;}`)
        parts.push(`:root[data-te-glass][data-te-v] [data-glass-raised]{${v}:${raisedMix}!important;}`)
        parts.push(`:root[data-te-glass][data-te-v] [data-glass-opaque]{${v}:${opaqueMix}!important;}`)
      }
      // 页面级不透明背景工具类（软件设置、看板等整页底色）转为该分区的半透明色，
      // 否则这些页面会把壁纸整个盖住
      for (const c of l.classes || []) {
        parts.push(`:root[data-te-glass][data-te-v] ${c}{background-color:${mix}!important;}`)
      }
    }

    // 覆盖视图卡片（源码证实：软件设置/命令中心/代理/定时任务/档案/星图等全屏浮层
    // 都用 OverlayView 渲染，卡片背景类是 bg-(--ui-chat-surface-background)）——
    // 用更高优先级选择器整体划给「设置界面」层，对话区滑条不再染到这里
    {
      const so = settingsStyleOf(cfg)
      const soMix = `color-mix(in srgb, var(--ui-bg-elevated) ${so.alpha}%, transparent)`
      // 遮罩自带 backdrop-filter 会形成「背景采样根」，卡片的模糊只能采到遮罩内部、
      // 永远看不到壁纸（对话区没有这种祖先所以正常）。禁掉遮罩自身的，卡片模糊即可穿透
      parts.push(`:root[data-te-glass][data-te-v] [data-overlay-surface]{-webkit-backdrop-filter:none!important;backdrop-filter:none!important;}`)
      const soBf = so.blur > 0
        ? `-webkit-backdrop-filter:blur(${so.blur}px)${satStr}!important;backdrop-filter:blur(${so.blur}px)${satStr}!important;` : ''
      parts.push(`:root[data-te-glass][data-te-v] [data-overlay-surface] .bg-\\(--ui-chat-surface-background\\){background-color:${soMix}!important;${soBf}}`)
      parts.push(`:root[data-te-glass][data-te-v] [data-overlay-surface] .bg-\\(--ui-sidebar-surface-background\\){background-color:${soMix}!important;${soBf}}`)
      // 卡片内部的 raised 变量重设也同步为设置层的值，防止内部面板残留对话区颜色
      parts.push(`:root[data-te-glass][data-te-v] [data-overlay-surface] [data-glass-raised]{--ui-chat-surface-background:${soMix}!important;--ui-sidebar-surface-background:${soMix}!important;--ui-editor-surface-background:${soMix}!important;}`)
    }

    // 非聊天页面重定向：设置/看板等页面上残留的对话区消费者（变量、类）改跟「设置界面」层
    // （data-te-page 由扫描器按路由维护），对话区滑条不再染到这些页面
    {
      const st2 = settingsStyleOf(cfg)
      const sMix = `color-mix(in srgb, var(--ui-bg-elevated) ${st2.alpha}%, transparent)`
      for (const v of ['--ui-chat-surface-background']) {
        parts.push(`:root[data-te-glass][data-te-v][data-te-page]{${v}:${sMix}!important;}`)
        parts.push(`:root[data-te-glass][data-te-v][data-te-page] [data-glass-raised]{${v}:${sMix}!important;}`)
        parts.push(`:root[data-te-glass][data-te-v][data-te-page] [data-glass-opaque]{${v}:${sMix}!important;}`)
      }
      parts.push(`:root[data-te-glass][data-te-v][data-te-page] .bg-\\(--ui-chat-surface-background\\){background-color:${sMix}!important;}`)
      parts.push(`:root[data-te-glass][data-te-v][data-te-page] .bg-\\(--ui-bg-editor\\){background-color:${sMix}!important;}`)
      parts.push(`:root[data-te-glass][data-te-v][data-te-page] .bg-\\(--ui-bg-chrome\\){background-color:${sMix}!important;}`)
    }

    // 分层模糊
    for (const l of LAYERS) {
      const a = alphaOf(l.key)
      if (!l.blur || !a || !a.blur || a.blur <= 0) continue
      const sel = l.blur.map(s => `:root[data-te-glass][data-te-v] ${s}`).join(',')
      parts.push(`${sel}{-webkit-backdrop-filter:blur(${a.blur}px)${satStr}!important;backdrop-filter:blur(${a.blur}px)${satStr}!important;}`)
    }

    // ── portal 通道：v1.0.0 起的 Redesign 壳 ──
    // 新壳的背景不是一条 --ui-* 变量，而是宿主的 artwork 层：--artwork-paint = 面纱 + 装饰图 +
    // 画布底色，每个 painter 都用 background-attachment:fixed 自绘一层（源码明说不透明）。所以壁纸
    // 要透出来必须两步：先把装饰图 / 噪点纹理 / 画布底色归零，再把 --portal-* 各角色换成按分区
    // alpha 计算的半透明色；不靠 token 的容器（导航轨、页面画布、标题带）直接覆盖。
    // 色基取纯黑 / 纯白（宿主自己的配方是 black 85% + tint），不用 --ui-base —— 那是前景色，
    // 深色主题下是近白，做底会翻白。
    {
      const base = dark ? 'var(--portal-raw-black)' : 'var(--portal-raw-pure-white)'
      const mixOf = al => `color-mix(in srgb, ${base} ${al}%, transparent)`
      parts.push(':root[data-te-glass][data-te-v]{'
        + '--portal-surface-canvas:transparent!important;'
        + '--artwork-image:linear-gradient(transparent)!important;'
        + '--artwork-over:linear-gradient(transparent)!important;'
        + '--artwork-panel-noise:linear-gradient(transparent)!important;'
        + '--artwork-stage-noise:linear-gradient(transparent)!important;}')
      for (const l of LAYERS) {
        const a = alphaOf(l.key)
        if (!a || !l.portal) continue
        // 1.0.0 壳的窗口底色被我们归零、改由分区自己上色，v3 时代为「叠在宿主底色上」调的
        // 低不透明度在这里会显得全透（文字压在壁纸上）。这里做一次统一补偿：×2.5，下限 10%，
        // 上限 92%（浮层类保持实色感）。
        const boosted = Math.min(92, Math.max(10, Math.round(a.alpha * 2.5)))
        const mix = mixOf(boosted)
        for (const v of l.portal.vars || []) {
          parts.push(`:root[data-te-glass][data-te-v]{${v}:${mix}!important;}`)
        }
        for (const s of (l.portal.sels || [])) {
          parts.push(`:root[data-te-glass][data-te-v] ${s}{background:${mix}!important;}`)
        }
        if (a.blur > 0 && (l.portal.blur || []).length) {
          const sel = l.portal.blur.map(s => `:root[data-te-glass][data-te-v] ${s}`).join(',')
          parts.push(`${sel}{-webkit-backdrop-filter:blur(${a.blur}px)${satStr}!important;backdrop-filter:blur(${a.blur}px)${satStr}!important;}`)
        }
      }
      // 舞台面纱（宿主的 --artwork-veil）跟随对话区，比容器更透一档，否则对话页总是实底
      const ch = alphaOf('chat')
      if (ch) {
        const cb = Math.min(92, Math.max(10, Math.round(ch.alpha * 2.5)))
        parts.push(`:root[data-te-glass][data-te-v]{--artwork-veil:${mixOf(Math.max(3, Math.round(cb * 0.55)))}!important;}`)
      }
      // 页面画布、标题带、状态栏吃的是 canvas：显式透明，别让任何一层把它们重新涂实
      parts.push(':root[data-te-glass][data-te-v] [data-page-surface]{background:transparent!important;}')
      parts.push(':root[data-te-glass][data-te-v] :is([data-slot=\'page-toolbar\'], [data-slot=\'page-sticky-row\'], [data-slot=\'statusbar\'], [data-slot=\'page-tabs\']){background-color:transparent!important;}')
    }

    // 对话框 / 浮层：直接覆盖背景（宿主规则带 !important，需同级反制）
    const dlg = alphaOf('dialog')
    if (dlg) {
      const mix = `color-mix(in srgb, var(--ui-bg-elevated) ${dlg.alpha}%, transparent)`
      parts.push(`:root[data-te-glass][data-te-v] [data-slot=dialog-content],:root[data-te-glass][data-te-v] [role=dialog],:root[data-te-glass][data-te-v] [data-slot=thread-timeline-popover]{background:${mix}!important;${dlg.blur > 0 ? `-webkit-backdrop-filter:blur(${dlg.blur}px)${satStr}!important;backdrop-filter:blur(${dlg.blur}px)${satStr}!important;` : ''}}`)
      parts.push(`:root[data-te-glass][data-te-v] [data-slot=dialog-overlay]{background:rgba(0,0,0,0.18)!important;}`)
    }
    const pop = alphaOf('pop')
    if (pop) {
      const mix = `color-mix(in srgb, var(--ui-bg-elevated) ${pop.alpha}%, transparent)`
      parts.push(`:root[data-te-glass][data-te-v] [data-slot=dropdown-menu-content],:root[data-te-glass][data-te-v] [data-slot=select-content],:root[data-te-glass][data-te-v] [data-slot=popover-content]{background:${mix}!important;${pop.blur > 0 ? `-webkit-backdrop-filter:blur(${pop.blur}px)${satStr}!important;backdrop-filter:blur(${pop.blur}px)${satStr}!important;` : ''}}`)
    }

    // 输入区宿主规则使用 !important + --dt-card，双保险直接覆盖
    const comp = alphaOf('composer')
    if (comp) {
      const mix = `color-mix(in srgb, var(--ui-bg-elevated) ${comp.alpha}%, transparent)`
      parts.push(`:root[data-te-glass][data-te-v] [data-slot=composer-surface]{background:${mix}!important;}`)
    }

    // 文字可读性：纯 CSS 色阶（无运行时捕获，深浅切换瞬时正确、绝不串色）
    if (cfg.fontContrast > 0) {
      const p = cfg.fontContrast
      const defs = [
        ['--ui-text-primary',   '#16161a', '#ededf0', '#000000', '#ffffff'],
        ['--ui-text-secondary', '#3f3f46', '#c9c9d0', '#26262b', '#e8e8ec'],
        ['--ui-text-tertiary',  '#5c5c66', '#a8a8b2', '#45454d', '#c2c2ca'],
        ['--ui-text-quaternary','#82828c', '#8b8b96', '#6a6a73', '#9d9da6'],
      ]
      for (const [v, lb, db, le, de] of defs) {
        parts.push(`:root[data-te-glass][data-te-v]:not([data-te-dark]){${v}:color-mix(in srgb, ${lb}, ${le} ${p}%)!important;}`)
        parts.push(`:root[data-te-glass][data-te-v][data-te-dark]{${v}:color-mix(in srgb, ${db}, ${de} ${p}%)!important;}`)
      }
    }
    // 文字光晕：描边画在字形背后（paint-order），不改变字形粗细。
    // 浅色主题=深字+白晕，深色主题=浅字+黑晕——壁纸深浅混合区域两头都可读
    if (cfg.fontHalo > 0) {
      const ha = (cfg.fontHalo / 100 * 0.9).toFixed(2)
      const hw = (0.3 + cfg.fontHalo / 100 * 1.2).toFixed(2)
      parts.push(`:root[data-te-glass][data-te-v]:not([data-te-dark]) body{-webkit-text-stroke:${hw}px rgba(255,255,255,${ha});paint-order:stroke fill;}`)
      parts.push(`:root[data-te-glass][data-te-v][data-te-dark] body{-webkit-text-stroke:${hw}px rgba(0,0,0,${ha});paint-order:stroke fill;}`)
    }

    // html/body 兜底透明（background 简写 + 双属性，压过 body{background:var(--ui-chat-surface-background)} 等一切规则）；
    // 应用根容器（data-contrib-shell，bg-chrome 类的真正使用者）锁死透明，防止任何分区把整个应用染上底色
    parts.push(`:root[data-te-glass],:root[data-te-glass] body{background:transparent!important;}`)
    parts.push(`:root[data-te-glass][data-te-v] body{background:transparent!important;}`)
    parts.push(`:root[data-te-glass][data-te-v] [data-contrib-shell],:root[data-te-glass][data-te-v] [data-slot=sidebar-wrapper]{background:transparent!important;}`)
  }

  // 描边调试
  if (cfg.outline && effGlass) {
    document.documentElement.setAttribute('data-te-outline', '')
    parts.push(`:root[data-te-outline] [data-contrib-shell],:root[data-te-outline] [data-slot=sidebar],:root[data-te-outline] [data-slot=statusbar],:root[data-te-outline] [data-slot=profile-rail],:root[data-te-outline] [data-slot=aui_thread-viewport],:root[data-te-outline] [data-slot=composer-surface],:root[data-te-outline] [data-hud-glass],:root[data-te-outline] [data-slot=dialog-content],:root[data-te-outline] aside,:root[data-te-outline] header{outline:1px solid color-mix(in srgb, var(--ui-text-quaternary,#888) 45%,transparent);outline-offset:-1px;}`)
  } else {
    document.documentElement.removeAttribute('data-te-outline')
  }

  if (cfg.customCSS) parts.push(cfg.customCSS)
  st.textContent = parts.join('\n')
  const blurN = parts.filter(p => p.includes('backdrop-filter')).length
  try { console.log(`[te] 应用样式: ${parts.length} 条, 模糊规则 ${blurN} 条, mode=${cfg.layerMode}, glassBlur=${cfg.glassBlur}px`) } catch {}
  scheduleScan(400)
}

// ── 看门狗：应用切主题/重挂载可能卸掉我们注入的节点或摘掉我们的标记属性，自动恢复 ──
let watchdogTimer = 0, attrObs = null, attrReapplyTimer = 0
function effGlassOn(cfg) {
  return !!(cfg && cfg.enabled && cfg.glassOn && (cfg.bgOn && (cfg.mediaPath || cfg.mediaStore)))
}
function startWatchdog() {
  if (watchdogTimer) return
  watchdogTimer = ownTimer(() => {
    if (!curCfg || !curCfg.enabled) return
    const styleLost = styleEl && !styleEl.isConnected
    const mediaLost = mediaWrap && !mediaWrap.isConnected
    if (styleLost || mediaLost) {
      if (styleLost) { styleEl.remove && styleEl.remove(); styleEl = null }
      if (mediaLost) { mediaWrap = null; curMedia = null; overlayEl = null }
      try { apply(curCfg, detectDark()) } catch {}
    }
  }, 3000)
  // 属性哨兵：应用的 translucency store 会响应式地 toggleAttribute('data-hermes-glass'…)，
  // 顺带可能摘掉我们挂在 <html> 上的标记（切会话/开关浮层时触发）——被摘立即补回。
  // 只盯应用会动的那几个属性，避免自己写 data-te-* 把哨兵自己叫醒
  if (!attrObs) {
    attrObs = ownObserver(new MutationObserver(() => {
      if (!curCfg || !effGlassOn(curCfg)) return
      if (!document.documentElement.hasAttribute('data-te-glass')) {
        clearTimeout(attrReapplyTimer)
        attrReapplyTimer = setTimeout(() => {
          try {
            if (curCfg && effGlassOn(curCfg) && !document.documentElement.hasAttribute('data-te-glass')) {
              apply(curCfg, detectDark())
            }
          } catch {}
        }, 250)
      }
    }))
    attrObs.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-hermes-glass', 'data-hermes-glass-on'] })
  }
}

// ── 后台省电：窗口隐藏时暂停视频 ──
function onVisibilityChange() {
  if (curMedia && curMedia.tagName === 'VIDEO' && curCfg && curCfg.pauseHidden) {
    try { document.hidden ? curMedia.pause() : curMedia.play().catch(() => {}) } catch {}
  }
  if (!document.hidden) bumpScan()
}

// ═══════════════════════════════════════════════════════════════
//  设置页组件
// ═══════════════════════════════════════════════════════════════
const cx = (...a) => a.filter(Boolean).join(' ')

function Card({ title, extra, children }) {
  return jsxs('div', { className: 'rounded-xl border border-(--ui-border) bg-(--ui-card) px-4 py-1',
    children: [
      jsxs('div', { className: 'flex items-center justify-between py-2.5',
        children: [
          jsx('span', { className: 'text-[13px] font-semibold text-(--ui-text-primary)', children: title }),
          extra
        ] }),
      children
    ] })
}

function Row({ label, hint, value, children }) {
  return jsxs('div', { className: 'flex items-center justify-between gap-3 py-2 border-t border-(--ui-border) first:border-t-0',
    children: [
      jsxs('div', { className: 'min-w-0',
        children: [
          jsx('span', { className: 'text-sm text-(--ui-text-primary)', children: label }),
          hint && jsx('p', { className: 'text-[11px] text-(--ui-text-tertiary) mt-0.5', children: hint })
        ] }),
      jsxs('div', { className: 'flex items-center gap-3 shrink-0',
        children: [
          value !== undefined && jsx('span', { className: 'text-xs font-mono text-(--ui-text-secondary)', children: value }),
          children
        ] })
    ] })
}

function Slider({ label, value, min, max, step, suffix, disabled, onChange }) {
  return jsxs('div', { className: 'py-2 border-t border-(--ui-border) first:border-t-0',
    children: [
      jsxs('div', { className: 'flex justify-between mb-1',
        children: [
          jsx('span', { className: cx('text-sm', disabled ? 'text-(--ui-text-tertiary)' : 'text-(--ui-text-primary)'), children: label }),
          jsx('span', { className: 'text-xs font-mono text-(--ui-text-secondary)', children: value + (suffix || '') })
        ] }),
      jsx('input', { type: 'range', min, max, step, value, disabled,
        className: 'w-full accent-(--ui-primary)',
        onChange: e => onChange(Number(e.target.value)) })
    ] })
}

function Tabs({ tabs, active, onChange }) {
  return jsx('div', { className: 'grid grid-cols-3 gap-1 rounded-lg bg-(--ui-muted) p-1',
    children: tabs.map(t => jsx('button', {
      key: t.id, type: 'button', onClick: () => onChange(t.id),
      className: cx('py-1.5 text-xs font-medium rounded-md transition-colors',
        active === t.id ? 'bg-(--ui-card) text-(--ui-text-primary) shadow-sm' : 'text-(--ui-text-tertiary) hover:text-(--ui-text-primary)'),
      children: t.label })) })
}

function SettingsPage({ ctx }) {
  const [cfg, setCfg] = useState(defaults)
  const [dark, setDark] = useState(true)
  const [tab, setTab] = useState('bg')
  const [layer, setLayer] = useState('chat')
  const [savedFlash, setSavedFlash] = useState(false)
  const [mediaError, setMediaError] = useState('')
  const [confirmReset, setConfirmReset] = useState(false)
  const [importText, setImportText] = useState('')
  const fileRef = useRef(null)

  useEffect(() => { setCfg(loadConfig(ctx)); setDark(detectDark()) }, [ctx])
  useEffect(() => { apply(cfg, dark) }, [cfg, dark])

  // 深浅色跟随
  useEffect(() => {
    const obs = new MutationObserver(() => setDark(detectDark()))
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const on = () => setDark(detectDark())
    mq.addEventListener('change', on)
    return () => { obs.disconnect(); mq.removeEventListener('change', on) }
  }, [])

  // 媒体加载失败反馈
  useEffect(() => {
    const on = e => setMediaError(e.detail || '未知错误')
    window.addEventListener('te-media-error', on)
    return () => window.removeEventListener('te-media-error', on)
  }, [])

  useEffect(() => {
    if (!savedFlash) return
    const t = setTimeout(() => setSavedFlash(false), 1200)
    return () => clearTimeout(t)
  }, [savedFlash])
  useEffect(() => {
    if (!confirmReset) return
    const t = setTimeout(() => setConfirmReset(false), 3000)
    return () => clearTimeout(t)
  }, [confirmReset])

  const upd = useCallback((k, v) => {
    setCfg(p => { const n = { ...p, [k]: v }; saveConfig(ctx, n); return n })
    setSavedFlash(true)
  }, [ctx])

  const updLayer = useCallback((key, patch) => {
    setCfg(p => {
      const n = { ...p, layers: { ...p.layers, [key]: { ...p.layers[key], ...patch } } }
      saveConfig(ctx, n); return n
    })
    setSavedFlash(true)
  }, [ctx])

  const pickLayer = useCallback(key => {
    setLayer(key)
    flashLayer(key)
  }, [])

  const pickFile = useCallback(() => {
    if (!fileRef.current) {
      const inp = document.createElement('input')
      inp.type = 'file'
      inp.accept = 'image/*,video/mp4,video/webm,video/quicktime'
      inp.onchange = async e => {
        const f = e.target.files && e.target.files[0]
        if (!f) return
        const kind = sniffKind(f.name, f.type) || 'image'
        setMediaError('')
        // 文件本体存入 IndexedDB：重启 / 页面重载后自动恢复
        let stored = false
        try { await idbSet('wallpaper', { blob: f, name: f.name, kind }); stored = true } catch {}
        if (!stored) {
          // 写不进存档就什么都不改：保住当前正在用的壁纸
          try { console.error('[te] idbSet 失败：本次不做任何改动') } catch {}
          try { host.notify({ kind: 'error', message: '存档失败：IndexedDB 写不进去，已放弃本次操作（当前壁纸未改动）。请改用「选路径…」。' }) } catch {}
          return
        }
        if (objectUrl) { try { URL.revokeObjectURL(objectUrl) } catch {} }
        objectUrl = URL.createObjectURL(f)
        setCfg(p => {
          const n = {
            ...p,
            mediaPath: '', mediaName: f.name, mediaKind: kind,
            mediaStore: stored, mediaTransient: false, bgOn: true,
          }
          saveConfig(ctx, n); return n
        })
        setSavedFlash(true)
      }
      fileRef.current = inp
    }
    fileRef.current.click()
  }, [ctx])

  // 走宿主原生文件对话框，只记路径：不把视频本体塞进 IndexedDB（大视频会卡住/超时）
  const pickPath = useCallback(async () => {
    const pick = ctx.os && ctx.os.pickOpenPath
    if (!pick) { try { host.notify({ kind: 'info', message: '当前宿主不支持选路径，请用「选择文件」' }) } catch {} ; return }
    let pth = null
    try { pth = await pick({ title: '选择壁纸' }) } catch {}
    if (!pth) return
    if (objectUrl) { try { URL.revokeObjectURL(objectUrl) } catch {} ; objectUrl = null }
    setMediaError('')
    setCfg(p => {
      const n = { ...p, mediaPath: pth, mediaName: pth.split(/[\/]/).pop(), mediaKind: sniffKind(pth) || 'image', mediaStore: false, bgOn: true }
      saveConfig(ctx, n); return n
    })
    setSavedFlash(true)
  }, [ctx])

  const clearMedia = useCallback(() => {
    idbDel('wallpaper')
    if (objectUrl) { try { URL.revokeObjectURL(objectUrl) } catch {} ; objectUrl = null }
    setMediaError('')
    setCfg(p => {
      const n = { ...p, mediaPath: '', mediaName: '', mediaStore: false }
      saveConfig(ctx, n); return n
    })
    setSavedFlash(true)
  }, [ctx])

  const resetAll = useCallback(() => {
    if (!confirmReset) { setConfirmReset(true); return }
    setConfirmReset(false)
    const n = defaults()
    setCfg(n); saveConfig(ctx, n)
    try { host.notify({ kind: 'info', message: '已恢复全部默认设置' }) } catch {}
  }, [ctx, confirmReset])

  const exportCfg = useCallback(() => {
    try { navigator.clipboard.writeText(JSON.stringify(cfg, null, 2)) }
    catch {}
    try { host.notify({ kind: 'success', message: '配置已复制到剪贴板' }) } catch {}
  }, [cfg])

  const importCfg = useCallback(() => {
    try {
      const n = normalize(JSON.parse(importText))
      setCfg(n); saveConfig(ctx, n); setImportText('')
      try { host.notify({ kind: 'success', message: '配置已导入' }) } catch {}
    } catch {
      try { host.notify({ kind: 'error', message: '导入失败：不是有效的配置 JSON' }) } catch {}
    }
  }, [ctx, importText])

  const dis = !cfg.enabled
  const noBg = !cfg.bgOn || (!cfg.mediaPath && !cfg.mediaStore)
  const glassDis = dis || noBg || !cfg.glassOn
  const L = LAYER_MAP[layer]
  const Ls = cfg.layers[layer]
  const detected = cfg.mediaStore ? cfg.mediaKind : sniffKind(cfg.mediaPath)
  const kindLabel = (cfg.mediaStore ? !!cfg.mediaName : !!cfg.mediaPath)
    ? (detected === 'video' ? '视频' : detected === 'image' ? '图片' : '按图片处理') : ''
  const mediaLabel = (cfg.mediaPath ? String(cfg.mediaPath).split(/[\/]/).pop() : '') || (cfg.mediaName ? String(cfg.mediaName).split(/[\/]/).pop() : '') || '未设置'

  const statusChips = jsxs('div', { className: 'flex items-center gap-1.5',
    children: [
      jsx(Badge, { children: cfg.enabled ? (cfg.glassOn || cfg.bgOn ? '玻璃 开' : '玻璃 关') : '已停用' }),
      cfg.bgOn && (cfg.mediaPath || cfg.mediaStore) && jsx(Badge, { children: detected === 'image' ? '图片背景' : '视频背景' })
    ] })

  return jsxs('div', { className: 'mx-auto flex h-full max-w-md flex-col overflow-hidden',
    children: [
      // ── 头部 ──
      jsxs('div', { className: 'flex items-center gap-2 px-5 pt-4 pb-3 border-b border-(--ui-border)',
        children: [
          jsxs('div', { className: 'flex items-baseline gap-2 min-w-0',
            children: [
              jsx('span', { className: 'text-base font-semibold shrink-0', children: '主题引擎' }),
              jsx('span', { className: 'text-[10px] font-mono px-1.5 py-0.5 rounded bg-(--ui-muted) text-(--ui-text-tertiary) shrink-0', children: VERSION }),
              statusChips
            ] }),
          jsx('span', { className: 'flex-1' }),
          savedFlash && jsx('span', { className: 'text-[11px] text-(--ui-text-tertiary) shrink-0', children: '✓ 已保存' }),
          jsx(Switch, { checked: cfg.enabled, onCheckedChange: v => upd('enabled', v) })
        ] }),

      // ── 标签栏 ──
      jsx('div', { className: 'px-5 pt-3',
        children: jsx(Tabs, {
          tabs: [{ id: 'bg', label: '背景媒体' }, { id: 'glass', label: '玻璃效果' }, { id: 'adv', label: '高级' }],
          active: tab, onChange: setTab }) }),

      jsxs('div', { className: 'flex-1 overflow-y-auto px-5 py-3 flex flex-col gap-3',

        children: [
          dis && jsx('p', { className: 'text-xs text-center text-(--ui-text-tertiary) py-1', children: '主题引擎已停用，以下设置暂不生效' }),

          // ════════ 玻璃效果 ════════
          tab === 'glass' && jsxs('div', { className: 'flex flex-col gap-3',
            children: [
              noBg && jsx('p', { className: 'text-[11px] text-center text-(--ui-text-tertiary) bg-(--ui-muted) rounded-lg py-1.5', children: '请先在「背景媒体」设置壁纸，玻璃效果只在有壁纸时生效' }),

              jsx(Card, { title: '全局', extra: jsx(Switch, { checked: cfg.glassOn, onCheckedChange: v => upd('glassOn', v), disabled: dis || noBg }),
                children: jsxs('div', {
                  children: [
                    jsx(Row, { label: '调节模式', hint: cfg.layerMode === 'global' ? '一套参数应用到所有分区，省心' : '每个分区单独设置，效果更精细',
                      children: jsx(SegmentedControl, {
                        value: cfg.layerMode,
                        onChange: id => upd('layerMode', id),
                        options: [{ id: 'global', label: '全局' }, { id: 'custom', label: '独立' }] }) }),
                    cfg.layerMode === 'global' && jsx(Slider, { label: '界面不透明度', value: cfg.globalAlpha, min: 0, max: 100, step: 2, suffix: '%', disabled: glassDis,
                      onChange: v => upd('globalAlpha', v) }),
                    jsx(Slider, { label: '全局模糊强度', value: cfg.glassBlur, min: 0, max: 40, step: 1, suffix: 'px', disabled: glassDis,
                      onChange: v => upd('glassBlur', v) }),
                    jsx(Slider, { label: '色彩饱和', value: cfg.glassSat, min: 0.6, max: 2, step: 0.05, suffix: '×', disabled: glassDis,
                      onChange: v => upd('glassSat', v) }),
                    jsx('p', { className: 'text-[11px] text-(--ui-text-tertiary) pb-2.5 pt-1', children: '模糊作用于各分区的玻璃层；色彩饱和同时作用于壁纸和模糊层。壁纸发灰时可把模糊调到 0。' })
                  ] }) }),

              cfg.layerMode === 'custom' && jsx(Card, { title: '分区细调',
                children: jsxs('div', { className: 'pb-3 flex flex-col gap-2.5',
                  children: [
                    jsx('p', { className: 'text-[11px] text-(--ui-text-tertiary) pt-1.5', children: '点击分区名称，界面上对应区域会闪蓝框提示范围' }),
                    jsx('div', { className: 'flex flex-wrap gap-1.5',
                      children: LAYERS.map(l => jsx('button', {
                        key: l.key, type: 'button', onClick: () => pickLayer(l.key),
                        className: cx('px-2.5 h-7 text-xs rounded-full border transition-colors',
                          layer === l.key
                            ? 'bg-(--ui-primary) text-white border-(--ui-primary)'
                            : 'border-(--ui-border) text-(--ui-text-secondary) hover:text-(--ui-text-primary)'),
                        children: l.name })) }),
                    jsxs('div', { className: 'rounded-lg bg-(--ui-muted) px-3 py-1',
                      children: [
                        jsx(Row, { label: L.name, hint: L.desc,
                          children: jsx(Switch, { checked: Ls.on, onCheckedChange: v => updLayer(layer, { on: v }), disabled: glassDis }) }),
                        jsx(Slider, { label: '不透明度', value: Ls.alpha, min: 0, max: 100, step: 2, suffix: '%', disabled: glassDis || !Ls.on,
                          onChange: v => updLayer(layer, { alpha: v }) }),
                        jsx(Row, { label: '单独设置模糊', hint: '关闭时跟随全局模糊强度',
                          children: jsx(Switch, { checked: Ls.blurOn, onCheckedChange: v => updLayer(layer, { blurOn: v, ...(v ? { blur: cfg.glassBlur } : {}) }), disabled: glassDis || !Ls.on }) }),
                        Ls.blurOn && jsx(Slider, { label: '模糊', value: Ls.blur, min: 0, max: 40, step: 1, suffix: 'px', disabled: glassDis || !Ls.on,
                          onChange: v => updLayer(layer, { blur: v }) })
                      ] })
                  ] }) }),

              jsx(Card, { title: '文字可读性', extra: jsx(Tip, { label: '壁纸较亮或较花时，把文字颜色向纯黑/纯白加深' }),
                children: jsxs('div', { className: 'pb-2.5',
                  children: [
                    jsx(Slider, { label: '文字对比度', value: cfg.fontContrast, min: 0, max: 100, step: 5, suffix: '%', disabled: glassDis,
                      onChange: v => upd('fontContrast', v) }),
                    jsx(Slider, { label: '文字光晕', value: cfg.fontHalo, min: 0, max: 100, step: 5, suffix: '%', disabled: glassDis,
                      onChange: v => upd('fontHalo', v) }),
                    jsx('p', { className: 'text-[11px] text-(--ui-text-tertiary) pb-1', children: '对比度：浅色压黑、深色提白。光晕：字形背后加反向色描边，深浅混合的壁纸上也看得清；两个一起开效果最好。' })
                  ] }) })
            ] }),

          // ════════ 背景媒体 ════════
          tab === 'bg' && jsxs('div', { className: 'flex flex-col gap-3',
            children: [
              jsx(Card, { title: '背景来源', extra: jsx(Switch, { checked: cfg.bgOn, onCheckedChange: v => upd('bgOn', v), disabled: dis }),
                children: jsxs('div', { className: 'flex flex-col gap-2 pb-3',
                  children: [
                    jsxs('div', { className: 'flex items-center justify-between gap-2 pt-1',
                      children: [
                        jsx('span', { className: 'text-xs text-(--ui-text-tertiary) truncate', children: mediaLabel }),
                        jsxs('div', { className: 'flex items-center gap-1.5 shrink-0',
                          children: [
                            kindLabel && jsx(Badge, { children: kindLabel }),
                            cfg.mediaStore && jsx(Badge, { children: '已存档' }),
                            (cfg.mediaPath || cfg.mediaStore) && jsx(Button, { onClick: clearMedia, variant: 'ghost', className: 'h-7 text-xs', children: '清除' }),
                            jsx(Button, { onClick: pickPath, variant: 'ghost', className: 'h-7 text-xs', children: '选路径…' }),
                            jsx(Button, { onClick: pickFile, className: 'h-7 text-xs', children: '选择文件…' })
                          ] })
                      ] }),
                    jsx(Input, { value: /^blob:/i.test(cfg.mediaPath) ? '' : cfg.mediaPath, spellCheck: false,
                      placeholder: '也可手填本地路径或网址（图片/视频自动识别）',
                      onChange: e => {
                        const v = e.target.value
                        upd('mediaPath', v)
                        upd('mediaName', '')
                        upd('mediaStore', false)
                        if (v) idbDel('wallpaper')
                        upd('mediaKind', sniffKind(v) || 'image')
                      },
                      className: 'font-mono text-xs' }),
                    mediaError && jsx('p', { className: 'text-[11px] text-(--ui-text-tertiary)', children: `⚠ ${mediaError}` }),
                    cfg.mediaStore && jsx('p', { className: 'text-[11px] text-(--ui-text-tertiary)', children: '✓ 壁纸已存档，重启和页面切换都不会丢失' }),
                    cfg.bgOn && !cfg.glassOn && jsx('p', { className: 'text-[11px] text-(--ui-text-tertiary)', children: '玻璃效果已关闭，壁纸当前不可见；到「玻璃效果」页打开开关' })
                  ] }) }),

              jsx(Card, { title: '显示',
                children: jsxs('div', { className: 'pb-3',
                  children: [
                    jsx(Row, { label: '填充方式',
                      children: jsx(SegmentedControl, {
                        value: cfg.bgFit,
                        onChange: id => upd('bgFit', id),
                        options: [{ id: 'cover', label: '铺满' }, { id: 'contain', label: '完整显示' }] }) }),
                    jsx(Slider, { label: '壁纸不透明度', value: cfg.bgOpacity, min: 5, max: 100, step: 5, suffix: '%', disabled: dis || !cfg.bgOn,
                      onChange: v => upd('bgOpacity', v) }),
                    jsx(Slider, { label: '壁纸模糊', value: cfg.bgBlur, min: 0, max: 30, step: 1, suffix: 'px', disabled: dis || !cfg.bgOn,
                      onChange: v => upd('bgBlur', v) }),
                    jsx(Row, { label: '兜底颜色', hint: '媒体未设置或加载失败时显示',
                      children: jsx('input', { type: 'color',
                        value: cfg.bgColor || (dark ? '#0d1117' : '#e8eaed'),
                        onChange: e => upd('bgColor', e.target.value),
                        className: 'w-8 h-6 rounded cursor-pointer bg-transparent border border-(--ui-border)' }) })
                  ] }) }),

              jsx(Card, { title: '遮罩', extra: jsx(Tip, { label: '压在背景之上、内容之下，保证文字可读' }),
                children: jsxs('div', { className: 'pb-3',
                  children: [
                    jsx(Row, { label: '遮罩色调',
                      children: jsx(SegmentedControl, {
                        value: cfg.overlayMode,
                        onChange: id => upd('overlayMode', id),
                        options: [{ id: 'auto', label: '自动' }, { id: 'dark', label: '加深' }, { id: 'light', label: '提亮' }] }) }),
                    jsx(Slider, { label: '遮罩浓度', value: cfg.overlayStrength, min: 0, max: 70, step: 5, suffix: '%', disabled: dis || !cfg.bgOn,
                      onChange: v => upd('overlayStrength', v) })
                  ] }) }),

              jsx(Card, { title: '视频播放',
                children: jsx('div', { className: 'pb-3',
                  children: jsx(Row, { label: '后台省电', hint: '窗口最小化或切换到其他应用时暂停视频',
                    children: jsx(Switch, { checked: cfg.pauseHidden, onCheckedChange: v => upd('pauseHidden', v), disabled: dis }) }) }) })
            ] }),

          // ════════ 高级 ════════
          tab === 'adv' && jsxs('div', { className: 'flex flex-col gap-3',
            children: [
              jsx(Card, { title: '调试',
                children: jsx('div', { className: 'pb-3',
                  children: jsx(Row, { label: '组件描边', hint: '用线框标出各 UI 分区轮廓，便于确认玻璃覆盖范围',
                    children: jsx(Switch, { checked: cfg.outline, onCheckedChange: v => upd('outline', v), disabled: dis }) }) }) }),

              jsx(Card, { title: '自定义 CSS',
                children: jsxs('div', { className: 'pb-3 flex flex-col gap-1.5',
                  children: [
                    jsx(Textarea, { value: cfg.customCSS, placeholder: '/* 追加在主题引擎样式之后 */',
                      className: 'font-mono text-xs min-h-24',
                      onChange: e => upd('customCSS', e.target.value) }),
                    jsx('p', { className: 'text-[11px] text-(--ui-text-tertiary)', children: '可用 :root[data-te-glass] 限定仅玻璃模式下生效' })
                  ] }) }),

              jsx(Card, { title: '配置备份',
                children: jsxs('div', { className: 'pb-3 flex flex-col gap-1.5',
                  children: [
                    jsxs('div', { className: 'flex gap-1.5',
                      children: [
                        jsx(Button, { onClick: exportCfg, variant: 'ghost', className: 'h-7 text-xs flex-1', children: '导出到剪贴板' }),
                        jsx(Button, { onClick: importCfg, variant: 'ghost', className: 'h-7 text-xs flex-1', disabled: !importText.trim(), children: '从文本导入' })
                      ] }),
                    jsx(Textarea, { value: importText, placeholder: '粘贴配置 JSON 后点「从文本导入」',
                      className: 'font-mono text-xs min-h-16',
                      onChange: e => setImportText(e.target.value) })
                  ] }) }),

              jsx(Card, { title: '排查工具',
                children: jsxs('div', { className: 'pb-3 flex flex-col gap-1.5',
                  children: [
                    jsx(Button, { onClick: () => dumpStructure(), variant: 'ghost', className: 'h-7 text-xs w-full', children: '复制最近浏览页面的结构快照' }),
                    jsx('p', { className: 'text-[11px] text-(--ui-text-tertiary)', children: '到出问题的页面停留 2 秒后回到这里点上面的按钮，把复制的内容发给开发者即可定位问题' })
                  ] }) }),

              jsx(Card, { title: '重置',
                children: jsx('div', { className: 'pb-3',
                  children: jsx(Button, { onClick: resetAll, variant: 'ghost',
                    className: 'h-7 text-xs w-full text-(--ui-text-secondary)',
                    children: confirmReset ? '再点一次确认恢复全部默认' : '恢复默认设置' }) }) })
            ] }),
        ] }),

      // ── 底部 ──
      jsxs('div', { className: 'px-5 py-2.5 border-t border-(--ui-border) flex items-center justify-between',
        children: [
          jsx('span', { className: 'text-[11px] text-(--ui-text-quaternary)', children: '改动实时生效并自动保存' }),
          jsx(Tip, { label: '没效果？Ctrl+K → 重载桌面插件' })
        ] })
    ] })
}

// ═══════════════════════════════════════════════════════════════
//  插件导出
// ═══════════════════════════════════════════════════════════════
let _ctx = null

// 启动时从 IndexedDB 恢复存档壁纸（文件本体在库里，blob 地址每次重新生成）
async function restoreStoredWallpaper(ctx) {
  const cfg = loadConfig(ctx)
  if (!cfg.mediaStore) { apply(cfg, detectDark()); return }
  // 先判断存储到底能不能写：不能写就别指望读，直接切路径模式
  const usable = await probeIdb()
  if (!usable) {
    // 存储不可用：只改内存让界面回到无壁纸状态，绝不写盘
    try { console.error('[te] IndexedDB 不可用：存档壁纸读不出来（配置未改动）') } catch {}
    cfg.mediaStore = false
    apply(cfg, detectDark())
    try { host.notify({ kind: 'error', message: 'IndexedDB 不可用，存档壁纸读不出来。请用「选路径…」直接指定视频文件。' }) } catch {}
    return
  }
  try {
    const rec = await Promise.race([
      idbGet('wallpaper'),
      new Promise((_, rej) => setTimeout(() => rej(new Error('idb-timeout: IndexedDB 8 秒无响应')), 8000)),
    ])
    if (!rec || !rec.blob) throw new Error('empty')
    if (objectUrl) { try { URL.revokeObjectURL(objectUrl) } catch {} }
    objectUrl = URL.createObjectURL(rec.blob)
    if (rec.kind) cfg.mediaKind = rec.kind
    if (rec.name && !cfg.mediaName) cfg.mediaName = rec.name
    apply(cfg, detectDark())
  } catch (e) {
    // 只改内存，不写盘：读不出来不应该把用户的壁纸设置抹掉
    cfg.mediaStore = false
    apply(cfg, detectDark())
    try { host.notify({ kind: 'error', message: '存档壁纸读不出来（IndexedDB 无响应）。请到「背景媒体」点「选路径…」直接指向视频文件，这次不会改动你的配置。' }) } catch {}
  }
}

function quickToggle(key) {
  if (!_ctx) return
  const cfg = loadConfig(_ctx)
  if (!cfg.enabled) {
    try { host.notify({ kind: 'info', message: '主题引擎已停用，请先在设置页启用' }) } catch {}
    return
  }
  if (key === 'glassOn' && !cfg.bgOn) {
    try { host.notify({ kind: 'info', message: '未设置背景媒体，玻璃效果不可见' }) } catch {}
    return
  }
  const n = { ...cfg, [key]: !cfg[key] }
  saveConfig(_ctx, n)
  apply(n, detectDark())
  const label = key === 'bgOn' ? '背景媒体' : '玻璃效果'
  try { host.notify({ kind: 'success', message: `${label}已${n[key] ? '开启' : '关闭'}` }) } catch {}
}

// ═══════════════════════════════════════════════════════════════
//  生命周期：热重载只重新执行模块，不会撤销上一次留下的节点 / 定时器 / 观察器
//  （模块级变量会重新变回 null，旧对象仍连着页面还在跑）。
//  所有副作用都登记进 teDisposers，由 host 的 disposer 或下一次 register 统一回收，
//  重载 N 次仍只有一个壁纸层、一份样式表、一套定时器。
// ═══════════════════════════════════════════════════════════════
let teDisposers = [], teScanStarted = false

function ownDispose(fn) { teDisposers.push(fn) }
function ownTimer(fn, ms) {
  let h
  if (_ctx && typeof _ctx.setInterval === 'function') {
    try {
      h = _ctx.setInterval(fn, ms)
      ownDispose(() => { try { typeof _ctx.clearInterval === 'function' ? _ctx.clearInterval(h) : clearInterval(h) } catch {} })
      return h
    } catch {}
  }
  h = setInterval(fn, ms)
  ownDispose(() => { try { clearInterval(h) } catch {} })
  return h
}
function ownListener(target, type, fn, opts) {
  target.addEventListener(type, fn, opts)
  ownDispose(() => { try { target.removeEventListener(type, fn, opts) } catch {} })
}
function ownObserver(obs) {
  ownDispose(() => { try { obs.disconnect() } catch {} })
  return obs
}

function teardown() {
  while (teDisposers.length) { const d = teDisposers.pop(); try { d() } catch {} }
  teScanStarted = false
  clearTimeout(scanTimer); clearTimeout(scanTimer2); clearTimeout(attrReapplyTimer); clearTimeout(flashTimer)
  scanTimer = 0; scanTimer2 = 0; attrReapplyTimer = 0; flashTimer = 0
  if (watchdogTimer) { try { clearInterval(watchdogTimer) } catch {}; watchdogTimer = 0 }
  if (attrObs) { try { attrObs.disconnect() } catch {}; attrObs = null }
  // 视频必须先停 + 卸源：脱离文档的 <video autoplay loop> 仍会继续解码
  try {
    document.querySelectorAll('#te-bg video').forEach(v => { try { v.pause(); v.removeAttribute('src'); v.load() } catch {} })
  } catch {}
  destroyMedia()
  if (objectUrl) { try { URL.revokeObjectURL(objectUrl) } catch {}; objectUrl = null }
  for (const id of ['te-css', 'te-auto-flat', 'te-flash', 'te-base']) {
    const n = document.getElementById(id); if (n) n.remove()
  }
  styleEl = null; autoFlatEl = null; flashEl = null; baseEl = null
  try { document.querySelectorAll('[data-te-auto]').forEach(el => el.removeAttribute('data-te-auto')) } catch {}
  for (const a of ['data-hermes-glass', 'data-hermes-glass-on', 'data-te-glass', 'data-te-v', 'data-te-dark', 'data-te-page', 'data-te-outline']) {
    try { document.documentElement.removeAttribute(a) } catch {}
  }
  curCfg = null; lastPageMode = null; lastScan = 0; errNotified = false
}

// 注册前清一次残留（旧版本没有 disposer，可能留下重复节点与播放中的视频）
function tePurge() {
  try {
    document.querySelectorAll('#te-bg video').forEach(v => { try { v.pause(); v.removeAttribute('src'); v.load() } catch {} })
    for (const sel of ['#te-bg', '#te-overlay', '#te-auto-flat', '#te-css', '#te-flash', '#te-base']) {
      document.querySelectorAll(sel).forEach(n => n.remove())
    }
    document.querySelectorAll('[data-te-auto]').forEach(el => el.removeAttribute('data-te-auto'))
  } catch {}
  styleEl = null; mediaWrap = null; curMedia = null; overlayEl = null; autoFlatEl = null; flashEl = null; baseEl = null
}

// 跨实例回收点：模块重载后新实例看不到旧实例的变量，只有挂在 window 上的登记表能互相找到。
// 新实例注册时先把上一实例的 teardown 调掉（定时器/观察器/视频一起收），不依赖 host 是否支持 disposer。
const TE_REG_KEY = '__themeEngineTeardowns'
function teClaim() {
  try {
    const reg = window[TE_REG_KEY]
    if (Array.isArray(reg)) {
      while (reg.length) { const t = reg.pop(); try { t() } catch {} }
    }
    window[TE_REG_KEY] = [(typeof teardown === 'function') ? teardown : () => {}]
  } catch {}
}

export default {
  id: ID,
  name: 'Theme Engine',
  defaultEnabled: true,

  register(ctx) {
    _ctx = ctx
    // 重载前先把上一轮的定时器/观察器/节点收回；host 支持 disposer 时它会先替我们调一次
    if (typeof ctx.onDispose === 'function') { try { ctx.onDispose(() => { try { teardown() } catch {} }) } catch {} }
    try { teClaim() } catch {}
    try { tePurge() } catch {}
    const cfg = loadConfig(ctx)
    apply(cfg, detectDark())
    restoreStoredWallpaper(ctx)
    startWatchdog()
    startScanLoop()

    ctx.register({
      id: 'settings-page',
      area: ROUTES_AREA,
      title: '主题引擎',
      data: { path: '/theme-engine-settings' },
      render: () => jsx(SettingsPage, { ctx })
    })

    ctx.register({
      id: 'nav',
      area: SIDEBAR_NAV_AREA,
      data: { path: '/theme-engine-settings', label: '主题引擎', codicon: 'symbol-color' }
    })

    ctx.register({
      id: 'cmd-open',
      area: PALETTE_AREA,
      data: { label: '打开主题引擎设置', keywords: ['theme', 'skin', '玻璃', '透明', '背景', '美化'], run: () => host.navigate('/theme-engine-settings') }
    })

    ctx.register({
      id: 'cmd-glass',
      area: PALETTE_AREA,
      data: { label: '玻璃效果：开 / 关', keywords: ['glass', '玻璃', '透明', 'theme'], run: () => quickToggle('glassOn') }
    })

    ctx.register({
      id: 'cmd-bg',
      area: PALETTE_AREA,
      data: { label: '背景媒体：开 / 关', keywords: ['background', 'video', '背景', '壁纸'], run: () => quickToggle('bgOn') }
    })

    ctx.register({
      id: 'cmd-dump',
      area: PALETTE_AREA,
      data: { label: '主题引擎：界面结构快照', keywords: ['dump', '结构', '排查', '快照'], run: () => dumpStructure() }
    })
  }
}
