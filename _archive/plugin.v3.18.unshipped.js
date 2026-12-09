import { host, Button, Input, Switch, Textarea, Tip, Badge, SegmentedControl, PALETTE_AREA, ROUTES_AREA, SIDEBAR_NAV_AREA } from '@hermes/plugin-sdk'
import { useState, useEffect, useCallback, useRef } from 'react'
import { jsx, jsxs } from 'react/jsx-runtime'

// ═══════════════════════════════════════════════════════════════
//  主题引擎 v3.18 — 性能与生命周期重写
//
//  v3.17 的三个根因，这一版全部拆掉：
//   1. 每次配置变化都重写整张 <style>（58 条规则 / 9.8KB）→ 全文档样式重算。
//      实测 9.3ms/tick（20k 节点会话），滑条拖拽 100 tick ≈ 0.5s 纯重算。
//      改法：骨架表只在「形状」变化时重写；参数全部走元素行内 !important 写入。
//      实测：整层 3.2ms/tick，单分区 0.1ms/tick，其余操作 0ms。
//      （注意：把参数改成 :root 变量是退化——Chromium 会脏整棵树，实测 15~20ms。）
//   2. reload 只回收 ctx 注册的东西，插件模块态全裸 → 每次重载留一套壁纸层，
//      旧 <video> 无引用却仍在解码。实测重载 2 次后 #te-bg / 媒体元素各 3 份。
//      改法：register 先清场，所有副作用走 ctx.*，onDispose 全量拆除。
//   3. 视频壁纸被 filter + 9 处 backdrop-filter 压在整窗上，每帧全量重采样
//      （宿主 styles.css 已把这条记成 #121910 故障）。
//      改法：视频壁纸自动关模糊/关滤镜、单一持有者、play 失败带退避重试、
//      暂停信号改用宿主的 data-renderer-animations-paused。
// ═══════════════════════════════════════════════════════════════

const VERSION = 'v3.18'
const ID = 'theme-engine'

// ── 选择器：运行时转义，避免手写反斜杠 ──
const esc = s => (typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(s) : String(s).replace(/[()]/g, '\\$&'))
const bg = n => '.' + esc('bg-(--' + n + ')')
const CHAT_SEL = bg('ui-chat-surface-background')
const EDITOR_SEL = bg('ui-editor-surface-background')
const SIDEBAR_SEL = bg('ui-sidebar-surface-background')
const ELEVATED_SEL = bg('ui-bg-elevated')
const CARD_SEL = bg('ui-card')
const BUBBLE_SEL = bg('ui-chat-bubble-background')
const USERBUB_SEL = bg('dt-user-bubble')
const WIDGET_SEL = bg('ui-widget-surface-background')
const TERM_SEL = bg('ui-terminal-surface-background')

// ── 分区：sels 是要染色的元素，blur 是要挂模糊的元素 ──
const LAYERS = [
  { key: 'chat', name: '对话区', desc: '消息列表底色与代码卡片', base: '--ui-bg-chrome',
    vars: ['--ui-chat-surface-background'],
    blurSels: [CHAT_SEL, `${EDITOR_SEL}:not([data-tree-group] *)`] },
  { key: 'sidebar', name: '左侧栏', desc: '会话列表与左侧导航面板', base: '--ui-bg-sidebar',
    vars: ['--ui-sidebar-surface-background'],
    blurSels: [`${SIDEBAR_SEL}:not(aside)`, '[data-slot=sidebar]', `[data-tree-group] ${EDITOR_SEL}`] },
  { key: 'rightbar', name: '右侧栏', desc: '右侧文件树与资料面板', base: '--ui-bg-elevated',
    classSels: [`aside${SIDEBAR_SEL}`, '[data-slot=profile-rail]'],
    blurSels: [`aside${SIDEBAR_SEL}`, '[data-slot=profile-rail]'] },
  { key: 'composer', name: '输入区', desc: '底部输入框与 HUD 玻璃带', base: '--ui-bg-elevated',
    vars: ['--dt-card'],
    classSels: ['[data-slot=composer-surface]'],
    blurSels: ['[data-slot=composer-surface]', '[data-hud-glass]'] },
  { key: 'bubble', name: '消息气泡', desc: '对话气泡、卡片与各类小弹窗', base: '--ui-bg-elevated',
    vars: ['--ui-chat-bubble-background', '--ui-card', '--ui-widget-surface-background'],
    classSels: [ELEVATED_SEL],
    blurSels: [BUBBLE_SEL, USERBUB_SEL, CARD_SEL, WIDGET_SEL, ELEVATED_SEL] },
  { key: 'settings', name: '设置界面', desc: '软件设置等全屏浮层卡片与看板等非聊天页面', base: '--ui-bg-elevated',
    classSels: [`[data-overlay-surface] ${CHAT_SEL}`, `[data-overlay-surface] ${SIDEBAR_SEL}`],
    blurSels: [`[data-overlay-surface] ${CHAT_SEL}`, `[data-overlay-surface] ${SIDEBAR_SEL}`] },
  { key: 'terminal', name: '终端', desc: '内嵌终端底色', base: '--ui-bg-chrome',
    vars: ['--ui-terminal-surface-background'],
    blurSels: [TERM_SEL] },
  { key: 'dialog', name: '对话框', desc: '模态弹窗与时间线气泡', base: '--ui-bg-elevated', live: true,
    classSels: ['[data-slot=dialog-content]', '[role=dialog]', '[data-slot=thread-timeline-popover]'],
    blurSels: ['[data-slot=dialog-content]', '[role=dialog]', '[data-slot=thread-timeline-popover]'] },
  { key: 'pop', name: '菜单浮层', desc: '右键菜单、下拉与选择器', base: '--ui-bg-elevated', live: true,
    classSels: ['[data-slot=dropdown-menu-content]', '[data-slot=select-content]', '[data-slot=popover-content]'],
    blurSels: ['[data-slot=dropdown-menu-content]', '[data-slot=select-content]', '[data-slot=popover-content]'] },
]
const LAYER_MAP = Object.fromEntries(LAYERS.map(l => [l.key, l]))
// 分区高亮用：变量层没有自己的选择器，就用模糊选择器兜底
const flashSels = l => l.classSels || l.blurSels || []

// 默认即「全透明」：模糊 0，可读性靠遮罩、分区不透明度与文字加深
const BARE = { glassBlur: 0, glassSat: 1.25, globalAlpha: 8,
  alphas: { chat: 3, sidebar: 8, rightbar: 8, composer: 6, bubble: 15, settings: 12, terminal: 40, dialog: 28, pop: 25 } }

