# PaperNeuron · 论文精读与知识图谱

**简体中文** · [English](./README.en.md) · [完整使用手册](./docs/guide.zh-CN.md) · [更新说明](https://github.com/justlikethis1/PaperNeuron/releases/tag/v0.1.5)

PaperNeuron 让你把一篇论文里的公式连到另一篇论文的推导，并在连线上写下两者的关系。你可以从 PDF 摘录带页码的证据，用 Markdown 整理笔记，再从二维画布或三维星图回到具体段落。**本地阅读和建图不需要账户、云端数据库或模型密钥。**

**[下载 Windows x64 免安装版 · v0.1.5（34.6 MiB）](https://github.com/justlikethis1/PaperNeuron/releases/download/v0.1.5/PaperNeuron-0.1.5-win-x64.zip)** · [SHA-256 校验文件](https://github.com/justlikethis1/PaperNeuron/releases/download/v0.1.5/PaperNeuron-0.1.5-win-x64.zip.sha256) · [从源码运行](#从源码运行)

![内置三维星图：五篇论文、一条待验证的假说及它们之间的关联](./docs/images/star-map.png)

## 第一次使用

1. **启动**：在 Windows 10/11 x64 上将下载的 ZIP **全部解压**，双击 `PaperNeuron.exe`。保留旁边的 `app` 文件夹，不需要另装 Node.js。浏览器会打开 `http://127.0.0.1:4196`，推荐最新版 Edge 或 Chrome。启动器尚未签名，可先[核对校验值](#校验下载)。
2. **试用示例**：首次打开是空白的「我的网络」。点击「切回原星图」，在索引中打开 **MeanFlow**，将鼠标移到第二个公式上，查看右侧高亮的教学代码。点击「推导」可切回分步说明。
3. **建立自己的网络**：返回总览，点击「进入我的网络」。拖入 PDF 或 Markdown，或点击「添加论文」录入标题、DOI、arXiv 编号或链接。依次点击两张卡片的「关联」，填写关系名称和依据。
4. **退出**：先保存编辑、关闭网页，再在启动窗口点「停止并退出」。关闭浏览器标签页不会停止本机服务。

![MeanFlow 精读工坊：左侧是笔记和公式，右侧高亮该公式对应的第 2 至 4 行代码](./docs/images/workshop.png)

## 从原文到跨论文关联

| 研究任务 | 操作 |
| --- | --- |
| 核对一条结论 | 打开「编写精读章节」，搜索本机 PDF，选中文字作为引文，记录页码、分析和表格。扫描件需先做 OCR。 |
| 比较两个推导 | 在「并排比较」中选另一篇论文，依次点击两边公式旁的圆形手柄。保存关联后，可从「查看起点 / 终点」跳回原公式。 |
| 按项目组织资料 | 创建独立网络，拖动卡片、筛选标签，按 `/` 搜索标题、作者、编号或章节。二维模式不依赖 WebGL。 |
| 跟踪待验证的想法 | 按 `Alt+G` 放置假说。找到对应的 arXiv 论文后，可激活该节点，保留原笔记和关联。 |

**让笔记中的公式可连接**：在「编辑笔记」里将两个 `$$` 分别放在独立行。相同公式建议使用不同的小标题，便于修改后追踪原来的连线。

```markdown
## 从噪声到数据的线性路径

$$
x_t = (1-t)x_0 + t x_1
$$
```

内置示例包括 Flow Matching、SiT、MeanFlow、DepthFM 和 Lotus。推导、代码行映射与交互算例来自预先编写的教学材料，不会为导入的任意论文自动生成。自写章节中的公式可「摘录到笔记」并保存后再连线。

**导入限制**：每份 PDF 最多 32 MiB、500 页、300 万字符；单个 Markdown 文件最多 2 MiB。每个网络最多 500 个节点、6,000 条关联。PDF 提取的是文字，分栏、公式和图表请对照原件核查。

## 数据、备份与升级

- **数据在浏览器里，不在解压目录。** 网络与笔记保存在当前站点的 localStorage，PDF 提取文本保存在 IndexedDB。更换浏览器配置、地址或端口会看到不同的数据。请避免无痕模式，不要清除站点数据。
- **每个网络单独备份。** 用「本地备份」导出 ZIP。归档包含可编辑的 Markdown、JSON、章节和引文，未经加密，不包含原 PDF 或全文缓存。请另存原 PDF。恢复会替换目标网络，试恢复时先切换到新建空网络。
- **升级前先备份。** 关闭旧版网页和启动器，再将新版解压到新目录。使用原浏览器配置和地址，原资料可见时不需要恢复。遇到索引损坏或目录写入中断，按[恢复说明](./docs/guide.zh-CN.md#数据备份与扩展)操作。
- **联网由你决定。** 查询编号会联系 arXiv 或 Crossref；读取 arXiv 全文需另行点击。免安装版关闭模型辅助。源码版可[自行配置](./docs/guide.zh-CN.md#模型辅助与后端)，发送选段前需逐次确认；使用云模型时选段会离开本机。

## 从源码运行

前端使用 React、TypeScript 和 Vite，三维视图基于 Three.js；PDF.js 负责本地文本提取，KaTeX 渲染公式。运行源码需要 Git 和 **Node.js 22.18.0 或更高版本**：

```sh
git clone https://github.com/justlikethis1/PaperNeuron.git
cd PaperNeuron
npm ci
npm run build
npm start
```

打开 `http://127.0.0.1:4196`。开发时可改用 `npm run dev`，以终端显示的地址为准。服务面向单用户本机使用，请勿向公网转发端口。

### 测试与打包

```sh
npm test
npx playwright install chromium
npm run test:e2e
```

在 Windows x64 上使用官方 Node.js 和 .NET Framework 4.x 编译器运行 `npm run package:win`，再运行 `npm run test:win` 验证实际 ZIP。打包需要联网核对运行时与第三方许可；测试前请释放 4196 端口。详见[构建与分发](./docs/guide.zh-CN.md#制作和分发发行包)。

### 校验下载

在下载目录运行以下 PowerShell 命令。输出应与下方 v0.1.5 的 SHA-256 一致（忽略大小写）。校验值用于检查文件内容，不代替发布者签名。

```powershell
(Get-FileHash -Algorithm SHA256 .\PaperNeuron-0.1.5-win-x64.zip).Hash
```

`32919a870e6e17b56c67dbe747259211ac4722a413f9da330d16687c52dd794a`
