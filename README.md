<div align="center">

<img src="build/icon.png" alt="DeskIsle Logo" width="96" height="96" />

# DeskIsle · 桌屿

### 免费开源的本地 4K 沉浸自习室 & 模块化桌面工作台

**本地优先 · 无需注册 · 六大模块自由组合 · AI 插件工坊**

[![Windows x64](https://img.shields.io/badge/Windows-10%20%2F%2011%20x64-2563eb?style=flat-square)](#download)
[![4K](https://img.shields.io/badge/4K-6%20静态%20%2B%204%20动态-059669?style=flat-square)](#gallery)
[![MIT](https://img.shields.io/badge/License-MIT-6366f1?style=flat-square)](LICENSE)
[![Local](https://img.shields.io/badge/数据-本地存储-d97706?style=flat-square)](#privacy)

**[⬇️ 下载与安装](#download)** · **[✨ 核心亮点](#highlights)** · **[🖼️ 4K 实景预览](#gallery)** · **[🤖 AI 造插件](#ai-plugin)** · **[📦 六大模块](#modules)** · **[❓ 常见问题](#faq)**

<br />

<img src="docs/assets/showcase_immersive_snow.jpg" alt="DeskIsle 4K 沉浸自习室" width="100%" />

*选一处窗景，混入雨声与轻音乐，开始 25 分钟专注。轻移鼠标或按 `Esc` 可以退出沉浸画面，计时仍会继续。*

</div>

---

<a id="download"></a>

## ⬇️ 下载与安装

**[前往 DeskIsle Releases](https://github.com/pretextQ/DeskIsle/releases)** · **[下载源码 ZIP](https://github.com/pretextQ/DeskIsle/archive/refs/heads/main.zip)** · **[从源码运行](#development)**

在 Releases 中展开对应版本的 **Assets**，按下表选择 Windows x64 文件。如果列表为空，可以先下载源码，按下方的开发者指南启动桌屿。

| 版本 | 文件名 | 适合怎么用 |
| :--- | :--- | :--- |
| 🗂️ 免安装解压版 | `DeskIsle-<版本>-win-x64.zip` | 完整解压后双击 `DeskIsle.exe` |
| 🎒 单文件便携版 | `DeskIsle-<版本>-portable.exe` | 直接运行，默认在程序旁创建 `WorkbenchData`，方便随 U 盘携带 |
| 🖥️ 安装版 | `DeskIsle-<版本>-Setup.exe` | 按向导选择安装路径，创建桌面和开始菜单快捷方式 |

<details>
<summary><b>🔄 换电脑或升级前，如何备份学习记录？</b></summary>

1. 打开「设置与备份 → 本地数据与备份」，点击「导出 ZIP 备份」。
2. 把备份文件复制到目标电脑，打开桌屿，确认当前工作区目录。
3. 选择「从 ZIP 恢复」。恢复会替换当前工作区内的笔记、任务、插件和统计记录，桌屿会先备份原有数据。

安装版将偏好保存在应用配置目录中。便携版使用程序旁的 `DeskIsle.config.json`。迁移便携版时，请先退出应用，再一起复制程序、配置文件和 `WorkbenchData` 文件夹。默认工作区跟随程序移动，手动选择的其他目录保留绝对路径。旧便携版如果没有独立配置文件，首次升级后请在设置中重新选择原来的自定义目录。

### 从 DeskSill 迁移

DeskIsle 使用独立的工作区和配置。请先在 DeskSill 的设置中确认数据目录，导出备份并退出旧应用。将整个工作区复制到新目录，在 DeskIsle 的「设置 → 本地数据与备份 → 更换数据目录」中选择副本。核对笔记、待办和专注记录后再继续使用。请保留原目录，避免两个应用同时写入同一个数据库。

</details>

<details>
<summary><b>🛡️ 如何核对下载的文件？</b></summary>

从同一版本的 Releases 页面下载 `SHA256SUMS.txt`，按[发行文件校验说明](CODE_SIGNING_POLICY.md)核对文件名和 SHA-256 值。

</details>

---

<a id="highlights"></a>

## ✨ 为什么选择 DeskIsle？

从待办里挑出今天要读的一章，点一下就能开始专注。读完后，把笔记整理成思维导图，或用闪卡复习重点。任务、专注记录和学习资料都留在自己的电脑上。

### 1. 🪟 4K 沉浸专注自习室

- **6 款精选 4K 静谧书房壁纸**　雪山书房、京都樱庭、雨山暖灯、晨雾林屋、晴夏海窗、星夜阁楼，搭配轻柔氛围动态微粒。
- **4 款 4K 自然实景动态壁纸**　樱花富士、蓝天碧海、晴空草坡、金秋静湖，固定机位，保留水波、云影与树叶的自然变化。
- **6 款自然环境音**　海浪拍岸、窗外细雨、山涧清泉、林间微风、篝火噼啪、夏夜虫鸣，可独立调音量。
- **沉浸音乐台与环境音混音**　内置 7 首精选离线专注纯音乐（列表/单曲/随机播放），支持多选导入本地音频，可与 6 款自然白噪音独立调音叠加。
- **Windows 进程级勿扰模式**　手动开启或随专注自动开启，暂时静音其他应用的音频会话，保留桌屿的音乐和环境音。
- **自定义场景**　从 Wallpaper Engine 创意工坊导入视频壁纸，或选用本地图片、视频和音频。
- **置顶计时窗**　在浏览器里查资料、读 PDF 时，随时查看进度、暂停或继续计时。

<a id="ai-plugin"></a>

### 2. 🤖 AI 插件工坊（不会写代码也能加功能）

觉得软件里还缺一个「考研倒数日」「英语单词听写本」「每日三问复盘」或「论文进度条」？

- 打开内置 **插件中心 → AI 插件工坊**，用大白话写下你想要的功能，勾选需要联动的数据权限。
- **一键复制专属提示词**，发给你平时用的任意 AI（DeepSeek / 豆包 / Kimi / ChatGPT / Claude / Cursor / Antigravity）。
- 将生成的 JSON 或单文件 HTML 粘回工坊，检查代码和权限，再点击安装。
- 在插件中心点击「放首页」，就能把常用插件变成工作台卡片。

> 桌屿内置 **🃏 艾宾浩斯闪卡** 和 **💧 每日喝水与微习惯**。工坊在本地生成提示词，复制到外部 AI 服务前，请检查是否包含个人路径或私密内容。

<div align="center">
  <img src="docs/assets/ai-agent-plugin-demo.png" alt="AI Agent 一键生成插件实测" width="92%" />
  <br />
  <sub>插件生成示例 · 复制提示词，生成 JSON，再回到工坊安装</sub>
</div>

### 3. 🧩 自由组合模块，定制 Bento 首页

- 每日签到、番茄钟、待办清单、知识笔记、思维导图、流程图 **6 大内置核心模块全部支持独立开关与自由排序**。
- **12 列自定义首页**　点击「自定义首页」，拖动内置卡片和插件，切换半宽、整行或不同高度。
- 只想用自习室？保留番茄钟就好。关闭其他模块后，已有记录仍会保存在本地。

### 4. 🔄 应用内检查更新

通过本仓库发布工作流构建的版本会从 DeskIsle Releases 检查更新。你可以在设置中关闭自动检查，也可以手动选择下载线路。安装前会校验 SHA-256。

---

<a id="gallery"></a>

## 🖼️ 4K 沉浸自习室实拍

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/assets/showcase_live_fuji.jpg" alt="樱花富士 4K 动态壁纸" width="100%" />
      <br /><sub>🌸 <b>樱花富士</b>（4K 自然动态）</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/assets/showcase_live_ocean.jpg" alt="蓝天碧海 4K 动态壁纸" width="100%" />
      <br /><sub>🌊 <b>蓝天碧海</b>（4K 自然动态）</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/assets/showcase_live_meadow.jpg" alt="晴空草坡 4K 动态壁纸" width="100%" />
      <br /><sub>🌿 <b>晴空草坡</b>（4K 自然动态）</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/assets/showcase_live_autumn.jpg" alt="金秋静湖 4K 动态壁纸" width="100%" />
      <br /><sub>🍁 <b>金秋静湖</b>（4K 自然动态）</sub>
    </td>
  </tr>
</table>

> 🎬 [查看随项目提供的壁纸与视频](resources/media/wallpapers/) · [素材来源与授权](ASSETS-LICENSE.md)

---

<a id="modules"></a>

## 📦 六大核心模块一览

| 模块 | 核心能力 | 适合人群 |
| :--- | :--- | :--- |
| **📅 每日签到** | 一键打卡记录心情与学习心得、连续签到统计、365 天 GitHub 风格学习热力图 | 考研 / 考公 / 自律打卡 |
| **🍅 番茄钟专注** | 倒计时 / 正计时、4K 沉浸全屏自习室、置顶悬浮迷你计时窗、7 首精选纯音乐、音乐与环境音混音、Windows 进程级勿扰模式、液态玻璃 UI、绑定待办自动计入专注时长 | 深度学习 / 写论文 / 居家办公 |
| **✅ 待办与计划** | 每日待办 + 飞书风格长期计划表，支持列表外置快捷修改分类/截止日期/优先级、多维排序、子任务拆分、一键加入今日与多维完成度统计 | 每日任务规划、长期目标追踪与复盘 |
| **📝 知识笔记** | 所见即所得 Markdown 编辑器、`/` 快捷命令菜单、LaTeX 数学公式、代码高亮、`[[双向链接]]`、本地图片直接粘贴 | 课堂笔记 / 技术文档 / 知识库 |
| **🧠 思维导图** | 类 XMind 快捷键（`Tab` 子节点 / `Enter` 同级节点）、自由缩放拖拽、**与 Markdown 一键互转**、高清 PNG/SVG 导出 | 梳理知识框架 / 读书笔记 |
| **🔀 流程图** | 可视化拖拽节点连线、自动美化排版（Dagre）、分组框、高清 PNG/SVG 导出 | 算法逻辑 / 业务流程 / 毕设画图 |

> 🎨 浅色、深色、跟随系统三种外观，搭配海屿晴蓝、星河靛蓝、森语翠绿三套主题色。按 `Ctrl + K` 即可打开全局搜索与命令面板。

---

<a id="privacy"></a>

## 🔒 数据保存在自己手里

- **本地文件**　笔记以标准 Markdown 保存，可以直接用 Obsidian 或 VS Code 打开。思维导图和流程图以 JSON 保存。
- **本地工作区**　安装版和 ZIP 版默认使用系统文档目录下的 `DeskIsle`。在「设置与备份」中可以查看或更换目录。
- **离线使用**　签到、计时、待办、笔记和绘图无需登录。在线更新、远程插件目录和外部服务的联网范围见[隐私说明](PRIVACY.md)。

<details>
<summary><b>📂 查看本地数据目录结构</b></summary>

```text
DeskIsle/                       # Windows 便携版位于 exe 同级 WorkbenchData/ 目录
├── .workbench/workbench.sqlite # 签到、待办、番茄钟、插件存储与检索索引
├── notes/                      # 标准 Markdown 笔记（随时可用 VS Code / Obsidian 打开）
├── mindmaps/                   # .mindmap.json 思维导图
├── flowcharts/                 # .flowchart.json 流程图
├── assets/                     # 笔记中粘贴的本地图片
├── plugins/                    # 零编译本地插件目录（每个插件独立文件夹）
├── wallpapers/                 # 你自定义导入的视频 / 动图 / 壁纸
└── sounds/                     # 你自定义导入的白噪音 / 轻音乐
```

</details>

---

<a id="faq"></a>

## ❓ 常见问题

<details>
<summary><b>1. 下载的 ZIP 里面找不到 DeskIsle.exe？</b></summary>

GitHub 的「Code → Download ZIP」提供项目源码。请到 [Releases](https://github.com/pretextQ/DeskIsle/releases) 查找文件名以 `-win-x64.zip` 结尾的发行包，或按下方步骤从源码运行。

</details>

<details>
<summary><b>2. 软件需要付费或注册账号吗？</b></summary>

桌屿免费开源，无需注册。若将插件提示词发给外部 AI 服务，账号和费用由该服务决定。

</details>

<details>
<summary><b>3. 怎么导入自己的动态壁纸（比如 Wallpaper Engine 的视频）？</b></summary>

进入「番茄钟 → 切换专注场景」，选择「导入自定义壁纸」。

- 如果你电脑装了 Steam 的 **Wallpaper Engine**，可以直接点「从 Wallpaper Engine 导入」，自动扫描创意工坊里的视频壁纸。
- 也可以直接选择本地的 `.mp4` / `.webm` / `.gif` / `.jpg` / `.png` 文件。

</details>

<details>
<summary><b>4. 勿扰模式会把桌屿自己的音乐也静音吗？</b></summary>

Windows 勿扰模式会排除桌屿进程，音乐与白噪音可以继续播放。关闭勿扰或退出应用时，桌屿会尝试恢复之前的静音状态。

</details>

<details>
<summary><b>5. 有 Bug 或想要新功能去哪里反馈？</b></summary>

欢迎在 [GitHub Issues](https://github.com/pretextQ/DeskIsle/issues) 反馈问题或建议。分享插件时，请附上功能、用法和所需权限。

</details>

---

<a id="development"></a>

## 🛠️ 开发者指南（源码构建与二次开发）

<details>
<summary><b>点击展开本地开发、测试与打包命令（Electron 34 + React 19 + TypeScript + Vite）</b></summary>

```bash
# 1. 克隆仓库并安装依赖，请先安装 Node.js 22
git clone https://github.com/pretextQ/DeskIsle.git
cd DeskIsle
npm ci

# 2. 启动本地开发环境
npm run dev

# 3. 类型检查、单元测试与生产构建
npm run typecheck
npm test
npm run build

# 4. 打包 Windows 便携版、安装版和 ZIP
npm run dist
```

开发脚本会启动 Vite 并打开 Electron 窗口。修改主进程代码后请重新运行开发命令。Windows 打包结果位于 `release/`。

</details>

- **自动发布**　推送与 `package.json` 版本对应的 `v*` 标签后，[GitHub Actions](.github/workflows/release.yml) 会构建并发布 Windows x64 发行包、`SHA256SUMS.txt` 和 `latest.json`。
- **更新来源**　工作流自动绑定当前仓库。本地构建可以用 `DESKISLE_REPOSITORY` 指定更新仓库。
- **插件开发**　参阅[插件开发指南](PLUGIN-DEVELOPMENT.md)。未设置 `DESKISLE_PLUGIN_REPOSITORY` 时，插件中心默认展示内置插件。两个仓库变量均采用 `所有者/仓库名` 格式。

---

## 📄 开源协议与素材说明

- 本项目源码基于 **[MIT License](LICENSE)** 开源。
- 隐私与本地数据说明详见 **[PRIVACY.md](PRIVACY.md)**。
- Windows 发行文件校验详见 [CODE_SIGNING_POLICY.md](CODE_SIGNING_POLICY.md)。
- 内置实景动态壁纸、精选纯音乐与自然环境录音的来源与授权说明详见 **[ASSETS-LICENSE.md](ASSETS-LICENSE.md)**。

---

<div align="center">

**如果桌屿陪你度过了一段专注时光，欢迎给项目点一颗 ⭐ Star。**

</div>