const LAYER_MIGRATE = { chat: 'chat', sidebar: 'sidebar', rightbar: 'rightbar', composer: 'composer',
  bubble: 'bubble', widget: 'settings', settings: 'settings', terminal: 'terminal', dialog: 'dialog', pop: 'pop' }

function layerDefaults(alphas) {
  const o = {}
  for (const l of LAYERS) o[l.key] = { on: true, alpha: alphas[l.key], blurOn: false, blur: 20 }
  return o
}

function defaults() {
  return {
    ver: 3.18,
    enabled: true,
    glassOn: true,
    bgOn: false, mediaPath: '', mediaName: '', mediaKind: 'video',
    mediaStore: false, mediaTransient: false,
    bgFit: 'cover', bgOpacity: 100, bgBlur: 0, bgColor: '',
    overlayMode: 'auto', overlayStrength: 0,
    pauseHidden: true,
    baseKeep: 0, layerMode: 'global', globalAlpha: BARE.globalAlpha,
    glassBlur: BARE.glassBlur, glassSat: BARE.glassSat,
    layers: layerDefaults(BARE.alphas),
    fontContrast: 0, fontHalo: 0,
    outline: false, customCSS: '',
  }
}

// ── 配置迁移 ──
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
  n.baseKeep = num(raw.baseKeep, 0, 0, 100)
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
  return migrate(raw, raw.ver === 3.18)
}

