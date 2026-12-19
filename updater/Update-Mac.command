#!/bin/zsh -f
# Run beside the unpacked extension, never inside a source checkout.
set -eu
cd -- "${0:A:h}"
export PATH=/usr/bin:/bin:/usr/sbin:/sbin
fail() { print -u2 -- "$1"; exit 1; }
[[ -d extension && ! -L extension && ! -e .git ]] || fail '请在解压后的视动目录中运行，不能直接更新源码。'
read_field() { plutil -extract "$2" raw "$1"; }
identify() {
  local file="$1/manifest.json"
  [[ $(read_field "$file" name) == 'VisionFlow · 视动' ]] || return 1
  if [[ $(read_field "$file" background.service_worker 2>/dev/null) == launch.js && -f "$1/launch.js" ]]; then
    print Chromium
  elif [[ $(read_field "$file" browser_specific_settings.gecko.id 2>/dev/null) == visionflow@beliefone.github.io && -f "$1/panel.js" ]]; then
    print Firefox
  else
    return 1
  fi
}
browser=$(identify extension) || fail '无法识别视动安装目录。'
current=$(read_field extension/manifest.json version)
work=$(mktemp -d ./.vf-update.XXXXXXXX)
trap 'rm -rf -- "$work"' EXIT
download() { curl -fsSL --proto '=https' --max-time 180 --connect-timeout 12 -o "$2" "$1" || fail '下载失败，请检查网络后重试。'; }
print "正在检查视动 $browser 版更新，当前 v$current…"
release="$work/release.json"
download https://api.github.com/repos/beliefone/VisionFlow/releases/latest "$release"
tag=$(read_field "$release" tag_name)
pattern='^(0|[1-9][0-9]{0,4})\.(0|[1-9][0-9]{0,4})\.(0|[1-9][0-9]{0,4})$'
[[ "$tag" == v* && ${tag#v} =~ $pattern && "$current" =~ $pattern &&
   $(read_field "$release" draft) == false && $(read_field "$release" prerelease) == false ]] || fail '没有可验证的正式版。'
for component in ${(s:.:)${tag#v}}; do
  (( component <= 65535 )) || fail '版本号超出范围。'
done
autoload -Uz is-at-least
if is-at-least "${tag#v}" "$current"; then
  print '暂无更新。'
  exit 0
fi
name="VisionFlow-$browser-${tag#v}.zip"
digest=''
count=$(read_field "$release" assets)
for ((i=0; i<count; i++)); do
  if [[ $(read_field "$release" assets.$i.name) == "$name" && $(read_field "$release" assets.$i.state) == uploaded ]]; then
    digest=$(read_field "$release" assets.$i.digest)
    break
  fi
done
[[ "$digest" =~ '^sha256:[a-f0-9]{64}$' ]] || fail '新版安装包或校验信息缺失，请稍后重试。'
print "正在下载 $name…"
download "https://github.com/beliefone/VisionFlow/releases/download/$tag/$name" "$work/update.zip"
actual=$(shasum -a 256 "$work/update.zip")
[[ "sha256:${actual%% *}" == "$digest" ]] || fail '安装包校验失败，保留原版。'
tar -xf "$work/update.zip" -C "$work" extension
next="$work/extension"
for file in index.html app.mjs sites.js engine.mjs vision.mjs manifest.json; do
  [[ -s "$next/$file" ]] || fail '安装包不完整，保留原版。'
done
[[ -z $(find "$next" -type l -print -quit) &&
   $(identify "$next") == "$browser" && $(read_field "$next/manifest.json" version) == "${tag#v}" ]] || fail '安装包内容不匹配，保留原版。'
backup="extension-backup-$current-${work##*.}"
[[ ! -e "$backup" && ! -L "$backup" ]] || fail '备份路径已存在。'
mv extension "$backup"
if ! mv "$next" extension; then
  mv "$backup" extension
  fail '替换失败，已恢复原版。'
fi
print "已更新至 $tag，原版保存在 $backup。请重新加载扩展并刷新视频页。"
