#!/bin/bash
# ==========================================================
# 老绷家 — 阿里云服务器一键部署脚本
# ==========================================================
# 用法：
#   1. 在本地把项目打包上传到服务器
#   2. SSH 登录服务器，以 root 身份运行：
#      sudo bash /var/www/laobengjia/deploy/setup.sh
# ==========================================================
set -e

echo "========================================"
echo "  老绷家 - 服务器部署脚本"
echo "========================================"

# ── 配置项（按需修改） ──
DOMAIN="${DOMAIN:-}"              # 你的域名，留空则只用 IP
APP_DIR="/var/www/laobengjia"
NODE_VERSION="22"                  # 需要 Node.js 22+（内置 SQLite）

# ── 0. 检查是否为 root ──
if [ "$EUID" -ne 0 ]; then
    echo "❌ 请使用 root 或 sudo 运行此脚本"
    exit 1
fi

# ── 1. 安装系统依赖 ──
echo ""
echo "[1/8] 安装系统依赖..."
apt update -y
apt install -y curl gnupg nginx certbot python3-certbot-nginx sqlite3

# ── 2. 安装 Node.js 22（阿里云 Ubuntu 镜像） ──
echo ""
echo "[2/8] 安装 Node.js $NODE_VERSION..."
if ! command -v node &> /dev/null || [[ "$(node --version)" < "v22" ]]; then
    curl -fsSL https://deb.nodesource.com/setup_${NODE_VERSION}.x | bash -
    apt install -y nodejs
fi
echo "Node.js $(node --version)"
echo "npm $(npm --version)"

# ── 3. 创建数据目录并设置权限 ──
echo ""
echo "[3/8] 创建数据目录..."
mkdir -p "$APP_DIR/data"
chown -R www-data:www-data "$APP_DIR/data"
chmod 755 "$APP_DIR/data"

# ── 4. 安装 npm 依赖 ──
echo ""
echo "[4/8] 安装 npm 依赖..."
cd "$APP_DIR/battle-mode"
npm install --production 2>/dev/null || npm install
# ws 是 mock-server 的依赖，确保装好
npm install ws
chown -R www-data:www-data "$APP_DIR/battle-mode/node_modules"

# ── 5. 配置 Nginx ──
echo ""
echo "[5/8] 配置 Nginx..."

# 复制配置文件
cp "$APP_DIR/deploy/nginx/laobengjia.conf" /etc/nginx/sites-available/laobengjia.conf

# 如果配置了域名，取消 HTTPS server 块的注释并替换域名
if [ -n "$DOMAIN" ] && [ "$DOMAIN" != "你的域名" ]; then
    echo "  配置域名: $DOMAIN"
    # 这里可以做更复杂的替换，暂时让用户手动配置或用 certbot
fi

ln -sf /etc/nginx/sites-available/laobengjia.conf /etc/nginx/sites-enabled/
rm -f /etc/nginx/sites-enabled/default  # 移除默认站点

# 测试 Nginx 配置
if nginx -t; then
    echo "  ✅ Nginx 配置有效"
    systemctl reload nginx
else
    echo "  ⚠️  Nginx 配置有问题，请手动检查"
fi

# ── 6. 配置 HTTPS（如果已有域名） ──
echo ""
echo "[6/8] 配置 HTTPS..."
if [ -n "$DOMAIN" ] && [ "$DOMAIN" != "你的域名" ]; then
    echo "  正在申请 SSL 证书..."
    certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos --email "admin@$DOMAIN" || echo "  ⚠️  证书申请失败，请手动执行: sudo certbot --nginx -d $DOMAIN"
else
    echo "  跳过 — 未设置域名"
    echo "  提示：摄像头功能需要 HTTPS！"
    echo "  有域名后执行：sudo certbot --nginx -d 你的域名"
fi

# ── 7. 注册系统服务 ──
echo ""
echo "[7/8] 注册系统服务..."
cp "$APP_DIR/deploy/systemd/laobengjia.service" /etc/systemd/system/
systemctl daemon-reload
systemctl enable laobengjia
systemctl restart laobengjia

# 等待服务启动
sleep 2
if systemctl is-active --quiet laobengjia; then
    echo "  ✅ 后端服务已启动"
else
    echo "  ❌ 后端服务启动失败，查看日志: sudo journalctl -u laobengjia -n 50"
fi

# ── 8. 目录权限收尾 ──
echo ""
echo "[8/8] 设置目录权限..."
chown -R www-data:www-data "$APP_DIR"
chmod -R 755 "$APP_DIR"
# data 目录需要写权限
chmod 775 "$APP_DIR/data"

echo ""
echo "========================================"
echo "  ✅ 部署完成！"
echo "========================================"
echo ""
echo "  访问地址："
if [ -n "$DOMAIN" ] && [ "$DOMAIN" != "你的域名" ]; then
    echo "    https://$DOMAIN"
else
    echo "    http://服务器IP"
    echo "    ⚠️  HTTP 模式下摄像头不可用，请配置 HTTPS"
fi
echo ""
echo "  服务状态："
echo "    后端: $(systemctl is-active laobengjia)"
echo "    Nginx: $(systemctl is-active nginx)"
echo ""
echo "  常用命令："
echo "    sudo systemctl status laobengjia    # 查看后端状态"
echo "    sudo systemctl restart laobengjia   # 重启后端"
echo "    sudo journalctl -u laobengjia -f    # 实时查看日志"
echo "    sudo tail -f /var/log/nginx/access.log  # Nginx 访问日志"
echo ""
echo "  配置 HTTPS（必须有域名）："
echo "    sudo certbot --nginx -d 你的域名"
echo ""
echo "  数据库文件：$APP_DIR/data/laobengjia.db"
echo ""