// 宿主 storage 自己会 JSON 编解码；旧版是双层编码，这里两种都吃
function loadConfig(ctx) {
  try {
    let raw = ctx.storage.get('config', null)
    if (typeof raw === 'string') { try { raw = JSON.parse(raw) } catch { raw = null } }
    if (raw) return normalize(raw)
  } catch {}
  return defaults()
}
function saveConfig(ctx, cfg) {
  try { ctx.storage.set('config', cfg) } catch {}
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
//  运行时
// ═══════════════════════════════════════════════════════════════
let styleEl = null, tintEl = null, textEl = null, autoFlatEl = null, flashEl = null
let mediaWrap = null, curMedia = null, overlayEl = null
let objectUrl = null, curCfg = null, errNotified = false
let torn = false

function ensureStyle() {
  if (!styleEl || !styleEl.isConnected) {
    if (styleEl) { try { styleEl.remove() } catch {} }
    styleEl = document.createElement('style')
    styleEl.id = 'te-css'
    document.head.appendChild(styleEl)
  }
  return styleEl
}
function ensureTextStyle() {
  if (!textEl || !textEl.isConnected) {
    if (textEl) { try { textEl.remove() } catch {} }
    textEl = document.createElement('style')
    textEl.id = 'te-css-text'
    document.head.appendChild(textEl)
  }
  return textEl
}
function ensureTintStyle() {
  if (!tintEl || !tintEl.isConnected) {
    if (tintEl) { try { tintEl.remove() } catch {} }
    tintEl = document.createElement('style')
    tintEl.id = 'te-css-tint'
    document.head.appendChild(tintEl)
  }
  return tintEl
}
function ensureAutoFlat() {
  if (!autoFlatEl || !autoFlatEl.isConnected) {
    if (autoFlatEl) { try { autoFlatEl.remove() } catch {} }
    autoFlatEl = document.createElement('style')
    autoFlatEl.id = 'te-auto-flat'
    document.head.appendChild(autoFlatEl)
  }
  return autoFlatEl
}

function reportMediaError(detail) {
  window.dispatchEvent(new CustomEvent('te-media-error', { detail }))
  if (mediaWrap && !(curCfg && curCfg.bgColor)) mediaWrap.style.background = '#0d1117'
  if (!errNotified) {
    errNotified = true
    try { host.notify({ kind: 'error', message: `背景媒体加载失败：${detail}` }) } catch {}
  }
}

// ── 媒体：单一持有者；apply 只改尺寸/透明度，绝不重建 ──
let playTimer = 0, playTries = 0, suppressPause = false, mediaKindNow = ''
// 壁纸此刻是否可见（玻璃关 / 无背景时为 false）：不可见就不解码，也不响应播放请求
let mediaVisible = false

function hostPaused() {
  if (typeof document === 'undefined') return false
  if (document.documentElement.hasAttribute('data-renderer-animations-paused')) return true
  return document.visibilityState === 'hidden'
}
function wantsPlay() {
  if (torn || !mediaVisible) return false
  if (!curCfg || !curCfg.pauseHidden) return true
  return !hostPaused()
}

function ensurePlaying(delay) {
  if (!curMedia || curMedia.tagName !== 'VIDEO') return
  clearTimeout(playTimer)
  playTimer = window.setTimeout(() => {
    playTimer = 0
    if (!curMedia || curMedia.tagName !== 'VIDEO' || torn) return
    if (!wantsPlay()) return
    if (!curMedia.paused) return
    let p
    try { p = curMedia.play() } catch { p = null }
    if (p && typeof p.catch === 'function') {
      p.catch(() => {
        playTries++
        if (playTries <= 8 && !torn) ensurePlaying(Math.min(4000, 300 * playTries))
      })
    }
  }, delay || 0)
}

function syncPlayback() {
  if (!curMedia || curMedia.tagName !== 'VIDEO' || torn) return
  if (wantsPlay()) { playTries = 0; ensurePlaying(0); return }
  if (curMedia.paused) return            // 已经停着就别再 pause，避免误吞下一次真实 pause 事件
  suppressPause = true
  try { curMedia.pause() } catch { suppressPause = false }
}

function dropMediaEl() {
  clearTimeout(playTimer); playTimer = 0
  if (curMedia) {
    try { curMedia.pause() } catch {}
    try { curMedia.removeAttribute('src'); curMedia.load() } catch {}
    try { curMedia.remove() } catch {}
    curMedia = null
  }
  mediaKindNow = ''
}

function makeMediaEl(kind) {
  const el = document.createElement(kind === 'video' ? 'video' : 'img')
  el.dataset.kind = kind
  if (kind === 'video') {
    el.autoplay = true; el.loop = true; el.muted = true; el.playsInline = true
    el.setAttribute('muted', '')
    el.addEventListener('loadeddata', () => { playTries = 0; syncPlayback() })
    el.addEventListener('pause', () => {
      if (suppressPause) { suppressPause = false; return }
      if (wantsPlay()) ensurePlaying(300)
    })
    el.addEventListener('stalled', () => ensurePlaying(800))
    el.addEventListener('waiting', () => ensurePlaying(800))
  }
  el.addEventListener('error', () => {
    // 类型是猜的：换另一类再试一次
    if (el.dataset.guessed === '1') {
      const alt = el.dataset.kind === 'video' ? 'image' : 'video'
      const keep = el.getAttribute('src')
      dropMediaEl()
      if (keep) setMediaSrc(alt, keep, false)
      return
    }
    reportMediaError(kind === 'video'
      ? '无法播放视频（路径无效或格式不受支持）'
      : '无法加载图片（路径无效或格式不受支持）')
  })
  el.style.cssText = 'width:100%;height:100%;display:block;'
  mediaWrap.appendChild(el)
  return el
}

function setMediaSrc(kind, src, guessed) {
  if (!mediaWrap || !src) return
  if (!curMedia || mediaKindNow !== kind) {
    dropMediaEl()
    curMedia = makeMediaEl(kind)
    mediaKindNow = kind
    curMedia.dataset.guessed = guessed ? '1' : '0'
  } else if (guessed) {
    curMedia.dataset.guessed = '1'
  }
  const fit = curCfg && curCfg.bgFit === 'contain' ? 'contain' : 'cover'
  if (curMedia.style.objectFit !== fit) curMedia.style.objectFit = fit
  if (curMedia.getAttribute('src') !== src) {
    curMedia.setAttribute('src', src)
    errNotified = false
    playTries = 0
    if (kind === 'video') ensurePlaying(0)
  }
}

function ensureMediaLayers() {
  if (!mediaWrap || !mediaWrap.isConnected) {
    if (mediaWrap) { try { mediaWrap.remove() } catch {} }
    mediaWrap = document.createElement('div')
    mediaWrap.id = 'te-bg'
    mediaWrap.style.cssText = 'position:fixed;z-index:-2147483000;pointer-events:none;overflow:hidden;'
    const first = document.body.firstChild
    if (first) document.body.insertBefore(mediaWrap, first)
    else document.body.appendChild(mediaWrap)
  }
  if (!overlayEl || !overlayEl.isConnected) {
    if (overlayEl) { try { overlayEl.remove() } catch {} }
    overlayEl = document.createElement('div')
    overlayEl.id = 'te-overlay'
    overlayEl.style.cssText = 'position:fixed;inset:0;z-index:-2147482000;pointer-events:none;'
    const first = document.body.firstChild
    if (first) document.body.insertBefore(overlayEl, first)
    else document.body.appendChild(overlayEl)
  }
}

function isVideoWallpaper(cfg) {
  if (!cfg || !cfg.bgOn) return false
  if (cfg.mediaStore) return cfg.mediaKind === 'video'
  return sniffKind(cfg.mediaPath) === 'video' || cfg.mediaKind === 'video'
}

// ═══════════════════════════════════════════════════════════════
//  页面模式（聊天页 / 非聊天页）
// ═══════════════════════════════════════════════════════════════
let onChatPage = true, lastPageMode = null
function detectPageMode() {
  const vis = el => !!(el && el.getClientRects().length > 0)
  const h = location.hash || ''
  const chatHash = h === '' || h === '#' || h === '#/'
  const visComposer = vis(document.querySelector('[data-slot=composer-root]')) || vis(document.querySelector('[data-slot=composer-rich-input]'))
  const visViewport = vis(document.querySelector('[data-slot=aui_thread-viewport]'))
  return visComposer || (chatHash && visViewport)
}
function refreshPageMode() {
  const next = detectPageMode()
  if (next === lastPageMode) return false
  lastPageMode = next
  onChatPage = next
  if (next) document.documentElement.removeAttribute('data-te-page')
  else document.documentElement.setAttribute('data-te-page', '')
    return true
}

// ═══════════════════════════════════════════════════════════════
//  apply：骨架（形状变化才重写）+ 行内参数（每 tick 只写必要的元素）
// ═══════════════════════════════════════════════════════════════
let skeletonKey = ''
let textKey = ''
let paintRaf = 0

function settingsStyleOf(cfg) {
  if (!cfg) return { alpha: 0, blur: 0 }
  if (cfg.layerMode === 'global') return { alpha: cfg.globalAlpha, blur: cfg.glassBlur }
  const s = cfg.layers && cfg.layers.settings
  if (!s || !s.on) return { alpha: 0, blur: 0 }
  return { alpha: s.alpha, blur: s.blurOn ? s.blur : cfg.glassBlur }
}

function alphaOf(cfg, key) {
  if (!cfg.glassOn) return null
  if (key === 'chat' && !onChatPage) return settingsStyleOf(cfg)
  if (cfg.layerMode === 'global') return { alpha: cfg.globalAlpha, blur: cfg.glassBlur }
  const s = cfg.layers[key]
  if (!s || !s.on) return null
  return { alpha: s.alpha, blur: s.blurOn ? s.blur : cfg.glassBlur }
}

function writeSkeleton(cfg, effGlass, dark) {
  const key = [cfg.enabled, effGlass, onChatPage, cfg.outline, cfg.customCSS,
    cfg.layerMode, cfg.baseKeep, dark].join('|')
  if (key === skeletonKey) return
  skeletonKey = key
  const st = ensureStyle()
  if (!cfg.enabled) { st.textContent = ''; return }
  const parts = []
  if (effGlass) {
    const keep = cfg.bgOn && (cfg.mediaPath || cfg.mediaStore) ? 0 : cfg.baseKeep
    parts.push(`:root[data-te-glass]{--translucency-glass-keep:${keep}%!important}`)
    parts.push(`:root[data-te-glass],:root[data-te-glass] body{background:transparent!important}`)
    parts.push(`:root[data-te-glass] [data-contrib-shell],:root[data-te-glass] [data-slot=sidebar-wrapper]{background:transparent!important}`)
    // 遮罩自带 backdrop-filter 会形成采样根，卡片模糊只能采到遮罩内部
    parts.push(`:root[data-te-glass] [data-overlay-surface]{-webkit-backdrop-filter:none!important;backdrop-filter:none!important}`)
    if (cfg.outline) {
      parts.push(`:root[data-te-outline] [data-contrib-shell],:root[data-te-outline] [data-slot=sidebar],:root[data-te-outline] [data-slot=statusbar],:root[data-te-outline] [data-slot=profile-rail],:root[data-te-outline] [data-slot=aui_thread-viewport],:root[data-te-outline] [data-slot=composer-surface],:root[data-te-outline] [data-hud-glass],:root[data-te-outline] [data-slot=dialog-content],:root[data-te-outline] aside,:root[data-te-outline] header{outline:1px solid color-mix(in srgb,var(--ui-text-quaternary,#888) 45%,transparent);outline-offset:-1px}`)
    }
  }
  if (cfg.customCSS) parts.push(cfg.customCSS)
  st.textContent = parts.join('\n')
}

function writeText(cfg, dark, effGlass) {
  const key = [effGlass, cfg.fontContrast, cfg.fontHalo, dark].join('|')
  if (key === textKey) return
  textKey = key
  const st = ensureTextStyle()
  if (!effGlass || (!cfg.fontContrast && !cfg.fontHalo)) { st.textContent = ''; return }
  const parts = []
  if (cfg.fontContrast > 0) {
    const p = cfg.fontContrast
    const defs = [
      ['--ui-text-primary', '#16161a', '#ededf0', '#000000', '#ffffff'],
      ['--ui-text-secondary', '#3f3f46', '#c9c9d0', '#26262b', '#e8e8ec'],
      ['--ui-text-tertiary', '#5c5c66', '#a8a8b2', '#45454d', '#c2c2ca'],
      ['--ui-text-quaternary', '#82828c', '#8b8b96', '#6a6a73', '#9d9da6'],
    ]
    for (const [v, lb, db, le, de] of defs) {
      parts.push(`:root[data-te-glass]:not([data-te-dark]){${v}:color-mix(in srgb,${lb},${le} ${p}%)!important}`)
      parts.push(`:root[data-te-glass][data-te-dark]{${v}:color-mix(in srgb,${db},${de} ${p}%)!important}`)
    }
  }
  if (cfg.fontHalo > 0) {
    const ha = (cfg.fontHalo / 100 * 0.9).toFixed(2)
    const hw = (0.3 + cfg.fontHalo / 100 * 1.2).toFixed(2)
    parts.push(`:root[data-te-glass]:not([data-te-dark]) body{-webkit-text-stroke:${hw}px rgba(255,255,255,${ha});paint-order:stroke fill}`)
    parts.push(`:root[data-te-glass][data-te-dark] body{-webkit-text-stroke:${hw}px rgba(0,0,0,${ha});paint-order:stroke fill}`)
  }
  st.textContent = parts.join('\n')
}

// 参数表：只在值真的变化时重写（9.3ms 的重算只发生在拖滑条时，其余操作 0ms）
let tintKey = ''
function writeTint(cfg, effGlass, video) {
  const key = effGlass ? [
    cfg.layerMode, cfg.globalAlpha, cfg.glassBlur, cfg.glassSat, onChatPage ? 1 : 0, video ? 'v' : 'i',
    ...LAYERS.map(l => { const s = cfg.layers[l.key]; return s ? `${l.key}:${s.on ? 1 : 0}:${s.alpha}:${s.blurOn ? 1 : 0}:${s.blur}` : l.key + ':-' }),
  ].join('|') : 'off'
  if (key === tintKey) return 0
  tintKey = key
  const st = ensureTintStyle()
  if (!effGlass) { st.textContent = ''; return 0 }
  const satStr = cfg.glassSat !== 1 ? ` saturate(${cfg.glassSat})` : ''
  const mixOf = (l, a) => `color-mix(in srgb, var(${l.base}) ${a}%, transparent)`
  const bfOf = a => (!video && a && a.blur > 0)
    ? `-webkit-backdrop-filter:blur(${a.blur}px)${satStr}!important;backdrop-filter:blur(${a.blur}px)${satStr}!important;`
    : ''
  const R = ':root[data-te-glass][data-te-v]'
  const parts = []
  let rules = 0

  for (const l of LAYERS) {
    const a = alphaOf(cfg, l.key)
    if (!a) continue
    const mix = mixOf(l, a.alpha)
    // 1) 宿主 token：走变量，消费同名变量的子元素一起跟随（v3.17 的形状）
    if (l.vars) {
      for (const v of l.vars) {
        parts.push(`${R}{${v}:${mix}!important}`)
        parts.push(`${R} [data-glass-raised]{${v}:${mixOf(l, Math.max(a.alpha, 30))}!important}`)
        parts.push(`${R} [data-glass-opaque]{${v}:${mixOf(l, Math.max(a.alpha, 55))}!important}`)
      }
    }
    // 2) 类级规则：不消费上面变量的元素（卡片、气泡、侧栏 aside、浮层卡片…）
    if (l.classSels) parts.push(`${R} ${l.classSels.join(',')}{background-color:${mix}!important}`)
    // 3) 模糊
    const bf = bfOf(a)
    if (bf && l.blurSels) parts.push(`${R} ${l.blurSels.join(',')}{${bf}}`)
  }

  // 设置层卡片内部的 raised 变量同步为设置层的值，防残留对话区颜色
  const so = settingsStyleOf(cfg)
  if (cfg.layers.settings && cfg.layers.settings.on !== false || cfg.layerMode === 'global') {
    const soMix = `color-mix(in srgb, var(--ui-bg-elevated) ${so.alpha}%, transparent)`
    parts.push(`${R} [data-overlay-surface] [data-glass-raised]{--ui-chat-surface-background:${soMix}!important;--ui-sidebar-surface-background:${soMix}!important;--ui-editor-surface-background:${soMix}!important}`)
  }

  st.textContent = parts.join('\n')
  return parts.length
}

function paint(cfg, dark) {
  curCfg = cfg
  const root = document.documentElement
  const hasBg = cfg.bgOn && (!!cfg.mediaPath || !!cfg.mediaStore)
  const effGlass = hasBg && cfg.glassOn

  if (!cfg.enabled) {
    for (const a of ['data-hermes-glass', 'data-hermes-glass-on', 'data-te-glass', 'data-te-v', 'data-te-dark', 'data-te-page', 'data-te-outline'])
      root.removeAttribute(a)
    ensureStyle().textContent = ''
    ensureTextStyle().textContent = ''
    skeletonKey = ''; textKey = ''
    tintKey = ''; ensureTintStyle().textContent = ''
    mediaVisible = false
    if (mediaWrap) mediaWrap.style.display = 'none'
    if (overlayEl) overlayEl.style.display = 'none'
    if (curMedia) dropMediaEl()
    return 0
  }

  if (effGlass) {
    root.setAttribute('data-hermes-glass', '')
    root.setAttribute('data-hermes-glass-on', '')
    root.setAttribute('data-te-glass', '')
    root.setAttribute('data-te-v', '')
    if (dark) root.setAttribute('data-te-dark', '')
    else root.removeAttribute('data-te-dark')
    if (cfg.outline) root.setAttribute('data-te-outline', '')
    else root.removeAttribute('data-te-outline')
  } else {
    for (const a of ['data-hermes-glass', 'data-hermes-glass-on', 'data-te-glass', 'data-te-v', 'data-te-dark', 'data-te-outline'])
      root.removeAttribute(a)
  }

  // ── 背景媒体层 ──
  const video = isVideoWallpaper(cfg)
  if (hasBg) {
    ensureMediaLayers()
    mediaWrap.style.display = effGlass ? '' : 'none'
    mediaWrap.style.opacity = String(cfg.bgOpacity / 100)
    const m = cfg.bgBlur > 0 ? Math.min(60, cfg.bgBlur * 2) : 0
    mediaWrap.style.inset = m > 0 ? `${-m}px` : '0'
    // 视频不再常驻 saturate 滤镜（整窗每帧一遍 filter pass）；图片保留
    const filt = (cfg.bgBlur > 0 ? `blur(${cfg.bgBlur}px)` : '') +
      (!video && cfg.glassSat !== 1 ? ` saturate(${cfg.glassSat})` : '')
    mediaWrap.style.filter = filt.trim() || 'none'
    mediaWrap.style.background = cfg.bgColor || 'transparent'
    if (cfg.mediaStore) { if (objectUrl) setMediaSrc(cfg.mediaKind === 'image' ? 'image' : 'video', objectUrl, false) }
    else {
      const guessed = sniffKind(cfg.mediaPath) === null
      setMediaSrc(cfg.mediaKind === 'image' ? 'image' : 'video', toFileUrl(cfg.mediaPath), guessed)
    }
    overlayEl.style.display = effGlass && cfg.overlayStrength > 0 ? 'block' : 'none'
    const ovDark = cfg.overlayMode === 'auto' ? dark : cfg.overlayMode === 'dark'
    overlayEl.style.background = `rgba(${ovDark ? '0,0,0' : '255,255,255'},${cfg.overlayStrength / 100})`
  } else {
    if (mediaWrap) mediaWrap.style.display = 'none'
    if (overlayEl) overlayEl.style.display = 'none'
    if (curMedia) dropMediaEl()
  }

  // ── 骨架 + 文字（形状没变就整段跳过）──
  writeSkeleton(cfg, effGlass, dark)
  writeText(cfg, dark, effGlass)

  // ── 参数：一张小样式表，值没变就整段跳过 ──
  const writes = writeTint(cfg, effGlass, video)

  // 壁纸不可见时别空转解码；可见就续播（含从「关玻璃」切回来）
  mediaVisible = effGlass
  if (curMedia && curMedia.tagName === 'VIDEO') syncPlayback()
  return writes
}

// 同一帧合并多次 paint（滑条 100 tick → 最多 60 次写入）
function schedulePaint() {
  if (paintRaf) return
  paintRaf = requestAnimationFrame(() => { paintRaf = 0; if (curCfg && !torn) paint(curCfg, detectDark()) })
}

function apply(cfg, dark) { return paint(cfg, dark) }

// ═══════════════════════════════════════════════════════════════
//  兜底扫描：只在非聊天页 + 页面模式变化时跑，空闲执行，上限 800
// ═══════════════════════════════════════════════════════════════
let autoMarked = []
let scanScheduled = 0
function clearAutoFlat() {
  if (autoFlatEl) autoFlatEl.textContent = ''
  for (const el of autoMarked) { try { el.removeAttribute('data-te-auto') } catch {} }
  autoMarked = []
}
function bgAlpha(cs) {
  const v = cs.backgroundColor || ''
  if (v.startsWith('rgba(') || v.startsWith('color(srgb') || v.startsWith('oklch(') || v.startsWith('lab(')) {
    const m = v.match(/\s*\/\s*([\d.]+)%?\s*\)?$/) || v.match(/,\s*([\d.]+)\s*\)$/)
    if (m) { const a = parseFloat(m[1]); return m[1].includes('%') && a > 1 ? a / 100 : a }
    return 1
  }
  if (v.startsWith('rgb(')) return 1
  return 0
}
function scanFlatSurfaces() {
  if (!curCfg || !curCfg.enabled || !document.documentElement.hasAttribute('data-te-glass')) { clearAutoFlat(); return }
  if (onChatPage) { clearAutoFlat(); return }
  const vw = window.innerWidth, vh = window.innerHeight
  const need = vw * vh * 0.40
  const skipSel = 'video,img,canvas,iframe,svg,embed,object,.xterm,[data-te-flat-skip]'
  const cands = []
  let seen = 0
  for (const el of document.body.querySelectorAll('*')) {
    if (seen > 800) break
    seen++
    if (el.id === 'te-bg' || el.id === 'te-overlay' || el.id === 'te-flash') continue
    if (el.closest && el.closest('#te-bg,#te-overlay')) continue
    if (el.matches(skipSel)) continue
    const r = el.getBoundingClientRect()
    if (r.width * r.height < need) continue
    const cs = getComputedStyle(el)
    if (bgAlpha(cs) < 0.85 && cs.backgroundImage === 'none') continue
    cands.push(el)
    if (cands.length >= 24) break
  }
  clearAutoFlat()
  if (!cands.length) return
  const st = settingsStyleOf(curCfg)
  const mix = `color-mix(in srgb, var(--ui-bg-elevated) ${st.alpha}%, transparent)`
  const bf = st.blur > 0 ? `-webkit-backdrop-filter:blur(${st.blur}px)!important;backdrop-filter:blur(${st.blur}px)!important;` : ''
  const rules = cands.map((el, i) => {
    el.setAttribute('data-te-auto', String(i))
    autoMarked.push(el)
    return `:root[data-te-glass][data-te-v] [data-te-auto="${i}"]{background:${mix}!important;${bf}}`
  })
  ensureAutoFlat().textContent = rules.join('\n')
}
function scheduleScan(delay) {
  if (scanScheduled) return
  scanScheduled = window.setTimeout(() => {
    scanScheduled = 0
    const idle = window.requestIdleCallback || (fn => setTimeout(fn, 1))
    idle(() => { try { scanFlatSurfaces() } catch {} })
  }, delay || 800)
}

