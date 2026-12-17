# DSH 聊天卡片

![DSH 聊天卡片：模型只填数据，卡片由插件画好。右侧是家谱树和网站运营看板](docs/images/hero.png)

**让 AI 给你选项和表单，但不让它替你按下发送。**

`show_chat_preview` 在 DSH Desktop 和 Web 的回复下方展示可选交互。工具立即返回，回复完成后即可看到卡片。预览内容保存在工具结果的元数据里，重新打开会话时可重建；模型只收到一句简短回执，所以大卡片不会被宿主截断，也不会重复占用上下文。

![五张卡片：组织架构图、杭州三日行程、季度销售对比、预算分配和发布进度](docs/images/gallery.png)

## 安装

需要 DSH 0.3.0-rc.2 或更高版本。桌面版用户运行：

```bash
dsh plugin --profile desktop add https://github.com/shuangquanhuang/dsh-chat-cards/releases/download/v1.3.0/dsh-chat-cards.tgz
```

网页版把 `desktop` 换成你的 profile 名称，通常是 `web`。安装后重启 DSH，然后对模型说“用卡片画一张组织架构图”。

更新时，在 [Releases](https://github.com/shuangquanhuang/dsh-chat-cards/releases) 查看最新版本号，替换上面安装命令里的版本号，重新运行后重启 DSH。不要用 `latest` 地址更新：地址不变时，DSH 会继续使用已安装的旧版本。

卸载：

```bash
dsh plugin --profile desktop remove dsh-chat-cards
```

## 为什么用它

- **不运行模型写的脚本。** 表单、图表和自动高度都由插件自带的代码处理，模型只提供内容、样式和数据。
- **卡片不能联网。** 预览在无同源权限的沙箱里渲染，不加载任何外部资源。
- **发送前看得到原文。** 带表单的卡片会列出完整消息，并标明“尚未发送”，点“确认发送”后原样发出，点“返回修改”可以继续改。只有按钮文字与消息完全相同的选项卡会点击即发。
- **填写内容逐项校验。** 选项、数值范围和文本长度都按事先声明的字段检查，不合格就不会发送。
- **权限实时生效。** 会话变为只读时，待确认的操作立即作废，恢复权限后也不会复活。
- **不会重复发送。** 每次发送都有固定编号，宿主只接受一次。刷新页面或换设备打开后，仍会显示“已发送”和回复状态。从发送队列撤回的消息可以重新发送。
- **提交后不能再改。** 确认和发送后，表单变为只读，避免卡片和已发送的内容对不上。取消确认、发送失败或撤回消息后，可以继续修改。
- **操作只能来自你的配置。** 模型只能从你登记的操作里挑选。运行前会显示完整命令，由你确认，并在会话沙箱里执行。
- **容易审查。** 没有第三方运行依赖。

![部署参数卡片：选好区域、副本数等参数后，卡片列出将要发送的完整消息，等待确认](docs/images/confirm.png)

适合点错有代价的场景，例如部署参数、执行前检查和方案选择。

它不适合模拟器、小游戏、3D 或需要自由计算的应用，因为这些需要运行模型编写的脚本。卡片在回复完成后才能操作，生成过程中只显示文字提纲。

## 卡片类型与字段

- `version: 1, kind: "choices"` 显示固定样式的选项卡。按钮标签与消息相同时，点击直接发送。两者不同时，卡片会先显示消息全文供用户确认。
- `version: 1, kind: "html"` 显示可打开和关闭的 HTML 片段。支持常见文本、列表和表格标签，以及 `<button data-action="action-id">`。按钮外观和标签由插件生成。用户查看待发送的文本并确认后，插件才提交消息。
- `version: 1, kind: "rich"` 直接在回复下方显示适配宽度的富预览（无需点击展开，高度随内容自动调整）。支持内联 `<style>`、`style` 属性以及文本、列表、表格、`details` 等语义标签，可用 `input[type=radio|checkbox]`、`label` 和 `:checked` / `:has()` 实现纯 CSS 交互。最多 64,000 字符；`<button data-action="action-id">` 仍走声明的 `actions` 和确认流程。不接受作者脚本、链接、图片、SVG、表单提交或外部资源。
- `fields`（仅 `rich`，最多 8 个）声明用户要填的内容：`choice` 单选、`multi` 多选、`number` 数字、`text` 短文本。在 HTML 里用 `<input name="字段 id">` 摆放，`<output for="字段 id">` 显示当前数值；没摆放的字段和按钮会自动补在末尾。点击按钮后，插件校验填写内容并拼出完整消息，用户确认后原样发送。
- `blocks`（仅 `rich`，最多 8 个）是内置卡片模块，模型只填数据，不用写 HTML：`tree` 树状图（组织结构、目录、脑图，最多 60 个节点，每个节点只需 `label` 和层级 `level`）、`stats` 指标、`options` 方案对比（设置 `field` 后可直接点选）、`steps` 步骤、`progress` 进度、`facts` 信息列表、`table` 表格、`callout` 提示。用 `<div data-block="模块 id"></div>` 摆放，也可以完全省略 `html`。
- `theme`（仅 `rich`）选择内置主题：`ocean`、`forest`、`sunset`、`violet`、`rose`、`graphite`，都有明暗两套颜色。不写时跟随 DSH。
- `id` 是可选的卡片标识。再次发送同一 `id` 的卡片会取代旧卡片，旧卡片不能再操作。
- `charts`（仅 `rich`，最多 4 个）由插件根据数据绘制 `bar` 柱状、`hbar` 横向柱状、`stacked` 堆叠、`line` 折线、`area` 面积或 `donut` 环形图，用 `<div data-chart="图表 id"></div>` 摆放，带悬停提示和数据表。
- 卡片跟随 DSH 的明暗主题，样式里可使用 `--dsh-bg`、`--dsh-surface`、`--dsh-fg`、`--dsh-muted`、`--dsh-border`、`--dsh-accent`、`--dsh-success`、`--dsh-warning`、`--dsh-danger`。
- 勾选、填写和展开状态保存在当前浏览器的 localStorage（明文，最近 50 张卡片），刷新后恢复，不会上传。
- “暂不需要”会写入会话记录并收起卡片，可以恢复。模型在下一轮对话中会得知。
- `actions` 每项包含 `id`、`label`、`message`，也可以用 `operation` 指定一个已登记的操作。发送走 DSH 自带的 `session/prompt` 权限校验。需要模型等着用户回答时，应使用 `ask_user_question`。

![六套内置主题的明暗效果](docs/images/themes.png)

## 实测

2026 年 12 月 16 日用 `deepseek-flash` 测试。下图对比改用内置模块前后的工具说明，10 个案例，每个版本各跑 2 次。

![输出 token 对比：平均从 7,112 降到 1,871，减少 74%](docs/images/bench.png)

- 新版的 20 次回复都没有写 HTML，平均耗时从 23.1 秒降到 7.1 秒。
- 首次测试时，新版有 5 次卡片因数据格式不合格被拒，旧版有 3 次。新版的 5 次里有 4 次是编号用了下划线。现在已允许下划线，用同一批回复重新校验，20 次中有 19 次通过，剩下 1 次漏写了标题。
- 修复后又测了 12 个新案例，包括文件目录、系统架构、OKR、手机对比、问卷和甘特图，每个跑 1 次，全部一次通过。其中 11 个没有写 HTML。登录页设计稿仍需要模型写 HTML，用了 9,399 个输出 token。

测试直接调用模型接口，只统计第一次回复，不包含 DSH 会话里的其他上下文。样本较小，换模型或换要求，结果会不同。本页的卡片截图都用这些回复的原始内容渲染，部分配色为展示做了调整。

## 模型想太久、输出被截断怎么办

模型如果在思考里反复设计 HTML 和 CSS，可能用完一次回复的输出上限，卡片就出不来。插件这边做了三件事：

- 工具说明要求模型直接用 `blocks` 和 `charts` 填数据，不设计样式，`html` 只作最后手段。
- 树状图、对比、步骤等常见内容都有内置模块，样式由插件绘制。
- 卡片数据有误时，错误信息会指出是哪一项、需要什么，模型只改这一项。

如果卡片还是因为输出上限没能生成，插件会在那条回复下方说明原因和处理办法。它只看会话记录里这一轮是否在做卡片，与卡片无关的截断不会提示，个别情况可能漏掉。

插件改不了模型的输出上限和思考强度，需要在 DSH 的模型配置里设置。走 `llm-pi-ai` 的自定义模型，请给模型写上 `maxTokens`。如果同时装了 `billion-context`，长会话里没写 `maxTokens` 的模型可能只剩 4,096 个输出 token：

```yaml
models:
  - id: your-model
    contextWindow: 1048576
    maxTokens: 65536
```

思考强度在 DSH 里选低档，或在服务商一级写 `reasoning: low` 作为默认值。

## 登记操作

默认没有任何操作。在 DSH 配置的 `cordis.patch.yml` 里为本插件写 `config`，重启后生效：

```yaml
- id: dsh-chat-cards
  config:
    theme: ocean            # 可选：rich 卡片的默认主题
    operations:
      - id: deploy
        label: 部署服务
        description: 发布到所选区域
        timeoutSeconds: 300 # 默认 120，宿主的上限优先
        params:
          - { id: region, label: 区域, type: choice, options: [{ value: sh, label: 上海 }, { value: bj, label: 北京 }] }
          - { id: tag, label: 版本, type: text }
        command: [./deploy, '--region={region}', '{tag}']
        undo: [./rollback, '{region}']   # 可选
        check: [./status, '{region}']    # 可选
```

- 命令写成参数列表，不经过 Shell 解释。每个值始终是一个独立参数，文本不能以 `-` 开头，也不能含换行或隐藏字符。
- 带参数的命令不能调用 `bash`、`zsh` 等 Shell，也不能把参数放进 `-c`、`-e` 这类内联代码选项。其他会自行解释参数的程序（例如 `ssh`）插件无法识别，请不要这样登记。
- 命令在会话的工作目录和当前沙箱模式下运行。没有沙箱 Shell、会话在远程主机上，或使用 Windows 时拒绝运行。如果会话已选择完全访问，命令也有完全访问权限。
- 宿主会用当前配置重新生成命令，与你确认的内容不一致就拒绝。同一操作不会同时运行两次，成功后需先撤销才能再运行。
- 超时、停止或连接中断会显示“结果未确认”，不会当作成功。参数和输出末尾会写入会话记录，并在下一轮告诉模型，所以不要用它传递密码。

## 安全边界

所有预览都在无同源权限的沙箱 iframe 中渲染。`html` 由插件自带脚本重建精简的白名单 DOM，不接受模型脚本、CSS、链接、表单或外部资源；`rich` 额外接受白名单内的样式和表单控件，并在插入前重建 DOM，作者的 `<script>`、事件属性、链接、图片与 SVG 等不会被插入。iframe 的 CSP 为 `default-src 'none'`，样式只允许内联，图片/字体/媒体只允许 `data:`，唯一的脚本是带临时 nonce 的插件引导脚本。iframe 只向宿主发送精确形状的预声明操作编号 `{channel, token, action}`（声明了 `fields` 时另带 `values`）、自动高度 `{channel, token, height}`（160–1200 px）或控件状态 `{channel, token, state}`，均由宿主校验来源、opaque origin 与 token；消息正文、会话标识和 Host API 保留在外层。任意代码的本地运行仍可使用 DSH 原有文档预览。

操作不经过 iframe：iframe 只知道按钮编号和填写的值，命令由外层页面显示，再通过宿主的 `/chat-card` 命令提交并留下记录。提交同时需要 `session/prompt` 和 `commands/execute` 权限。

## 开发

修改 `ui.js`、`protocol.js`、`blocks.js` 或 `frame.js` 后，运行 `npm run build` 重新生成 `client.js`，再运行 `npm test`。开发约定见 [AGENTS.md](AGENTS.md)。

## 示例：执行前清单

```json
{
  "version": 1, "kind": "rich", "title": "部署前检查",
  "html": "<p>确认参数后再部署。</p><div data-chart=\"latency\"></div>",
  "actions": [{ "id": "deploy", "label": "提交参数", "message": "请按以下参数部署：" }],
  "fields": [
    { "id": "region", "label": "区域", "type": "choice", "options": [{ "value": "sh", "label": "上海" }, { "value": "bj", "label": "北京" }] },
    { "id": "replicas", "label": "副本数", "type": "number", "min": 1, "max": 9, "step": 1 },
    { "id": "checks", "label": "检查项", "type": "multi", "options": [{ "value": "test", "label": "测试已通过" }, { "value": "backup", "label": "已备份" }] }
  ],
  "charts": [{ "id": "latency", "type": "bar", "title": "各区域延迟", "unit": "ms", "labels": ["上海", "北京"], "series": [{ "name": "P99", "values": [88, 120] }] }]
}
```

## 许可证

[MIT](LICENSE)
