<div align="center">
  <img src="icons/icon128.png" width="84" height="84" alt="Railway 多账号切换助手图标" />
  <h1>Railway 多账号切换助手</h1>
  <p><strong>安全管理并一键切换多个 Railway (railway.com) 账号的 Chrome 扩展（Manifest V3）</strong></p>

  <p>
    <img src="https://img.shields.io/badge/Manifest-V3-8B5CF6?style=flat-square" alt="Manifest V3" />
    <img src="https://img.shields.io/badge/Build-Zero%20Build-6366F1?style=flat-square" alt="Zero Build" />
    <img src="https://img.shields.io/badge/Browser-Chrome%20%7C%20Edge-10B981?style=flat-square" alt="Chrome and Edge" />
    <img src="https://img.shields.io/badge/Tests-Node%20Test%20Runner-3B82F6?style=flat-square" alt="Node Tests" />
  </p>
</div>

---

## 核心特性

| 特性 | 说明 |
| --- | --- |
| **一键无感切号** | 同时接管 `railway.com` 与 `railway.app`（含子域）的会话 Cookie，严格处理 `hostOnly`、`__Host-`、`__Secure-`、`SameSite`、`partitionKey` 等浏览器规则。 |
| **安全添加新账号不掉线** | 点击「添加新账号」仅清理浏览器**本地** Cookie，不调用 Railway 服务端 Logout 接口，保证多个账号的会话同时存活。 |
| **自动识别账号信息** | 通过 Railway Backboard GraphQL 接口自动拉取用户 ID、昵称、邮箱与头像（内置 `/internal` → `/v2` → 页面上下文多级兜底）；接口不可达时支持手动别名保存并用 Cookie 指纹匹配。 |
| **切号防丢与防呆保护** | 切换前自动把当前已保存账号的最新 Cookie 回写同步，保留轮换后的 Token；当前登录账号尚未保存时，点击切号会弹出保护提示，支持「先保存再切换」。 |
| **暗夜紫玻璃拟态 UI** | 统一圆角暗色玻璃质感界面，支持自定义别名、备注标签、8 种标识色、实时搜索过滤、凭证过期提醒与弹窗内二次确认删除。 |
| **本地隔离与备份迁移** | 所有凭证仅存放在 `chrome.storage.local`，绝不写入 `chrome.storage.sync`；支持 JSON 备份导出/导入与去重合并。 |

## 工作原理

1. **为什么不能直接点网页里的「退出登录」来切号？**
   Railway Web 端通过域名级 `HttpOnly` Cookie 维持会话。点击网页 Logout 会让服务端直接作废该 Session Token，导致已保存的旧账号凭证失效。
2. **本插件如何解决？**
   点击 **「添加新账号」** 时，插件会先同步当前已保存账号的最新 Cookie，随后**仅清除浏览器本地的 Railway Cookie 和页面存储**并打开 `https://railway.com/login`，让原账号的服务端 Session 保持有效，从而实现多账号自由切换。
3. **切号时发生了什么？**
   自动回写当前已保存账号的轮换 Cookie → 清空本地 Cookie → 恢复目标账号的完整 Cookie 快照 → 同步/清理 `localStorage` 与 `sessionStorage` → 默认将打开的 Railway 标签页跳转至 `https://railway.com/dashboard`（避免旧账号项目 URL 出现 404 或无权限）。

## 安装指南（Chrome / Edge）

本项目为**免编译原生 ES Modules** 扩展，无需执行任何打包命令：

1. 克隆仓库或下载 ZIP 并解压：
   ```bash
   git clone https://github.com/Garretqaq/railway-account-switcher.git
   ```
2. 打开浏览器扩展管理页：`chrome://extensions`（Edge 为 `edge://extensions`）
3. 开启右上角 **「开发者模式」**
4. 点击 **「加载已解压的扩展程序」**
5. 选择解压后的 `railway-account-switcher` 目录
6. 在浏览器右上角扩展栏固定 **Railway 多账号切换助手** 图标即可开始使用

## 多账号使用步骤

1. 先在 `https://railway.com` 登录第一个账号
2. 打开插件弹窗，点击 **「保存当前账号」**
3. 点击插件中的 **「添加新账号」**（**请勿**直接点击网页的 Logout）
4. 在跳转后的登录页登录第二个账号，再次打开插件点击 **「保存当前账号」**
5. 之后随时点击任意账号卡片右侧的 **「切换」** 按钮即可秒切账号

## 项目结构

```text
railway-account-switcher/
├── manifest.json                   # Chrome Extension Manifest V3 配置
├── icons/                          # 16 / 32 / 48 / 128 PNG 图标
├── scripts/
│   └── generate-icons.mjs          # 零依赖 Node 图标生成脚本
├── src/
│   ├── background/
│   │   └── service-worker.js       # 后台消息控制器与会话切换编排
│   ├── lib/
│   │   ├── constants.js            # 域名、端点、配置与消息常量
│   │   ├── cookie-manager.js       # 双域 Cookie 序列化、指纹与还原
│   │   ├── railway-api.js          # Backboard GraphQL me 查询与兜底
│   │   └── storage.js              # 本地存储仓库、匹配与备份导入导出
│   └── popup/
│       ├── popup.html              # 弹窗结构（无内联脚本与事件，严守 MV3 CSP）
│       ├── popup.css               # 暗夜紫玻璃拟态圆角样式
│       └── popup.js                # 弹窗交互与安全 DOM 渲染
└── tests/
    ├── cookie-manager.test.mjs     # Cookie 规则与双域还原单元测试
    ├── storage.test.mjs            # 存储匹配与备份合并单元测试
    └── service-worker.test.mjs     # Service Worker 切号与轮换同步集成测试
```

## 本地开发与测试

需要 Node.js 18+（无第三方依赖）：

```bash
# 重新生成 PNG 图标
node scripts/generate-icons.mjs

# 运行全部单元与集成测试
node --test tests/*.test.mjs
```

## 隐私与安全说明

- 插件仅申请必要权限：`cookies`、`storage`、`tabs`、`scripting`，以及 `railway.com`、`railway.app` 域名访问权限，**不请求任何第三方站点权限**。
- 所有会话 Cookie 仅保存在本机 `chrome.storage.local`，不会上传至任何服务器，也不会同步至云端。
- 后台向弹窗返回账号列表状态时，会自动剔除原始 Cookie 值，降低凭证在 UI 层暴露的风险。
- 通过「设置与备份」导出的 JSON 文件包含明文登录 Cookie 凭证，**请妥善保管，切勿提交到公开 Git 仓库或发送他人**（项目 `.gitignore` 已默认忽略 `*backup*.json`）。
