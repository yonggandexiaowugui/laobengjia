# -*- coding: utf-8 -*-
"""
老绷家 - 阿里云一键部署脚本
用法：python deploy_to_server.py
"""
import os
import sys
import time
import paramiko

# ── 配置 ──
SERVER_IP = "47.105.59.179"
SERVER_USER = "root"
SERVER_PASS = "zdxZDX09301339."
PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REMOTE_DIR = "/var/www/laobengjia"
ZIP_NAME = "laobengjia-latest.zip"
ZIP_LOCAL = os.path.join(PROJECT_ROOT, ZIP_NAME)

def step(msg):
    print(f"\n{'='*50}")
    print(f"  {msg}")
    print(f"{'='*50}")

def exec_cmd(ssh, cmd, timeout=600):
    """执行远程命令，实时打印输出"""
    print(f"$ {cmd}")
    stdin, stdout, stderr = ssh.exec_command(cmd, get_pty=True, timeout=timeout)
    out = []
    err = []
    while not stdout.channel.exit_status_ready():
        if stdout.channel.recv_ready():
            data = stdout.channel.recv(1024).decode('utf-8', errors='replace')
            out.append(data)
            print(data, end='', flush=True)
    # 读取剩余
    rest = stdout.read().decode('utf-8', errors='replace')
    if rest:
        out.append(rest)
        print(rest, end='', flush=True)
    exit_code = stdout.channel.recv_exit_status()
    err_out = stderr.read().decode('utf-8', errors='replace')
    if err_out:
        print(err_out, end='', flush=True)
        err.append(err_out)
    print()
    return exit_code, ''.join(out), ''.join(err)