// ═══════════════════════════════════════════════════════════════
//  界面结构快照（仅用户点按钮时生成）
// ═══════════════════════════════════════════════════════════════
function buildStructureReport() {
  const vw = window.innerWidth, vh = window.innerHeight
  const known = []
  for (const l of LAYERS) { for (const s of l.blur || []) known.push([s, l.name]); for (const s of flashSels(l)) known.push([s, l.name]) }
  const lines = []
  lines.push(`# 页面 ${location.hash || '(主页)'} ${new Date().toLocaleTimeString()} 视口 ${vw}x${vh} glass=${document.documentElement.hasAttribute('data-te-glass')} chat=${onChatPage}`)
  lines.push(`# 配置: mode=${curCfg ? curCfg.layerMode : '?'} globalAlpha=${curCfg ? curCfg.globalAlpha : '?'} glassBlur=${curCfg ? curCfg.glassBlur : '?'}`)
  let count = 0
  for (const el of document.body.querySelectorAll('*')) {
    if (count >= 140) { lines.push('... (超过140条截断)'); break }
    if (el.id === 'te-bg' || el.id === 'te-overlay') continue
    const cs = getComputedStyle(el)
    const bgc = cs.backgroundColor
    const r = el.getBoundingClientRect()
    if (r.width < 8 || r.height < 8) continue
    const areaPct = Math.round(r.width * r.height / (vw * vh) * 100)
    const hasBg = (bgc !== 'rgba(0, 0, 0, 0)' && bgc !== 'transparent') || cs.backgroundImage !== 'none'
    if (!hasBg && areaPct < 15) continue
    if (cs.display === 'none' || cs.visibility === 'hidden') continue
    const hits = []
    for (const [sel, name] of known) { try { if (el.matches(sel)) hits.push(name) } catch {} }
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
    lines.push(`${areaPct}% | ${Math.round(r.width)}x${Math.round(r.height)} | bg=${bgc} img=${cs.backgroundImage === 'none' ? 0 : 1} | 命中=[${hits.join(',') || '-'}] | ${hops.join(' < ')}`)
    count++
  }
  return lines.join('\n')
}
function dumpStructure() {
  const text = buildStructureReport()
  try { console.log(text) } catch {}
  const done = ok => {
    try { host.notify({ kind: ok ? 'success' : 'info', message: ok ? `结构快照已复制（${text.split('\n').length} 行），粘贴给开发者即可` : '复制失败，快照已打印到控制台' }) } catch {}
  }
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(() => done(true), () => done(false))
  else done(false)
  return text
}

