$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$extension = Join-Path $PSScriptRoot 'extension'
if ((Test-Path -LiteralPath '.git') -or ((Get-Item -LiteralPath $extension).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    throw '请在解压后的视动目录中运行，不能直接更新源码。'
}
function Read-VisionFlowManifest($folder) {
    $manifest = Get-Content -LiteralPath (Join-Path $folder 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($manifest.name -cne 'VisionFlow · 视动' -or $manifest.version -notmatch '^(0|[1-9]\d{0,4})(\.(0|[1-9]\d{0,4})){2}$') {
        throw '无法识别视动安装目录。'
    }
    if ($manifest.background.service_worker -eq 'launch.js' -and (Test-Path -LiteralPath (Join-Path $folder 'launch.js'))) {
        $browser = 'Chromium'
    } elseif ($manifest.browser_specific_settings.gecko.id -eq 'visionflow@beliefone.github.io' -and (Test-Path -LiteralPath (Join-Path $folder 'panel.js'))) {
        $browser = 'Firefox'
    } else { throw '浏览器版本无法识别。' }
    return @{browser=$browser; version=$manifest.version}
}
$current = Read-VisionFlowManifest $extension
Write-Host "正在检查视动 $($current.browser) 版更新，当前 v$($current.version)…"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$release = Invoke-RestMethod -Uri 'https://api.github.com/repos/beliefone/VisionFlow/releases/latest' -TimeoutSec 15
if ($release.draft -ne $false -or $release.prerelease -ne $false -or $release.tag_name -cnotmatch '^v(0|[1-9]\d{0,4})(\.(0|[1-9]\d{0,4})){2}$') {
    throw '没有可验证的正式版。'
}
$version = $release.tag_name.Substring(1)
foreach ($component in $version.Split('.')) {
    if ([int]$component -gt 65535) { throw '版本号超出范围。' }
}
if ([version]$version -le [version]$current.version) { Write-Host '暂无更新。'; return }
$name = "VisionFlow-$($current.browser)-$version.zip"
$asset = @($release.assets | Where-Object { $_.name -ceq $name -and $_.state -eq 'uploaded' })
if ($asset.Count -ne 1 -or $asset[0].digest -notmatch '^sha256:[0-9a-f]{64}$') { throw '新版安装包或校验信息缺失。' }
$token = [guid]::NewGuid().ToString('N')
$work = Join-Path $PSScriptRoot ".vf-update-$token"
$backup = Join-Path $PSScriptRoot "extension-backup-$($current.version)-$token"
New-Item -ItemType Directory -Path $work | Out-Null
try {
    $zip = Join-Path $work 'update.zip'
    Write-Host "正在下载 $name…"
    $ProgressPreference = 'SilentlyContinue'
    Invoke-WebRequest -UseBasicParsing -Uri "https://github.com/beliefone/VisionFlow/releases/download/v$version/$name" -OutFile $zip -TimeoutSec 180
    if ("sha256:$((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash)" -ne $asset[0].digest) { throw '安装包校验失败，保留原版。' }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::ExtractToDirectory($zip, (Join-Path $work 'unpacked'))
    $next = Join-Path $work 'unpacked/extension'
    $candidate = Read-VisionFlowManifest $next
    foreach ($file in 'index.html','app.mjs','sites.js','engine.mjs','vision.mjs','manifest.json') {
        if (!(Get-Item -LiteralPath (Join-Path $next $file)).Length) { throw '安装包不完整，保留原版。' }
    }
    if ($candidate.browser -ne $current.browser -or $candidate.version -ne $version) {
        throw '安装包内容不匹配，保留原版。'
    }
    [IO.Directory]::Move($extension, $backup)
    try { [IO.Directory]::Move($next, $extension) }
    catch {
        [IO.Directory]::Move($backup, $extension)
        throw
    }
    Write-Host "已更新至 v$version，原版保存在 $backup。请重新加载扩展并刷新视频页。"
} finally {
    Remove-Item -LiteralPath $work -Recurse -Force
}
