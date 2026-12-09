# Hermes 主题引擎（Theme Engine）

Hermes Agent 桌面端的美化插件：壁纸 + 分区玻璃效果 + 文字可读性增强。

当前版本 **v4.0.0**（`theme-engine/plugin.js`）—— 适配 Hermes 1.0.0 的全新 Redesign 壳。

> 分支说明：v3.18（性能重写）**未采用**，源码留在 `_archive/plugin.v3.18.unshipped.js`。
> 原因：它把配置存成对象（单层 JSON），而 v3.17 读的是双层编码字符串，两边格式不兼容；
> 回滚后旧版读不出配置 → 回落默认值 → 又把默认值存回去，配合下面那条「存档失败即写盘」把用户配置反复覆盖。
> 在拿到可靠的回归方案前不要再装。

## 功能

### 背景媒体
- 图片 / 视频壁纸，类型自动识别（按扩展名 + MIME，识别失败自动换方向重试）
- **选路径…**：走宿主原生文件对话框，只记绝对路径，不复制文件（推荐，尤其大视频）
- **选择文件…**：把文件本体存进 IndexedDB（重启 / 切页 / 重载后自动恢复）；239MB 级视频不要走这条
- 也可手填本地路径或网址
- 壁纸不透明度 / 模糊（带边缘补偿）/ 填充方式 / 兜底颜色
- 遮罩（自动跟随深浅色 / 加深 / 提亮）
- 视频后台省电：窗口隐藏时暂停

### 玻璃效果（全局 / 独立双模式）
- **全局模式**：一套参数（界面不透明度 + 全局模糊 + 色彩饱和）应用到所有分区
- **独立模式**：9 个分区各自调不透明度 + 模糊，分区选中时界面闪蓝框高亮范围

| 分区 | 覆盖范围（选择器经真实 DOM 验证） |
|---|---|
| 对话区 | 主内容底色、代码卡片（`--ui-chat-surface-background` 及 editor-surface 类） |
| 左侧栏 | 会话列表（sidebar-surface 类，排除 aside；`[data-slot=sidebar]`、`[data-tree-group]`） |
| 右侧栏 | 右侧文件树 / 资料面板（`aside` 元素，同类名但用 `:not(aside)` 与左栏分离） |
| 输入区 | 底部输入框与 HUD 玻璃带（`--dt-card`、`[data-hud-glass]`） |
| 消息气泡 | 气泡、卡片、小弹窗（`--ui-chat-bubble-background`、`--dt-user-bubble`、`--ui-card`） |
| 设置界面 | 软件设置等全屏浮层卡片 + 浮层内导航列（`[data-overlay-surface]` 子树） |
| 终端 | 内嵌终端（`--ui-terminal-surface-background`） |
| 对话框 | 模态弹窗、时间线气泡（`[data-slot=dialog-content]` 等） |
| 菜单浮层 | 右键菜单、下拉、选择器（`dropdown/select/popover-content`） |

- 看板等非聊天整页：几何兜底扫描自动接管（面积 ≥40% 且背景不透明或带渐变的元素），归设置界面层

### 文字可读性
- **文字对比度**：四级文字色向纯黑（浅色主题）/ 纯白（深色主题）插值，纯 CSS 色阶无竞态
- **文字光晕**：`paint-order: stroke fill` 反向色描边

### 其他
- 深浅色自动跟随（MutationObserver + matchMedia）
- 自定义 CSS、配置导出导入（剪贴板）、二次确认恢复默认
- 命令面板：打开设置 / 玻璃开关 / 背景开关 / 界面结构快照

## 安装

```
%LOCALAPPDATA%\hermes\desktop-plugins\theme-engine\plugin.js
```

复制 `theme-engine/plugin.js` 到上述路径，然后 `Ctrl+K` → 重载桌面插件即可，反复重载不会叠层。

## 存储与安全（v3.17.4 加固，改动前必读）

- 启动先做 **IndexedDB 写入探针**（3 秒超时）：只有真能写才算「存储可用」
- 存档读不出来时 **只改内存、绝不写盘**——旧版会 `mediaStore=false` + `saveConfig`，等于把「有壁纸」写成「没壁纸」，然后整套玻璃失效
- 「选择文件…」存档失败时 **放弃本次操作**（当前壁纸不动）。旧版会把 `mediaPath` 清空，一次误点就没了
- 所有 IndexedDB 操作带超时，不再无限挂起
- 壁纸建议用「选路径…」：存档 = 把整个视频复制进 IndexedDB，239MB 的片源会拖慢启动且更容易写失败

## 稳定性要点（与宿主对抗的坑）