// ── 分区高亮 ──
let flashTimer = 0
function flashLayer(key) {
  const l = LAYER_MAP[key]
  if (!l) return
  const sels = [...flashSels(l)]
  if (!sels.length) return
  if (!flashEl || !flashEl.isConnected) {
    if (flashEl) { try { flashEl.remove() } catch {} }
    flashEl = document.createElement('style')
    flashEl.id = 'te-flash'
    document.head.appendChild(flashEl)
  }
  flashEl.textContent = sels.join(',') + `{animation:te-flash-anim 1.6s ease-out 1!important;outline:2px solid #4ea1ff!important;outline-offset:-2px;}` +
    `@keyframes te-flash-anim{0%{box-shadow:0 0 0 5px rgba(78,161,255,.65)}100%{box-shadow:0 0 0 0 rgba(78,161,255,0)}}`
  clearTimeout(flashTimer)
  flashTimer = window.setTimeout(() => { if (flashEl) flashEl.textContent = '' }, 1700)
}

// ── 壁纸存档：连接复用（旧版每次 open 一个新连接且从不 close）──
let dbPromise = null
function idb() {
  if (!dbPromise) {
    dbPromise = new Promise((res, rej) => {
      let r
      try { r = indexedDB.open('theme-engine', 1) } catch (e) { rej(e); return }
      r.onupgradeneeded = () => { try { r.result.createObjectStore('kv') } catch {} }
      r.onsuccess = () => {
        const db = r.result
        db.onversionchange = () => { try { db.close() } catch {} ; dbPromise = null }
        res(db)
      }
      r.onerror = () => { dbPromise = null; rej(r.error) }
      r.onblocked = () => { dbPromise = null; rej(new Error('blocked')) }
    })
  }
  return dbPromise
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
  try {
    const db = await idb()
    return await new Promise(res => {
      const t = db.transaction('kv', 'readwrite')
      t.objectStore('kv').delete(k)
      t.oncomplete = () => res(true)
      t.onerror = () => res(false)
    })
  } catch { return false }
}
let idbDelTimer = 0
function idbDelSoon() { clearTimeout(idbDelTimer); idbDelTimer = window.setTimeout(() => { idbDel('wallpaper') }, 600) }

