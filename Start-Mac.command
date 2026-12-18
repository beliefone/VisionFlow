#!/bin/sh
cd "$(dirname "$0")" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if command -v python3 >/dev/null 2>&1; then
    exec python3 preview.py
fi
echo '请用 Chrome 打开 VisionFlow.html，或在 Python 3 环境中执行 python3 preview.py'
read -r answer
