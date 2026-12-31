<div align="center">

<img src="build/icon.png" width="80" height="80" alt="桌屿应用图标" />

# DeskIsle · 桌屿

**给今天的学习，留一张安静的书桌。**

在 Windows 上安排任务、专注计时、整理笔记。无需注册，学习记录保存在本机。

[快速开始](#start) · [工作区与备份](#data) · [插件开发](PLUGIN-DEVELOPMENT.md) · [隐私说明](PRIVACY.md)

</div>

![桌屿的雪山书房，左下角显示专注倒计时](docs/assets/showcase_immersive_snow.jpg)

## 从一件待办开始

比如，今天想读完一本书的第三章。

1. **列出任务。** 在「待办与计划」里添加“读完第三章”，拆成阅读、摘录和复述三个子任务。如果已经建了长期阅读计划，可以把任务关联到计划。
2. **开始专注。** 从这条待办启动番茄钟，选一处窗景，调低音乐，叠加一点雨声。按 `Esc` 可以退出沉浸画面，计时仍会继续。
3. **整理思路。** 在「知识笔记」用 Markdown 写下要点，输入 `[[` 关联已有笔记、思维导图或流程图。想换个角度看章节结构，可以把大纲转成思维导图。
4. **收尾。** 勾选完成的任务，在「签到打卡」记下今天的收获。回到首页就能看到专注时长和待办进度。

## 把工作台调成自己的样子

| 想做的事 | 在桌屿里怎么做 |
| --- | --- |
| 只留下常用工具 | 在插件中心开关、排序六个内置模块，再到首页拖动卡片、调整宽高 |
| 换个学习环境 | 从 6 张静态壁纸和 4 个动态场景中选择，也可以导入本地图片、视频或 Wallpaper Engine 视频壁纸 |
| 一边读资料一边计时 | 开启置顶悬浮计时窗，在其他应用上方查看或暂停计时 |
| 减少声音干扰 | 在 Windows 上开启勿扰模式，暂时静音其他应用的音频会话 |
| 整理图文资料 | 使用公式、代码块、表格与双向链接，导出 PNG 或 SVG 图表 |
| 复习和养成习惯 | 把内置的艾宾浩斯闪卡、每日喝水与微习惯固定到首页 |

按 `Ctrl + K` 搜索内容或执行命令。按 `Alt + 1` 回首页，其余数字键按当前模块顺序切换。

<a id="start"></a>

## 快速开始

### 使用 Windows 发行包

如果当前仓库的 **Releases** 已发布版本，请按使用方式选择一个 x64 文件。下表中的 `<版本>` 代表实际版本号。

| 文件 | 使用方式 |
| --- | --- |
| `DeskIsle-<版本>-Setup.exe` | 跟随安装向导选择目录，创建快捷方式 |
| `DeskIsle-<版本>-portable.exe` | 直接运行，默认在程序旁创建 `WorkbenchData` |
| `DeskIsle-<版本>-win-x64.zip` | 完整解压后运行 `DeskIsle.exe` |

### 从源码运行

开发环境使用 Node.js 22 和 npm。在项目根目录执行以下命令。

```sh
npm ci
npm run dev
```

开发脚本会启动 Vite、构建 Electron 主进程和预加载脚本，然后打开桌屿。修改主进程代码后，重新运行开发命令。

<a id="data"></a>

## 工作区与备份

在「设置与备份 → 本地数据与备份」查看当前目录。安装版和 ZIP 版的新工作区默认位于系统文档目录下的 `DeskIsle`，便携版默认使用程序旁的 `WorkbenchData`。

| 路径 | 内容 |
| --- | --- |
| `notes/`、`assets/` | Markdown 笔记和插入的图片 |
| `mindmaps/`、`flowcharts/` | JSON 格式的思维导图和流程图 |
| `.workbench/workbench.sqlite` | 签到、待办、长期计划、专注记录、插件数据和检索索引 |
| `plugins/` | 本地插件的清单和页面 |
| `wallpapers/`、`sounds/` | 自行导入的壁纸和音频 |

**换电脑或迁移旧工作区时**，先在原应用中选择「导出 ZIP 备份」，再在桌屿中选择「从 ZIP 恢复」。恢复会替换当前工作区的受管目录，应用会先备份原有数据。主题和计时偏好等应用设置单独保存在用户配置目录下，工作区备份不包含这份配置。

## 插件与联网功能

- 插件由 `manifest.json` 和 HTML 页面组成，运行在沙箱中。安装前请检查来源及所申请的权限，特别是笔记和待办读取权限。
- 「AI 插件工坊」在本地生成提示词。你可以自行复制给 AI 工具，再把返回的 JSON 或 HTML 粘贴回来安装。使用示例见[插件开发指南](PLUGIN-DEVELOPMENT.md)。
- 本地构建默认使用内置插件，未配置发布仓库时不会检查在线更新。联网条件和数据范围见[隐私说明](PRIVACY.md)。

## 开发与发布

桌屿使用 Electron、React、TypeScript 和 Zustand。主进程与本地存储位于 `electron/`，界面模块位于 `src/modules/`，跨进程接口定义在 [workbench.ts](src/types/workbench.ts)。

| 命令 | 用途 |
| --- | --- |
| `npm run typecheck` | 检查渲染进程和主进程类型 |
| `npm test` | 运行 Vitest 测试 |
| `npm run build` | 构建前端和 Electron 代码 |
| `npm run dist` | 在 Windows 上生成安装版、便携版和 ZIP，输出到 `release/` |

[发布工作流](.github/workflows/release.yml)在推送 `v*` 标签时构建 Windows x64 发行包，生成 `SHA256SUMS.txt` 与 `latest.json`，并发布到当前仓库。标签版本应与 `package.json` 一致。

本地构建可用 `DESKISLE_REPOSITORY` 指定更新仓库，GitHub Actions 会自动使用当前仓库。插件目录可通过 `DESKISLE_PLUGIN_REPOSITORY` 单独配置，工作流从同名仓库变量读取。两项都使用 `所有者/仓库名` 格式，构建后生效。

## 许可

源码采用 [MIT 许可证](LICENSE)。媒体素材另有来源与使用条件，公开分发前请查看[素材授权说明](ASSETS-LICENSE.md)，尤其是动态壁纸的再分发范围。Windows 构建与校验说明见[发行文件校验](CODE_SIGNING_POLICY.md)。
