# AI Council

AI Council 是一个部署在 ChatGPT Sites 的 MCP 工具。你可以在 ChatGPT 对话里查看 Gemini 的复审原文，也可以让 ChatGPT 和 Gemini 多轮互审。Gemini 通过你自己的 NewAPI 接入，站点和 MCP 服务在云端运行。

| 模式 | 默认 Gemini 调用 |
| --- | ---: |
| 仅 Gemini 复审或作答 | 1 次 |
| 快速审核 | 2 次 |
| 深度互审 | 2 次 |
| 独立作答 | 1 次 |
| 自由讨论 | 2 次 |

三种交互模式允许指定一到三轮。独立作答通过一次调用获取 Gemini 的独立回答。输出 Token 额度由 NewAPI 通道和 Gemini 模型决定。

## 部署到自己的 ChatGPT Sites

准备一个已开放 ChatGPT Sites 和插件功能的账号，以及能通过 OpenAI 兼容接口调用 Gemini 的 NewAPI 令牌。用电脑端打开 ChatGPT Work 或 Codex，并让它访问解压后的源码目录。将下面这段作为部署指令。

> 请使用 ChatGPT Sites 将这个源码项目部署为我账号下的私有 Site，名称为 AI Council。如果当前项目已经绑定 Site，请沿用它。运行 npm test 和 npm run build。将 .openai/hosting.json 里的 DB 绑定和 MCP 能力应用到部署，带上 drizzle 迁移。完成私有发布并验证工具清单，给我该站点的 Secrets 设置入口以及私有插件连接入口。

站点发布后，Sites 会为部署者创建对应的私有插件。用插件卡片安装并连接，或在 **插件 → 个人 → 由你创建** 中找到它。线上的站点登录和 MCP 授权由 ChatGPT Sites 处理。

## 配置 NewAPI

部署后打开站点首页的 **配置向导**，或访问站点下的 `/setup`。在 **Sites → AI Council → 更多操作 → 设置 → Secrets** 中添加以下字段。更新后发布，使配置进入生产环境。

| Secret | 填写内容 |
| --- | --- |
| `NEWAPI_BASE_URL` | 自己的 NewAPI HTTPS 地址。填写站点根地址或以 `/v1` 结尾的 API 基址，省略 `/chat/completions` 或 `/models` 等具体接口路径。 |
| `NEWAPI_API_KEY` | 自己的 NewAPI 令牌本身，无需 `Bearer` 前缀。 |
| `GEMINI_MODEL` | 令牌所属分组中可用的完整 Gemini 模型 ID。 |

令牌直接填写到 Sites 的 Secrets。可先只填地址和令牌，发布后在 ChatGPT 中请 AI Council 查询模型，再补填模型 ID。模型别名由 NewAPI 的渠道配置决定。每位部署者使用自己的令牌和额度。

### 多模型和可选参数

在配置向导里填写下表中的参数，将生成的 JSON 保存为额外的 Secret `COUNCIL_OPTIONS`，然后发布。也可以直接按表中的字段手写 JSON。

| JSON 字段 | 默认值 | 用途 |
| --- | --- | --- |
| `models` | `[]` | 增加最多 20 个可选模型。填写 NewAPI 完整模型 ID 的字符串数组。`GEMINI_MODEL` 仍是默认模型。 |
| `default_mode` | `"quick"` | 默认模式。可选 `quick`、`deep`、`independent`、`discussion`。 |
| `default_rounds` | `2` | 默认互审轮数，可设置 1–3。独立作答固定一轮。 |
| `timeout_seconds` | `25` | 单次审核等待时间，可设置 5–45 秒。 |
| `rate_limit_per_minute` | `12` | 整个站点每分钟可发起的 NewAPI 调用次数，可设置 1–60。 |
| `temperature` | 由上游决定 | 可选采样参数，范围 0–2。留空使用 NewAPI 通道的默认值。 |

模型查询会同时标出已配置的模型和它们在 NewAPI 列表中的可用状态。单独复审、互审和连接测试都可以用完整 ID 指定已配置的模型。一次互审沿用首轮选择的模型。

只想增加可选模型时，JSON 可以写成 `{"models":["gemini-fast","gemini-deep"]}`，把示例替换成自己的完整模型 ID。

## 在 ChatGPT 中使用

- `@AI Council 测试 Gemini 连接`
- `@AI Council 列出当前 NewAPI 可用的 Gemini 模型`
- `@AI Council 只请 Gemini 复审上一条回答，展示原文`
- `@AI Council 用模型 [完整模型 ID] 独立复审这段内容，只显示 Gemini 的结论`
- `@AI Council 深度互审两轮，展示逐轮意见和最终结论`

单独复审返回 Gemini 的可见原文及模型 ID。支持 MCP Apps 的客户端可以在对话中显示结果卡片。互审使用当前对话的 ChatGPT 模型，工具出错时报告已完成轮次。

## 请求和数据

正文输入每轮合计最多 10 KiB。连接测试发出固定短问题，等待时间至多 15 秒。模型查询读取当前令牌可用的模型，等待时间至多 10 秒。站点仅在请求期间处理正文。D1 保留短时限流计数和续轮状态，续轮凭据十分钟过期。ChatGPT、NewAPI 和 Gemini 各自的对话或请求留存由各服务的设置控制。

## 构建和验证

在 Node.js 24 或更新版本运行以下命令。构建和测试使用 Node 自带功能，无需安装第三方包。

```sh
npm test
npm run build
```

构建入口为 `dist/server/index.js`。部署必须包含整个 `dist/server/` 及 `drizzle/` 内的数据库迁移。Sites 在注册时会把自己的项目 ID 写入 `.openai/hosting.json`。

完成自己的部署后，先测试连接，再在目标 ChatGPT 客户端里用一条简短问题验证单独复审和两轮互审。插件入口及卡片呈现受账号功能和客户端版本影响。

## 社区

欢迎在 [LINUX DO](https://linux.do/) 交流使用体验和部署问题。

## 许可证

本项目采用 MIT 许可证。参见 [LICENSE](LICENSE)。

