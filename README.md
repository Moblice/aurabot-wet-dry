# 生态鱼塘 · AuraBot 插件

> 聊天归聊天，干活归干活，工作也得配合摸鱼。

AuraBot 的主聊天继续陪聊；遇到耗时、多步、会耽误聊天的活儿，模型把它交给固定鱼塘里的**后台鱼苗窗口**（#1鱼苗、#2鱼苗……），主聊天按鱼苗名或任务名查、暂停、继续、停止，完成后再把结果带回来。DSH 里会有一个『鱼塘』工作区，常驻这些按脑容量准备的鱼苗窗口；鱼塘满了会排队或询问加鱼苗/临时小虾米。

本仓库按 [AuraBot 插件模板](https://github.com/aureth-labs/dsh-aurabot-qq-plugins-template) 组织，发布产物通过 GitHub Release 自动生成，并提交到 [AuraBot 模块市场](https://github.com/aureth-labs/dsh-aurabot-qq-market-dev)。

- 插件说明、配置和安全须知：[modules/sheng-tai-yu-tang/README.md](./modules/sheng-tai-yu-tang/README.md)
- 当前插件版本：见 [modules/sheng-tai-yu-tang/package.json](./modules/sheng-tai-yu-tang/package.json)
- 许可证：[MIT](./LICENSE)

## 安装

在 Aurabot 面板打开「模块市场 → 插件市场」，搜索「生态鱼塘」并安装。首次安装后到模块配置里确认「仅主人可用」、工作目录和子会话 preset。

安装前先在 Aurabot 的全局设置里绑定主人；不绑定主人时，默认模式下没人能使用这个插件。如果同一个 Aurabot 之前手工放过同 ID 的自写模块，市场安装会提示「这是你自己的文件夹，请先移走它」：先把旧目录移到备份位置，再从市场安装；插件设置和任务数据会保留。

> 这个插件会启动带本机命令、文件和联网工具的 DSH 子会话，因此**默认仅 AuraBot 主人（权限等级 5）可用**。需要让其他平台用户/群使用时，才关闭「仅主人可用」并按白名单放行。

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
