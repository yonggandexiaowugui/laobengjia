# 老绷家 — 本地构建打包脚本（Windows PowerShell）
# 用法：在项目根目录执行 .\deploy\pack.ps1
# 输出：laobengjia-v2.0.0.zip（准备上传到阿里云服务器）

$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$Version = "2.0.0"
$ZipName = "laobengjia-v$Version.zip"
$TempDir = Join-Path $env:TEMP "laobengjia-deploy"

Write-Host "========================================" -ForegroundColor Cyan
Write-Host "  老绷家 - 本地构建打包" -ForegroundColor Cyan
Write-Host "========================================" -ForegroundColor Cyan

# ── 1. 构建 battle-mode（React 前端） ──
Write-Host "`n[1/3] 构建 battle-mode..." -ForegroundColor Yellow
Push-Location (Join-Path $ProjectRoot "battle-mode")
try {
    npm run build
    if ($LASTEXITCODE -ne 0) {
        Write-Host "  ❌ 构建失败" -ForegroundColor Red
        exit 1
    }
} finally {
    Pop-Location
}
Write-Host "  ✅ dist 已生成" -ForegroundColor Green

# ── 2. 整理要上传的文件 ──
Write-Host "`n[2/3] 整理部署文件..." -ForegroundColor Yellow

# 清空临时目录
if (Test-Path $TempDir) { Remove-Item -Recurse -Force $TempDir }
New-Item -ItemType Directory -Force -Path $TempDir | Out-Null

# 复制文件函数
function Copy-DeployItem($relativePath) {
    $src = Join-Path $ProjectRoot $relativePath
    $dst = Join-Path $TempDir $relativePath

    if (-not (Test-Path $src)) {
        Write-Host "  ⚠️  文件不存在: $relativePath" -ForegroundColor Yellow
        return
    }

    $dstParent = Split-Path -Parent $dst
    if (-not (Test-Path $dstParent)) {
        New-Item -ItemType Directory -Force -Path $dstParent | Out-Null
    }

    Copy-Item -Recurse -Force $src $dst
    Write-Host "  📄 $relativePath" -ForegroundColor Gray
}

# 主界面
Copy-DeployItem "index.html"

# 静态资源
if (Test-Path (Join-Path $ProjectRoot "assets")) {
    Copy-DeployItem "assets"
}

# 后端
Copy-DeployItem "battle-mode\mock-server.mjs"
Copy-DeployItem "battle-mode\package.json"
Copy-DeployItem "battle-mode\package-lock.json"

# 前端构建产物
Copy-DeployItem "battle-mode\dist"

# 单人练习
Copy-DeployItem "solo-mode"

# 部署配置
Copy-DeployItem "deploy"

# ── 3. 打包成 ZIP ──
Write-Host "`n[3/3] 打包 ZIP..." -ForegroundColor Yellow
$ZipPath = Join-Path $ProjectRoot $ZipName

# 删除旧的 zip
if (Test-Path $ZipPath) { Remove-Item -Force $ZipPath }

# 使用 .NET 的 ZipFile 创建
Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::CreateFromDirectory($TempDir, $ZipPath, [System.IO.Compression.CompressionLevel]::Optimal, $false)

# 清空临时目录
Remove-Item -Recurse -Force $TempDir

# 显示结果
$Size = [math]::Round((Get-Item $ZipPath).Length / 1MB, 1)
Write-Host "" -ForegroundColor Green
Write-Host "========================================" -ForegroundColor Green
Write-Host "  ✅ 打包完成！" -ForegroundColor Green
Write-Host "========================================" -ForegroundColor Green
Write-Host "  文件：$ZipName" -ForegroundColor White
Write-Host "  大小：${Size}MB" -ForegroundColor White
Write-Host "  路径：$ZipPath" -ForegroundColor White
Write-Host "`n  接下来：上传到阿里云服务器部署" -ForegroundColor Cyan
