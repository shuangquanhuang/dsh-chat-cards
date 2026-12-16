# DSH 聊天预览

`show_chat_preview` 在 DSH Desktop 和 Web 的回复下方展示可选交互。工具立即返回，回复完成后即可看到卡片。预览内容来自已保存的工具结果，重新打开会话时可重建。

- `version: 1, kind: "choices"` 显示固定样式的选项卡。按钮标签与消息相同时，点击直接发送。两者不同时，卡片会先显示消息全文供用户确认。
- `version: 1, kind: "html"` 显示可打开和关闭的 HTML 片段。支持常见文本、列表和表格标签，以及 `<button data-action="action-id">`。按钮外观和标签由插件生成。用户查看待发送的文本并确认后，插件才提交消息。
- `version: 1, kind: "rich"` 直接在回复下方显示适配宽度的富预览（无需点击展开，高度随内容自动调整）。支持内联 `<style>`、`style` 属性以及文本、列表、表格、`details` 等语义标签，可用 `input[type=radio|checkbox]`、`label` 和 `:checked` / `:has()` 实现纯 CSS 交互。最多 64,000 字符；`<button data-action="action-id">` 仍走声明的 `actions` 和确认流程。不接受作者脚本、链接、图片、SVG、表单提交或外部资源。
- `actions` 每项包含 `id`、`label`、`message`。发送走 DSH 自带的 `session/prompt` 权限校验。需要模型等着用户回答时，应使用 `ask_user_question`。

所有预览都在无同源权限的沙箱 iframe 中渲染。`html` 由插件自带脚本重建精简的白名单 DOM，不接受模型脚本、CSS、链接、表单或外部资源；`rich` 额外接受白名单内的样式和表单控件，并在插入前重建 DOM，作者的 `<script>`、事件属性、链接、图片与 SVG 等不会被插入。iframe 的 CSP 为 `default-src 'none'`，样式只允许内联，图片/字体/媒体只允许 `data:`，唯一的脚本是带临时 nonce 的插件引导脚本。iframe 只向宿主发送精确形状的预声明操作编号 `{channel, token, action}` 或自动高度 `{channel, token, height}`（160–1200 px，由宿主校验来源、opaque origin 与 token）；消息正文、会话标识和 Host API 保留在外层。任意代码的本地运行仍可使用 DSH 原有文档预览。

工作区构建和测试使用 `npm run build` 与 `npm test`。打包后通过 DSH 插件管理安装目录或 tarball。
