# 老绷家部署问题排查指南

## 常见问题及解决方案

---

### 🔴 问题 1：摄像头不能用 / 提示"请使用 HTTPS 访问"

**原因**：浏览器的 `getUserMedia` API 只能在**安全上下文**（HTTPS 或 localhost）中使用。
直接用 IP + HTTP 访问会被浏览器拒绝。

**解决方案**：

#### 方案 A：有域名（推荐）
1. 把域名解析到服务器 IP
2. SSH 登录服务器，执行：
   ```bash
   sudo apt install certbot python3-certbot-nginx -y
   sudo certbot --nginx -d 你的域名
   ```
3. 按提示输入邮箱，同意协议，自动配置 HTTPS
4. 用 `https://你的域名` 访问，摄像头就能用了

#### 方案 B：只有 IP，临时测试用
可以用**自签名证书**测试（浏览器会提示"不安全"，点"高级"→"继续访问"即可）：

```bash
# 创建自签名证书
sudo mkdir -p /etc/nginx/ssl
sudo openssl req -x509 -nodes -days 365 -newkey rsa:2048 \
  -keyout /etc/nginx/ssl/laobengjia.key \
  -out /etc/nginx/ssl/laobengjia.crt \
  -subj "/CN=localhost"
```

然后修改 Nginx 配置，启用 HTTPS server 块并指向自签名证书。

---

### 🔴 问题 2：数据传输严重问题 / 对战连不上 / 黑屏

可能的原因很多，按顺序排查：

#### 第一步：检查后端服务是否运行
```bash
sudo systemctl status laobengjia
```
- 如果显示 `active (running)` → 正常
- 如果显示 `failed` 或 `inactive` → 启动失败，查看日志：
  ```bash
  sudo journalctl -u laobengjia -n 50 --no-pager
  ```

**常见启动失败原因**：
- 端口 18080 被占用：`sudo lsof -i :18080`
- Node.js 版本太低（需要 v22+）：`node --version`
- 数据库目录没有写权限：`ls -la /var/www/laobengjia/data/`

#### 第二步：检查 Nginx 是否正常
```bash
sudo nginx -t
sudo systemctl status nginx
```
- `nginx -t` 必须显示 `test is successful`
- 如果配置有问题，检查 `/etc/nginx/sites-enabled/laobengjia.conf`

#### 第三步：检查 WebSocket 连接
打开浏览器开发者工具（F12）→ Network → WS（WebSocket）
- 看有没有 `/ws` 的连接
- 状态码应该是 `101 Switching Protocols`
- 如果是 404 或 502 → Nginx 代理配置有问题

**手动测试 WebSocket**：
```bash
# 在服务器上测试后端是否监听
curl http://127.0.0.1:18080/healthz
# 应该返回 {"ok":true}
```

#### 第四步：检查 WebRTC 连接（黑屏 / 看不到对方）
WebRTC 连接失败是最常见的"数据传输问题"。

**在浏览器控制台查看**（F12 → Console）：
- 有没有 `[rtc]` 开头的日志？
- ICE 连接状态是什么？（`new` → `checking` → `connected` 或 `failed`）

**常见原因及解决**：

| 原因 | 解决方案 |
|------|---------|
| 双方都在对称 NAT 后面（常见于移动网络、公司内网） | 需要 TURN 服务器中继 |
| STUN 服务器不通 | 换用国内 STUN（已配置腾讯、小米、B站） |
| 防火墙阻断 UDP | 服务器开放所有 UDP 端口，或用 TURN TCP |
| 信令没收到 | 检查 WebSocket 是否正常连接 |

**高级：配置 TURN 服务器**（如果 STUN 不行）：
1. 在服务器上安装 coturn：
   ```bash
   sudo apt install coturn -y
   ```
2. 配置 `/etc/turnserver.conf`
3. 在对战页面注入自定义 ICE 服务器（开发者工具控制台执行）：
   ```javascript
   window.__ICE_SERVERS__ = [
     { urls: 'stun:stun.qq.com:3478' },
     { urls: 'turn:你的服务器IP:3478', username: '用户名', credential: '密码' }
   ]
   ```
   然后刷新页面重新对战。

---

### 🔴 问题 3：商城 / 签到 / 统计不工作

检查 API 请求：
1. F12 → Network → Fetch/XHR
2. 看 `/api/...` 请求的状态码
   - 404 → Nginx 路由配置问题
   - 502 → 后端服务没启动
   - 500 → 后端报错，看日志

**查看后端日志**：
```bash
sudo journalctl -u laobengjia -f --no-pager
```

---

### 🔴 问题 4：静态资源 404 / 页面空白

检查 Nginx 的 `alias` 和 `root` 配置：
- 主界面 `/` → 文件在 `/var/www/laobengjia/index.html`
- 单人练习 `/solo/` → 文件在 `/var/www/laobengjia/solo-mode/index.html`
- 对战模式 `/battle/` → 文件在 `/var/www/laobengjia/battle-mode/dist/index.html`

**手动检查文件是否存在**：
```bash
ls -la /var/www/laobengjia/index.html
ls -la /var/www/laobengjia/solo-mode/index.html
ls -la /var/www/laobengjia/battle-mode/dist/index.html
```

---

## 快速自查清单

部署完成后，按这个顺序检查：

- [ ] 能打开首页（HTTP 或 HTTPS）
- [ ] `curl http://127.0.0.1:18080/healthz` 返回 `{"ok":true}`
- [ ] `sudo systemctl status laobengjia` 显示 active
- [ ] `sudo nginx -t` 测试通过
- [ ] 单人练习页面能正常打开
- [ ] 有 HTTPS 的话，摄像头能正常请求权限
- [ ] 对战模式能创建房间、加入房间
- [ ] 商城页面能加载、能签到
- [ ] 两个设备（不同网络）测试对战，能看到对方画面

---

## 常用命令速查

```bash
# 后端服务
sudo systemctl status laobengjia    # 查看状态
sudo systemctl restart laobengjia   # 重启
sudo journalctl -u laobengjia -f    # 实时日志
sudo journalctl -u laobengjia -n 100 --no-pager  # 最近100行

# Nginx
sudo nginx -t                       # 测试配置
sudo systemctl reload nginx         # 重载配置
sudo tail -f /var/log/nginx/access.log   # 访问日志
sudo tail -f /var/log/nginx/error.log    # 错误日志

# 数据库
sqlite3 /var/www/laobengjia/data/laobengjia.db
.tables   # 查看所有表
SELECT * FROM users;  # 查询用户

# 端口占用
sudo lsof -i :18080
sudo lsof -i :80
sudo lsof -i :443
```

---

## 联系支持

如果以上都排查了还是有问题，请提供以下信息：
1. 服务器操作系统和版本
2. 是用域名还是 IP 访问
3. 有没有配置 HTTPS
4. 浏览器控制台的错误截图（F12 → Console）
5. 后端日志最后 50 行：`sudo journalctl -u laobengjia -n 50 --no-pager`
6. Nginx 错误日志最后 20 行：`sudo tail -n 20 /var/log/nginx/error.log`