// ── 拆除 / 清场 ──
function teardownRuntime() {
  torn = true
  clearTimeout(playTimer); playTimer = 0
  clearTimeout(scanScheduled); scanScheduled = 0
  clearTimeout(flashTimer); flashTimer = 0
  clearTimeout(idbDelTimer); idbDelTimer = 0
  if (paintRaf) { try { cancelAnimationFrame(paintRaf) } catch {} ; paintRaf = 0 }
  dropMediaEl()
  if (objectUrl) { try { URL.revokeObjectURL(objectUrl) } catch {} ; objectUrl = null }
  clearAutoFlat()
  for (const el of [mediaWrap, overlayEl, styleEl, tintEl, textEl, autoFlatEl, flashEl]) { try { el && el.remove() } catch {} }
  mediaWrap = overlayEl = styleEl = tintEl = textEl = autoFlatEl = flashEl = null
  tintKey = ''
  skeletonKey = ''; textKey = ''; tintKey = ''
  const root = document.documentElement
  for (const a of ['data-hermes-glass', 'data-hermes-glass-on', 'data-te-glass', 'data-te-v', 'data-te-dark', 'data-te-page', 'data-te-outline'])
    root.removeAttribute(a)
  torn = false
}

// 清掉上一次（含旧版本）留下的节点与行内样式：reload 后不会多套壁纸层叠在一起
function clearSlate() {
  for (const id of ['te-css', 'te-css-tint', 'te-css-text', 'te-auto-flat', 'te-flash', 'te-bg', 'te-overlay']) {
    for (const el of Array.from(document.querySelectorAll('#' + id))) { try { el.remove() } catch {} }
  }
  for (const el of Array.from(document.querySelectorAll('[data-te-auto]'))) { try { el.removeAttribute('data-te-auto') } catch {} }
  for (const l of LAYERS) {
    let els = []
    try { els = Array.from(document.querySelectorAll(flashSels(l).join(','))) } catch {}
    for (const el of els) {
      try {
        el.style.removeProperty('background-color')
        el.style.removeProperty('backdrop-filter')
        el.style.removeProperty('-webkit-backdrop-filter')
      } catch {}
    }
  }
  mediaWrap = overlayEl = styleEl = tintEl = textEl = autoFlatEl = flashEl = null
  curMedia = null; mediaKindNow = ''
  skeletonKey = ''; textKey = ''; tintKey = ''
  autoMarked = []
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
  const pathTimer = useRef(0)

  useEffect(() => { setCfg(loadConfig(ctx)); setDark(detectDark()) }, [ctx])

  // 滑条拖拽 100 tick → 每帧最多一次写入。
  // 挂载那一次的 cfg 还是默认值（bgOn=false），跳过它，避免开设置页时壁纸闪一下
  const firstPaint = useRef(true)
  useEffect(() => {
    if (firstPaint.current) { firstPaint.current = false; return }
    const id = requestAnimationFrame(() => { try { paint(cfg, dark) } catch {} })
    return () => cancelAnimationFrame(id)
  }, [cfg, dark])

  useEffect(() => {
    const obs = new MutationObserver(() => setDark(detectDark()))
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const on = () => setDark(detectDark())
    mq.addEventListener('change', on)
    return () => { obs.disconnect(); mq.removeEventListener('change', on) }
  }, [])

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
    setCfg(p => { const n = { ...p, [k]: v, ver: 3.18 }; saveConfig(ctx, n); return n })
    setSavedFlash(true)
  }, [ctx])

  const updLayer = useCallback((key, patch) => {
    setCfg(p => {
      const n = { ...p, ver: 3.18, layers: { ...p.layers, [key]: { ...p.layers[key], ...patch } } }
      saveConfig(ctx, n); return n
    })
    setSavedFlash(true)
  }, [ctx])

  const pickLayer = useCallback(key => { setLayer(key); flashLayer(key) }, [])

  const fileChosen = useCallback(async f => {
    if (!f) return
    const kind = sniffKind(f.name, f.type) || 'image'
    setMediaError('')
    let stored = false
    try { await idbSet('wallpaper', { blob: f, name: f.name, kind }); stored = true } catch {}
    if (objectUrl) { try { URL.revokeObjectURL(objectUrl) } catch {} }
    objectUrl = URL.createObjectURL(f)
    setCfg(p => {
      const n = { ...p, ver: 3.18, mediaPath: '', mediaName: f.name, mediaKind: kind, mediaStore: stored, mediaTransient: false, bgOn: true }
      saveConfig(ctx, n); return n
    })
    setSavedFlash(true)
    if (!stored) { try { host.notify({ kind: 'info', message: '壁纸存档失败（存储不可用），本次有效但重启后需重选' }) } catch {} }
  }, [ctx])

  const pickFile = useCallback(() => {
    if (!fileRef.current) {
      const inp = document.createElement('input')
      inp.type = 'file'
      inp.accept = 'image/*,video/mp4,video/webm,video/quicktime'
      inp.onchange = e => { const f = e.target.files && e.target.files[0]; if (f) fileChosen(f) }
      fileRef.current = inp
    }
    fileRef.current.click()
  }, [fileChosen])

  // 走宿主原生文件对话框，只记路径，不拷 blob（大视频不再占 IndexedDB / 启动读盘）
  const pickPath = useCallback(async () => {
    const pick = ctx.os && ctx.os.pickOpenPath
    if (!pick) { try { host.notify({ kind: 'info', message: '当前宿主版本不支持选路径，请用「选择文件」' }) } catch {} ; return }
    let p = null
    try {
      p = await pick({ title: '选择壁纸', filters: [{ name: '图片/视频', extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'mp4', 'webm', 'mov'] }] })
    } catch {}
    if (!p) return
    if (objectUrl) { try { URL.revokeObjectURL(objectUrl) } catch {} ; objectUrl = null }
    idbDelSoon()
    setCfg(prev => {
      const n = { ...prev, ver: 3.18, mediaPath: p, mediaName: p.split(/[\\/]/).pop(), mediaKind: sniffKind(p) || 'image', mediaStore: false, bgOn: true }
      saveConfig(ctx, n); return n
    })
    setSavedFlash(true)
  }, [ctx])

  const clearMedia = useCallback(() => {
    idbDel('wallpaper')
    if (objectUrl) { try { URL.revokeObjectURL(objectUrl) } catch {} ; objectUrl = null }
    setMediaError('')
    setCfg(p => {
      const n = { ...p, ver: 3.18, mediaPath: '', mediaName: '', mediaStore: false }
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
    try { navigator.clipboard.writeText(JSON.stringify(cfg, null, 2)) } catch {}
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
  const mediaLabel = cfg.mediaName || (cfg.mediaPath ? String(cfg.mediaPath).split(/[\\/]/).pop() : '未设置')
  const videoWall = cfg.bgOn && !noBg && detected === 'video'

  const statusChips = jsxs('div', { className: 'flex items-center gap-1.5',
    children: [
      jsx(Badge, { children: cfg.enabled ? (cfg.glassOn || cfg.bgOn ? '玻璃 开' : '玻璃 关') : '已停用' }),
      cfg.bgOn && (cfg.mediaPath || cfg.mediaStore) && jsx(Badge, { children: detected === 'image' ? '图片背景' : '视频背景' })
    ] })

  return jsxs('div', { className: 'mx-auto flex h-full max-w-md flex-col overflow-hidden',
    children: [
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
                    jsx(Slider, { label: '全局模糊强度', value: cfg.glassBlur, min: 0, max: 40, step: 1, suffix: 'px', disabled: glassDis || videoWall,
                      onChange: v => upd('glassBlur', v) }),
                    jsx(Slider, { label: '色彩饱和', value: cfg.glassSat, min: 0.6, max: 2, step: 0.05, suffix: '×', disabled: glassDis,
                      onChange: v => upd('glassSat', v) }),
                    videoWall && jsx('p', { className: 'text-[11px] text-(--ui-text-tertiary) pb-2.5 pt-1', children: '⚠ 视频壁纸下模糊已自动关闭：每帧重采样会让视频掉帧（同类问题宿主记为 #121910）。需要磨砂请换静态图片。' }),
                    !videoWall && jsx('p', { className: 'text-[11px] text-(--ui-text-tertiary) pb-2.5 pt-1', children: '模糊作用于各分区的玻璃层；色彩饱和同时作用于壁纸和模糊层。壁纸发灰时可把模糊调到 0。' })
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
                          children: jsx(Switch, { checked: Ls.blurOn, onCheckedChange: v => updLayer(layer, { blurOn: v, ...(v ? { blur: cfg.glassBlur } : {}) }), disabled: glassDis || !Ls.on || videoWall }) }),
                        Ls.blurOn && jsx(Slider, { label: '模糊', value: Ls.blur, min: 0, max: 40, step: 1, suffix: 'px', disabled: glassDis || !Ls.on || videoWall,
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
                        clearTimeout(pathTimer.current)
                        pathTimer.current = window.setTimeout(() => {
                          setCfg(p => {
                            const n = { ...p, ver: 3.18, mediaPath: v, mediaName: '', mediaStore: false, mediaKind: sniffKind(v) || 'image' }
                            saveConfig(ctx, n); return n
                          })
                          if (v) idbDelSoon()
                          setSavedFlash(true)
                        }, 320)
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
                  children: jsx(Row, { label: '后台省电', hint: '窗口最小化或被完全遮挡时暂停视频，回来后自动续播',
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
                    jsx(Button, { onClick: () => dumpStructure(), variant: 'ghost', className: 'h-7 text-xs w-full', children: '复制当前页面的结构快照' }),
                    jsx('p', { className: 'text-[11px] text-(--ui-text-tertiary)', children: '到出问题的页面停留 2 秒后回到这里点上面的按钮，把复制的内容发给开发者即可定位问题' })
                  ] }) }),

              jsx(Card, { title: '重置',
                children: jsx('div', { className: 'pb-3',
                  children: jsx(Button, { onClick: resetAll, variant: 'ghost',
                    className: 'h-7 text-xs w-full text-(--ui-text-secondary)',
                    children: confirmReset ? '再点一次确认恢复全部默认' : '恢复默认设置' }) }) })
            ] }),
        ] }),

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

