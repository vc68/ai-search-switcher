# AGENTS.md — 给 AI 维护者的说明

本仓库是一个 **Chrome / Chromium Manifest V3 浏览器扩展**（AI 搜索模式 · 谷歌/必应互换），无构建步骤，源码即产物。

## 目录

- `manifest.json`：扩展清单，**版本号在这里**；权限、host_permissions（google/bing 域名）、content script 也在
- `background.js`：Service Worker（拦截导航、改写地址、右键菜单、omnibox、徽标）
- `shared/defaults.js`：默认设置 + 存储读写（所有页面共用）
- `shared/engines.js`：搜索地址解析与目标地址生成（纯函数，可离线测试）
- `content/widget.js`：结果页悬浮按钮（Shadow DOM）
- `popup.html/css/js`、`options.html/css/js`：弹窗与设置页
- `icons/`、`tools/make_icons.py`：图标与生成脚本
- `tools/test-core.js`、`tools/test-background.js`：离线自测

## 测试

改完先跑测试，不需要装浏览器：

```bash
node tools/test-core.js        # 43 项：改写规则、边界、编码、防打转
node tools/test-background.js  # 12 项：SW 监听器、消息通道、改写落地
```

## 发版流程（发布 zip 安装包）

下载链接固定为：

```
https://github.com/vc68/ai-search-switcher/releases/latest/download/ai-search-switcher.zip
```

1. 修改 `manifest.json` 的 `version`，跑一遍上面两个测试
2. 提交并 push 到 `main`
3. 打包 zip：**根目录即 `manifest.json`**（排除 `.git/`、`.gitignore`），**文件名必须是 `ai-search-switcher.zip`**
4. 发布 Release：
   ```bash
   gh release create v<版本> ai-search-switcher.zip --repo vc68/ai-search-switcher --title "v<版本>" --notes "更新说明"
   ```
5. 验证 `https://github.com/vc68/ai-search-switcher/releases/latest/download/ai-search-switcher.zip` 可下载且解压后根目录有 `manifest.json`

## 约束与注意

- 不要改仓库名、zip 文件名、`latest/download` 链接格式
- 改写逻辑集中在 `shared/engines.js` 与 `background.js`，改完必须跑 `test-core.js` / `test-background.js`
- 保留防打转（重定向死循环）与结果页内操作豁免逻辑
- 新增 Google 国家域名时同步更新 `manifest.json` 的 `host_permissions`
