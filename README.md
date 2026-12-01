# 日元薪资计算器 2.0

面向在日本生活和工作的中文用户。支持日元薪资估算、人民币换算、汇率模拟和生活成本规划。网站使用原生 HTML、CSS 和 JavaScript，可直接部署到 GitHub Pages。

[打开在线计算器](https://isunki.github.io/jpy-calculator/)

## 如何计算收入

- **输入口径**　可填税前或税后的固定基本月薪、年薪、时薪。固定月薪由基本薪资和固定残业代组成，月均收入则是全年收入除以 12。两种月收入、全年收入和折算时薪均显示日元与人民币。
- **薪资滑杆**　月薪范围为 20 万至 80 万日元，小刻度 1 万、大刻度 5 万。年薪范围为 200 万至 800 万日元，小刻度 10 万、大刻度 50 万。方向键调一小格，Page Up／Page Down 调一大格。自定义金额可直接输入，包括滑杆范围以外的数值。
- **奖金和其他收入**　「单独输入奖金」按 12 个月计基本薪资，并加上年终和绩效奖金。「按年发薪月数」仅对基本薪资使用填写的月数，停用这两项奖金。固定残业代始终按 12 个月计，其他年度收入计入一次。输入基本年薪时，基本月薪按对应发薪月数反算。
- **工时**　使用每日工时 × 每周天数 × 52 ÷ 12，或手动指定月平均工时。每月额外残业应填写预计实际工作的额外时间。折算时薪用全年总收入除以全年常规工时和额外残业时数，因此含奖金与其他收入。
- **扣除比例**　默认统一扣除 20%，可在高级设置中改为 0% 至 100%。税后输入的税前金额按所填比例反推并标注估算。扣除比例为 100% 或反推金额超过安全计算范围时，税前结果留空。日本各项税费和社保的实际金额取决于所在地、收入结构和个人情况。
- **储蓄**　六项费用均由用户输入，初始为零。默认使用主计算器的平均每月到手收入，也可以使用固定月薪到手金额（基本月薪和固定残业代的到手收入），或手动填写。储蓄为月到手收入减去月支出，年度储蓄将这个差额乘以 12。收入为零时，储蓄率留空。

## 汇率、隐私与离线

- 优先获取 [ExchangeRate-API](https://www.exchangerate-api.com) 的日更参考汇率，失败时尝试 [Frankfurter](https://frankfurter.dev)。汇率面板显示本次获取时间，页脚保留数据提供方要求的署名。数据可能延迟或在休市日沿用此前日期，实际换汇价格以服务商报价为准。
- 两个汇率输入框互为倒数。同一面板内的汇率模拟默认用「1 元兑日元」展示，覆盖当前报价上下 2 日元以内的整数场景，也可切换为「100 日元兑人民币」。调整模拟滑块后，工资和储蓄会使用该汇率。汇率显示两位小数，货币金额显示为整数，计算保留中间精度。点击重置图标会结束手动模拟并重新获取参考汇率。请求失败或离线时优先使用上一次成功缓存；没有缓存时使用 `100 円 ≈ 4.30 元` 的内置参考值。
- 薪资、开支、报价方向和主题存储在本机浏览器。无效输入会显示提示，浏览器会保留上一个有效值供下次打开。汇率请求只获取公开数据。「重置所有数据」清除本应用保存的数据并恢复默认值。旧版的薪资、税前/税后设置和年发薪月数会迁移。
- 首次成功加载并完成 Service Worker 缓存后可离线使用。iPhone Safari 可通过「分享」→「添加到主屏幕」安装，Chromium 兼容浏览器可使用其安装菜单。新版缓存就绪后，选择页面上的「应用更新」即可刷新，也可关闭所有该应用页面再重新打开。

## 本地运行与测试

需要 Node.js 22 或更新版本。运行站点本身只需静态 HTTP 服务。

```bash
git clone https://github.com/ISunki/jpy-calculator.git
cd jpy-calculator
npm run dev
```

如果 Windows PowerShell 阻止运行 npm.ps1，请使用 `npm.cmd run dev`。

访问 [本地预览](http://localhost:8080/jpy-calculator/)。此预览使用与 GitHub Pages 相同的子路径，并支持在 localhost 测试 PWA。

```bash
npm ci
npm run check
npm test
npx playwright install chromium
npm run test:browser
```

`npm run check` 校验静态资源、离线清单、图标尺寸以及 JavaScript 语法。浏览器测试覆盖计算表单、汇率状态、移动端布局、Pages 子目录和 Service Worker 升级。Linux 上安装浏览器依赖可用 `npx playwright install --with-deps chromium`。已有 Chromium 时可运行 `BROWSER_EXECUTABLE=/path/to/chromium npm run test:browser`。可用 `BROWSER_ENGINE=webkit npm run test:browser` 运行 WebKit 兼容性用例，需先安装 Playwright WebKit。

## 文件结构与部署

- `index.html` 和 `assets/` 提供页面、样式和图标。
- `js/calculator.js`、`js/exchange.js` 和 `js/storage.js` 分别负责计算、获取汇率和本地数据管理。`js/app.js`、`js/forms.js` 和 `js/views.js` 负责交互和结果显示。
- `manifest.json` 和 `sw.js` 提供安装和离线支持。更新预缓存页面、脚本、样式或图标时，同时更新 `sw.js` 中的 `VERSION`。增减资源时同步修改其中的 `ASSETS`。

现有 Pages 配置从 `main` 的仓库根目录发布。`.nojekyll` 让 Pages 直接提供静态资源，无需构建前端或更换发布源。GitHub Actions 在 PR 与 `main` 推送上运行检查。审核并合并到 `main` 后，原有 Pages 流程会发布新版。可在仓库的 **Actions** 页面查看 Pages 部署结果。

如 Pages 被关闭，请在仓库 **Settings → Pages → Build and deployment** 中，将 **Source** 设为 **Deploy from a branch**，选择 **main** 和 **/(root)**，再选择 **Save**。
