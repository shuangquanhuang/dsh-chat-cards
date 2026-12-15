# DSH 聊天预览

`show_chat_preview` 在 DSH Desktop 和 Web 的回复下方展示可选交互。工具立即返回，回复完成后即可看到卡片。预览内容来自已保存的工具结果，重新打开会话时可重建。

- `version: 1, kind: "choices"` 显示固定样式的选项卡。按钮标签与消息相同时，点击直接发送。两者不同时，卡片会先显示消息全文供用户确认。
- `version: 1, kind: "html"` 显示可打开和关闭的 HTML 片段。支持常见文本、列表和表格标签，以及 `<button data-action="action-id">`。按钮外观和标签由插件生成。用户查看待发送的文本并确认后，插件才提交消息。
- `actions` 每项包含 `id`、`label`、`message`。发送走 DSH 自带的 `session/prompt` 权限校验。需要模型等着用户回答时，应使用 `ask_user_question`。

HTML 在无同源权限的沙箱 iframe 中渲染，由插件自带脚本重建允许的 DOM。它不接受模型脚本、CSS、链接、表单或外部资源。iframe 只发送预先声明的操作编号，消息正文、会话标识和 Host API 保留在外层。任意代码的本地运行仍可使用 DSH 原有文档预览。

工作区构建和测试使用 `npm run build` 与 `npm test`。打包后通过 DSH 插件管理安装目录或 tarball。
