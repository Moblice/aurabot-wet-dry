# 生态鱼塘 · AuraBot 插件

> 主聊天负责唠嗑，鱼塘负责干活；你负责摸鱼，鱼负责摸黑干。

AuraBot 的主聊天继续陪聊；遇到耗时、多步、会耽误聊天的活儿，模型顺手丢进固定的后台鱼塘，让一条鱼苗慢慢忙。DSH 侧栏里会有一个「鱼塘」工作区，按鱼塘繁荣度养着一排鱼苗窗口；鱼苗干满「鱼苗长大线」会长大，从观赏鱼图鉴里抽一个新名字。主聊天按鱼苗名或任务名查、暂停、继续、停止，活干完再让当前人格把结果带回来。鱼塘满了就排队，真的等不及，还可以问主人要不要加一条鱼苗，或者临时请小虾米顶班。

本仓库按 [AuraBot 插件模板](https://github.com/aureth-labs/dsh-aurabot-qq-plugins-template) 组织，发布产物通过 GitHub Release 自动生成，并提交到 [AuraBot 模块市场](https://github.com/aureth-labs/dsh-aurabot-qq-market-dev)。

- 插件说明、配置和安全须知：[modules/sheng-tai-yu-tang/README.md](./modules/sheng-tai-yu-tang/README.md)
- 当前插件版本：见 [modules/sheng-tai-yu-tang/package.json](./modules/sheng-tai-yu-tang/package.json)
- 许可证：[MIT](./LICENSE)

## 安装

在 Aurabot 面板打开「模块市场 → 插件市场」，搜索「生态鱼塘」并安装。装好后到模块配置里确认「仅主人可用」、干活目录和子会话设置。

安装前先在 Aurabot 的全局设置里绑定主人；不绑定主人时，默认模式下没人能使用这个插件。如果本机已经放了一份同名自写模块，先把它请到别处，免得两个鱼塘抢鱼。

> 鱼苗会启动带本机命令、文件和联网工具的 DSH 子会话，因此**默认仅 AuraBot 主人（权限等级 5）可用**。要让其他平台用户/群也来钓鱼，才关闭「仅主人可用」并按白名单放行。

## 开发

此仓库按 AuraBot 官方插件模板组织，需要 Node.js 22.18+、pnpm 12.x，以及与当前插件兼容的 AuraBot v2 主框架源码。

```sh
pnpm install --frozen-lockfile
pnpm run check
pnpm test
pnpm run dry-run
```

本地生成的发行包和清单在 `dist/`，不会创建 GitHub Release。

## 发布

推送到 `main` 后，[GitHub Actions](.github/workflows/release.yml) 会：

1. 校验插件清单并执行测试；
2. 构建发行包 ZIP；
3. 创建对应版本的 GitHub Release；
4. 更新 `.aurabot/versions.json`。

发行记录生成后，再到 [AuraBot 模块市场收录表](https://github.com/aureth-labs/dsh-aurabot-qq-market-dev/blob/main/data/registry/registry.jsonl) 提交收录链接。
