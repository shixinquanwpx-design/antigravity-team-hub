#!/usr/bin/env bash
# 在你的 Mac 桌面生成「反重力总控台.app」，可直接拖进 Dock（程序坞）一键打开！
set -euo pipefail

REPO_DIR="$(cd "$(dirname "$0")" && pwd)"
APP_DIR="$HOME/Desktop/反重力总控台.app"

rm -rf "$APP_DIR"
mkdir -p "$APP_DIR/Contents/MacOS"

cat > "$APP_DIR/Contents/Info.plist" << 'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key>
  <string>launch</string>
  <key>CFBundleIdentifier</key>
  <string>com.antigravity.teamhub</string>
  <key>CFBundleName</key>
  <string>反重力总控台</string>
  <key>CFBundleDisplayName</key>
  <string>反重力总控台</string>
  <key>CFBundleVersion</key>
  <string>1.0</string>
  <key>LSUIElement</key>
  <true/>
</dict>
</plist>
EOF

cat > "$APP_DIR/Contents/MacOS/launch" << EOF
#!/usr/bin/env bash
exec /bin/bash "$REPO_DIR/启动反重力总控台.command"
EOF

chmod +x "$APP_DIR/Contents/MacOS/launch" "$REPO_DIR/启动反重力总控台.command"

echo "✅ 已在桌面生成应用：$APP_DIR"
echo "👉 你可以直接把桌面上的「反重力总控台.app」拖到 Mac 底部 Dock（程序坞），以后点一下秒开！"
osascript -e 'display notification "已生成桌面应用，可直接拖进 Dock 程序坞！" with title "反重力总控台"'