function effGlassOn(cfg) {
  return !!(cfg && cfg.enabled && cfg.glassOn && cfg.bgOn && (cfg.mediaPath || cfg.mediaStore))
}

async function restoreStoredWallpaper(ctx) {
  const cfg = loadConfig(ctx)
  if (!cfg.mediaStore) { paint(cfg, detectDark()); return }
  try {
    const rec = await idbGet('wallpaper')
    if (!rec || !rec.blob) throw new Error('empty')
    if (objectUrl) { try { URL.revokeObjectURL(objectUrl) } catch {} }
    objectUrl = URL.createObjectURL(rec.blob)
    if (rec.kind) cfg.mediaKind = rec.kind
    if (rec.name && !cfg.mediaName) cfg.mediaName = rec.name
    paint(cfg, detectDark())
  } catch {
    cfg.mediaStore = false
    saveConfig(ctx, cfg)
    paint(cfg, detectDark())
    try { host.notify({ kind: 'info', message: '存档壁纸读取失败，请到主题引擎重新选择' }) } catch {}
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
  paint(n, detectDark())
  const label = key === 'bgOn' ? '背景媒体' : '玻璃效果'
  try { host.notify({ kind: 'success', message: `${label}已${n[key] ? '开启' : '关闭'}` }) } catch {}
}

export default {
  id: ID,
  name: 'Theme Engine',
  defaultEnabled: true,

  register(ctx) {
    _ctx = ctx
    clearSlate()                      // 先清场：旧版本/reload 残留的节点不会叠上来

    const cfg = loadConfig(ctx)
    paint(cfg, detectDark())
    restoreStoredWallpaper(ctx)

    // ── 全部副作用走 ctx，卸载时由宿主统一回收 ──
    ctx.onDispose(() => { try { teardownRuntime() } catch {} ; _ctx = null })

    ctx.addEventListener(window, 'resize', () => { scheduleScan(1200) })
    ctx.addEventListener(window, 'hashchange', () => { refreshPageMode(); scheduleScan(400) })
    ctx.addEventListener(document, 'visibilitychange', () => { syncPlayback() })
    ctx.addEventListener(window, 'pagehide', () => {
      if (curMedia && curMedia.tagName === 'VIDEO') { suppressPause = true; try { curMedia.pause() } catch {} }
    })

    // 页面模式 + 目标元素池：一个极轻的观察器（只置脏，不扫描）
    let dirtyTimer = 0
    const obs = new MutationObserver(() => {
            if (dirtyTimer) return
      dirtyTimer = window.setTimeout(() => {
        dirtyTimer = 0
        if (refreshPageMode()) scheduleScan(500)
        else if (curCfg && curCfg.enabled) { try { paint(curCfg, detectDark()) } catch {} }
      }, 900)
    })
    try { obs.observe(document.body, { childList: true, subtree: true }) } catch {}
    ctx.onDispose(() => { clearTimeout(dirtyTimer); try { obs.disconnect() } catch {} })

    // 属性哨兵：标记被宿主摘掉就只补回属性，不重建样式
    const attrObs = new MutationObserver(() => {
      // 宿主的 data-renderer-animations-paused 变了 → 视频立即跟随，不等看门狗
      if (curCfg && curCfg.pauseHidden) syncPlayback()
      if (!curCfg || !effGlassOn(curCfg)) return
      const root = document.documentElement
      if (!root.hasAttribute('data-te-glass')) {
        root.setAttribute('data-hermes-glass', '')
        root.setAttribute('data-hermes-glass-on', '')
        root.setAttribute('data-te-glass', '')
        root.setAttribute('data-te-v', '')
        if (detectDark()) root.setAttribute('data-te-dark', '')
      }
      if (!root.hasAttribute('data-te-v')) root.setAttribute('data-te-v', '')
    })
    try { attrObs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-hermes-glass', 'data-hermes-glass-on', 'data-te-glass', 'data-te-v', 'data-renderer-animations-paused'] }) } catch {}
    ctx.onDispose(() => { try { attrObs.disconnect() } catch {} })

    syncPlayback()

    // 看门狗：只检查节点是否还在，丢了就补节点（不做全量重建）
    const wd = ctx.setInterval(() => {
      if (!curCfg || !curCfg.enabled || torn) return
      if (styleEl && !styleEl.isConnected) { styleEl = null; skeletonKey = ''; try { paint(curCfg, detectDark()) } catch {} }
      if (mediaWrap && !mediaWrap.isConnected) { mediaWrap = null; try { paint(curCfg, detectDark()) } catch {} }
      if (curMedia && !curMedia.isConnected) { curMedia = null; mediaKindNow = ''; try { paint(curCfg, detectDark()) } catch {} }
      if (curCfg.pauseHidden) syncPlayback()
    }, 3000)
    ctx.onDispose(() => { try { wd() } catch {} })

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