- 宿主 `translucency.ts` 会响应式 toggle `data-hermes-glass` 属性 → 本插件规则用自有标记 `data-te-glass` + `data-te-v`，属性哨兵自动补回
- `body { background: var(--ui-chat-surface-background) }` 会把对话区变量染到全窗口 → `background` 简写 + `!important` 压制
- 浮层遮罩 `[data-overlay-surface]` 自带 backdrop-filter，形成「背景采样根」使卡片模糊失效 → 显式禁掉
- `sidebar-wrapper` 是全屏宽包装（shadcn），挂模糊会糊全屏 → 左栏用 `[data-slot=sidebar]`
- `--dt-user-bubble` 是 `--ui-chat-bubble-background` 的别名，但类名不同 → 模糊选择器两个都要挂
- **视频壁纸 + backdrop-filter 模糊会让每个分区每帧重采样**（宿主 `styles.css` 记为 #121910 同类故障）→ 视频壁纸时把「全局模糊强度」设 0

## 目录

```
theme-engine/          当前版本插件（安装这个）
theme-engine/plugin.v3.17.bak.js   v3.17 原始备份（字节级回滚用）
_archive/plugin.v3.18.unshipped.js v3.18 未采用版本（配置格式不兼容，勿装）
```

## 版本史

- v4.0.0 适配 Hermes 1.0.0（Redesign／portal 壳，`:root[data-shell='portal']`）：
  - 宿主把窗口底色从 `--ui-*` 改成自绘 artwork 层（`--artwork-paint` = 面纱 + 装饰图 + 画布底色，每个 painter 用 `background-attachment: fixed` 且不透明），v3 的 `--ui-*` 覆盖被 `tokens/bridge.css` 反向映射，所以整片界面不透。现在先掐掉 `--artwork-image / --artwork-over / --artwork-panel-noise / --artwork-stage-noise` 并把 `--portal-surface-canvas` 归零，再按分区改写 `--portal-*` 角色（stage / stage-veil / sidebar / sidebar-panel / page / settings-card / surface-card / collection / composer-fill / surface-elevated / surface-floating）。
  - 新增底衬层 `#te-base`（`--portal-skin-window` → `--theme-background-seed`）：body 底色归零后透出来的是 Electron 白窗口底，不垫一层主题色，浅壁纸下整窗会发白、输入框变白胶囊。
  - 分区不透明度做 1.0.0 补偿（×2.5，下限 10%，上限 92%）：v3 时代的低值是为「叠在宿主底色上」调的，新壳没有那层底，按原值会全透、文字压壁纸。
  - 新增分区容器直覆盖与模糊：`.portal-sidebar`、`[data-slot='global-nav']`、`[data-page-surface]`、`[data-tour='overlay-nav']`、`.page-sidebar-panel`、`[data-pane-host]`、`[data-room-composer-surface]`、`[data-portal-composer]`、`.portal-card`、标题带与状态栏。
  - 页面判定改用 `[data-page-surface]` / `[data-overlay-surface]` 可见性（旧的 `composer-root` / `aui_thread-viewport` 选择器在 1.0.0 上会恒判否，导致兜底扫描把聊天页当页面处理）。
- v3.19.0 生命周期与扫描调度：定时器 / 监听器 / 观察器全部可回收，重载多次仍只有一份壁纸层、一份样式表；兜底扫描改为路由与可见性变化触发（不再挂 body 的 childList 观察器），元素上限 1200；修复兜底样式在二次扫描时被整体清空导致的页面闪回不透明
- v3.17.4 存储加固：IndexedDB 写入探针 + 超时、存档失败不写盘、选文件失败不改配置、新增「选路径…」、媒体标签只显示文件名
- v3.17.3 一次性修复版（含本机路径硬编码与诊断日志，仅用于救场，已被 3.17.4 取代）
- v3.17 用户气泡模糊修复（--dt-user-bubble 别名）
- v3.16 浏览器实测重写全部分区选择器；浮层遮罩采样根修复
- v3.15 侧栏局部容器、浮层导航列归属设置层
- v3.14 文字对比度纯 CSS 色阶 + 文字光晕
- v3.13 自有双标记 + 属性哨兵（偶发失效根治）
- v3.12 源码定位 OverlayView 卡片划归设置界面层
- v3.11 可见性路由判定
- v3.10 设置层目标移交气泡层
- v3.9 页面路由重定向
- v3.8 兜底扫描覆盖背景图/渐变
- v3.7 结构快照诊断
- v3.6 body 背景简写压制
- v3.5 壁纸 IndexedDB 存档 + 几何兜底扫描
- v3.4 页面级背景类纳入分区
- v3.3 全局/独立双模式、文字加深
- v3.2 全透明默认、壁纸饱和
- v3.0–3.1 全面重构：分区体系、自动识别
- v2.x（bg-video）英文 UI 初版