def main():
    print("""
╔══════════════════════════════════════════════════╗
║       老绷家 - 阿里云一键部署                       ║
╚══════════════════════════════════════════════════╝
""")
    print(f"服务器: {SERVER_IP}")
    print(f"项目根目录: {PROJECT_ROOT}")

    # ── Step 1: 本地构建 React ──
    step("Step 1/4: 本地构建 battle-mode")
    battle_dir = os.path.join(PROJECT_ROOT, "battle-mode")
    import subprocess
    r = subprocess.run(
        ["npm", "run", "build"],
        cwd=battle_dir, shell=True
    )
    if r.returncode != 0:
        print("❌ 构建失败！")
        sys.exit(1)
    print("✅ 构建完成")

    # ── Step 2: 打包 ZIP ──
    step("Step 2/4: 打包部署文件")
    import zipfile
    if os.path.exists(ZIP_LOCAL):
        os.remove(ZIP_LOCAL)

    # 需要打包的文件/目录
    items = [
        ("index.html", "index.html"),
        ("assets", "assets"),
        ("battle-mode/mock-server.mjs", "battle-mode/mock-server.mjs"),
        ("battle-mode/package.json", "battle-mode/package.json"),
        ("battle-mode/package-lock.json", "battle-mode/package-lock.json"),
        ("battle-mode/dist", "battle-mode/dist"),
        ("solo-mode", "solo-mode"),
        ("deploy", "deploy"),
    ]

    print("正在打包...")
    with zipfile.ZipFile(ZIP_LOCAL, 'w', zipfile.ZIP_DEFLATED) as zf:
        for src_rel, arc_rel in items:
            src = os.path.join(PROJECT_ROOT, src_rel)
            if not os.path.exists(src):
                print(f"  ⚠️  跳过不存在: {src_rel}")
                continue
            if os.path.isdir(src):
                for root, dirs, files in os.walk(src):
                    for f in files:
                        full = os.path.join(root, f)
                        arc = os.path.join(arc_rel, os.path.relpath(full, src))
                        zf.write(full, arc)
            else:
                zf.write(src, arc_rel)
            print(f"  📦 {src_rel}")

    size_mb = os.path.getsize(ZIP_LOCAL) / 1024 / 1024
    print(f"\n✅ 打包完成: {ZIP_NAME} ({size_mb:.1f} MB)")

    # ── Step 3: 上传到服务器 ──
    step("Step 3/4: 上传到服务器")
    print(f"连接 {SERVER_USER}@{SERVER_IP} ...")

    ssh = paramiko.SSHClient()
    ssh.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    ssh.connect(SERVER_IP, username=SERVER_USER, password=SERVER_PASS, timeout=30)
    print("✅ SSH 连接成功")

    # 检测系统
    print("\n检测服务器环境...")
    code, out, _ = exec_cmd(ssh, "cat /etc/os-release | head -3")
    code, mem_out, _ = exec_cmd(ssh, "free -h | head -2")

    # 创建远程目录
    exec_cmd(ssh, f"mkdir -p {REMOTE_DIR}")

    # SCP 上传
    print(f"\n上传 {ZIP_NAME} ...")
    with SCPClient(ssh.get_transport(), socket_timeout=300) as scp:
        scp.put(ZIP_LOCAL, f"/tmp/{ZIP_NAME}")
    print("✅ 上传完成")

    # ── Step 4: 在服务器上部署 ──
    step("Step 4/4: 服务器上执行部署")

    # 解压
    exec_cmd(ssh, f"cd /tmp && unzip -o {ZIP_NAME} -d {REMOTE_DIR}")
    exec_cmd(ssh, f"rm /tmp/{ZIP_NAME}")

    # 检测包管理器（apt 还是 yum）
    code, pkg_out, _ = exec_cmd(ssh, "which apt 2>/dev/null && echo 'apt' || (which yum 2>/dev/null && echo 'yum') || echo 'unknown'")
    pkg_manager = 'apt' if 'apt' in pkg_out else 'yum'
    print(f"检测到包管理器: {pkg_manager}")

    # 安装依赖
    print("\n── 安装系统依赖 ──")
    if pkg_manager == 'apt':
        exec_cmd(ssh, "apt-get update -y && apt-get install -y curl gnupg nginx certbot python3-certbot-nginx", timeout=300)
    else:
        exec_cmd(ssh, "yum install -y curl epel-release nginx certbot python3-certbot-nginx", timeout=300)

    # 安装 Node.js 22
    print("\n── 安装 Node.js 22 ──")
    code, node_ver, _ = exec_cmd(ssh, "node --version 2>&1 || true")
    if 'v22' not in node_ver and 'v23' not in node_ver:
        if pkg_manager == 'apt':
            exec_cmd(ssh, "curl -fsSL https://deb.nodesource.com/setup_22.x | bash - && apt-get install -y nodejs", timeout=300)
        else:
            exec_cmd(ssh, "curl -fsSL https://rpm.nodesource.com/setup_22.x | bash - && yum install -y nodejs", timeout=300)
    else:
        print(f"Node.js 已安装: {node_ver.strip()}")

    # 安装 npm 依赖
    print("\n── 安装 npm 依赖 ──")
    exec_cmd(ssh, f"cd {REMOTE_DIR}/battle-mode && npm install ws --production 2>&1 | tail -5", timeout=180)

    # 配置 Nginx
    print("\n── 配置 Nginx ──")
    if pkg_manager == 'apt':
        nginx_conf_dir = "/etc/nginx/sites-available"
        nginx_enabled_dir = "/etc/nginx/sites-enabled"
        exec_cmd(ssh, f"cp {REMOTE_DIR}/deploy/nginx/laobengjia.conf {nginx_conf_dir}/laobengjia.conf")
        exec_cmd(ssh, f"ln -sf {nginx_conf_dir}/laobengjia.conf {nginx_enabled_dir}/laobengjia.conf")
        exec_cmd(ssh, f"rm -f {nginx_enabled_dir}/default")
    else:
        nginx_conf_dir = "/etc/nginx/conf.d"
        exec_cmd(ssh, f"cp {REMOTE_DIR}/deploy/nginx/laobengjia.conf {nginx_conf_dir}/laobengjia.conf")

    # 由于没有域名，先创建一个监听 80 端口的临时配置（不用 HTTPS）
    temp_conf = f"""server {{
    listen 80 default_server;
    server_name _;
    root {REMOTE_DIR};
    index index.html;

    gzip on;
    gzip_types text/plain text/css application/json application/javascript text/xml application/xml image/svg+xml;
    gzip_min_length 1024;

    location = / {{
        try_files /index.html =404;
    }}

    location /solo/ {{
        alias {REMOTE_DIR}/solo-mode/;
        index index.html;
        try_files $uri $uri/ /solo/index.html;
    }}

    location /battle/ {{
        alias {REMOTE_DIR}/battle-mode/dist/;
        index index.html;
        try_files $uri $uri/ /battle/index.html;
    }}

    location /ws {{
        proxy_pass http://127.0.0.1:18080;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_read_timeout 3600s;
    }}

    location /rooms {{
        proxy_pass http://127.0.0.1:18080;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
    }}

    location /api {{
        proxy_pass http://127.0.0.1:18080;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
    }}

    location /healthz {{
        proxy_pass http://127.0.0.1:18080;
    }}

    location /assets/ {{
        expires 7d;
        add_header Cache-Control "public, immutable";
    }}
}}
"""
    exec_cmd(ssh, f"cat > /etc/nginx/conf.d/laobengjia.conf << 'EOF'\n{temp_conf}\nEOF")

    # 如果有 sites-available，也写一份
    if pkg_manager == 'apt':
        exec_cmd(ssh, f"cat > /etc/nginx/sites-available/laobengjia.conf << 'EOF'\n{temp_conf}\nEOF")

    # 测试 nginx 配置
    exec_cmd(ssh, "nginx -t")

    # 启动 nginx
    exec_cmd(ssh, "systemctl enable nginx && systemctl restart nginx")

    # 注册 mock-server 系统服务
    print("\n── 注册后端服务 ──")
    service_file = f"""[Unit]
Description=Laobengjia Mock Room Server
After=network.target

[Service]
Type=simple
User=root
WorkingDirectory={REMOTE_DIR}/battle-mode
ExecStart=/usr/bin/node {REMOTE_DIR}/battle-mode/mock-server.mjs
Restart=always
RestartSec=5
StandardOutput=journal
StandardError=journal
Environment=NODE_ENV=production

[Install]
WantedBy=multi-user.target
"""
    exec_cmd(ssh, f"cat > /etc/systemd/system/laobengjia.service << 'EOF'\n{service_file}\nEOF")
    exec_cmd(ssh, "systemctl daemon-reload")
    exec_cmd(ssh, "systemctl enable laobengjia && systemctl restart laobengjia")

    # 等待服务启动
    time.sleep(3)
    exec_cmd(ssh, "sleep 2 && systemctl status laobengjia --no-pager | head -10")
    exec_cmd(ssh, "curl -s http://localhost:18080/healthz")

    # 设置目录权限
    exec_cmd(ssh, f"chown -R root:root {REMOTE_DIR} && chmod -R 755 {REMOTE_DIR}")

    step("部署完成！")
    print(f"""
✅ 部署成功！

访问地址: http://{SERVER_IP}

服务状态:
  • Nginx:     http://{SERVER_IP}
  • 主界面:    http://{SERVER_IP}/
  • 对战模式:  http://{SERVER_IP}/battle/
  • 商城:      http://{SERVER_IP}/battle/?page=shop
  • 单人练习:  http://{SERVER_IP}/solo/
  • 健康检查:  http://{SERVER_IP}/healthz

管理命令:
  systemctl status laobengjia    # 后端状态
  systemctl restart laobengjia   # 重启后端
  journalctl -u laobengjia -f    # 实时日志
  systemctl status nginx         # Nginx 状态
  nginx -t && systemctl reload nginx  # 重载 Nginx

后续可选:
  • 绑定域名后配置 HTTPS: certbot --nginx -d 你的域名
  • 修改 Nginx 配置: /etc/nginx/conf.d/laobengjia.conf
""")

    ssh.close()
    # 清理本地 zip
    # os.remove(ZIP_LOCAL)

if __name__ == "__main__":
    main()
