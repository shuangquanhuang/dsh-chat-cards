# DSH 聊天预览

`show_chat_preview` 在 DSH Desktop 和 Web 的回复下方展示可选交互。工具立即返回，回复完成后即可看到卡片。预览内容保存在工具结果的元数据里，重新打开会话时可重建；模型只收到一句简短回执，所以大卡片不会被宿主截断，也不会重复占用上下文。

- `version: 1, kind: "choices"` 显示固定样式的选项卡。按钮标签与消息相同时，点击直接发送。两者不同时，卡片会先显示消息全文供用户确认。
- `version: 1, kind: "html"` 显示可打开和关闭的 HTML 片段。支持常见文本、列表和表格标签，以及 `<button data-action="action-id">`。按钮外观和标签由插件生成。用户查看待发送的文本并确认后，插件才提交消息。
- `version: 1, kind: "rich"` 直接在回复下方显示适配宽度的富预览（无需点击展开，高度随内容自动调整）。支持内联 `<style>`、`style` 属性以及文本、列表、表格、`details` 等语义标签，可用 `input[type=radio|checkbox]`、`label` 和 `:checked` / `:has()` 实现纯 CSS 交互。最多 64,000 字符；`<button data-action="action-id">` 仍走声明的 `actions` 和确认流程。不接受作者脚本、链接、图片、SVG、表单提交或外部资源。
- `fields`（仅 `rich`，最多 8 个）声明用户要填的内容：`choice` 单选、`multi` 多选、`number` 数字、`text` 短文本。在 HTML 里用 `<input name="字段 id">` 摆放，`<output for="字段 id">` 显示当前数值；没摆放的字段和按钮会自动补在末尾。点击按钮后，插件校验填写内容并拼出完整消息，用户确认后原样发送。
- `charts`（仅 `rich`，最多 4 个）由插件根据数据绘制 `bar` 或 `line` 图，用 `<div data-chart="图表 id"></div>` 摆放，带悬停提示和数据表。
- 卡片跟随 DSH 的明暗主题，样式里可使用 `--dsh-bg`、`--dsh-surface`、`--dsh-fg`、`--dsh-muted`、`--dsh-border`、`--dsh-accent`、`--dsh-success`、`--dsh-warning`、`--dsh-danger`。
- 勾选、填写和展开状态保存在当前浏览器的 localStorage（明文，最近 50 张卡片），刷新后恢复，不会上传。
- `actions` 每项包含 `id`、`label`、`message`。发送走 DSH 自带的 `session/prompt` 权限校验。需要模型等着用户回答时，应使用 `ask_user_question`。

所有预览都在无同源权限的沙箱 iframe 中渲染。`html` 由插件自带脚本重建精简的白名单 DOM，不接受模型脚本、CSS、链接、表单或外部资源；`rich` 额外接受白名单内的样式和表单控件，并在插入前重建 DOM，作者的 `<script>`、事件属性、链接、图片与 SVG 等不会被插入。iframe 的 CSP 为 `default-src 'none'`，样式只允许内联，图片/字体/媒体只允许 `data:`，唯一的脚本是带临时 nonce 的插件引导脚本。iframe 只向宿主发送精确形状的预声明操作编号 `{channel, token, action}`（声明了 `fields` 时另带 `values`）、自动高度 `{channel, token, height}`（160–1200 px）或控件状态 `{channel, token, state}`，均由宿主校验来源、opaque origin 与 token；消息正文、会话标识和 Host API 保留在外层。任意代码的本地运行仍可使用 DSH 原有文档预览。

工作区构建和测试使用 `npm run build` 与 `npm test`。打包后通过 DSH 插件管理安装目录或 tarball。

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
