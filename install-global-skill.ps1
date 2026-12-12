$RepoDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$TargetDir = Join-Path $HOME ".gemini\config\skills\antigravity-team-hub"
New-Item -ItemType Directory -Force -Path $TargetDir | Out-Null
$Content = Get-Content (Join-Path $RepoDir ".agents\skills\antigravity-team-hub\SKILL.md") -Raw
$Content = $Content -replace "node bin/ag-team.js", "node `"$RepoDir\bin\ag-team.js`""
Set-Content -Path (Join-Path $TargetDir "SKILL.md") -Value $Content -Encoding UTF8
Write-Host "✅ 已将 antigravity-team-hub 注册为本机全局 Antigravity Skill：$TargetDir\SKILL.md"
Write-Host "   重启或新建反重力对话后，在任意窗口都可直接调度你的 15 位智能体团队！"
