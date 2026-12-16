# Installs pipa for the current user, or removes it with -Uninstall: the exe
# under %LOCALAPPDATA%\Programs\pipa and a Start menu shortcut. No admin
# rights needed. Called by `wails3 task windows:install:local` and
# `windows:uninstall:local`.
param(
	[string]$Exe,
	[switch]$Uninstall
)
$ErrorActionPreference = 'Stop'

$name = 'pipa'
$dir = [IO.Path]::GetFullPath((Join-Path $env:LOCALAPPDATA "Programs\$name"))
$target = Join-Path $dir "$name.exe"
$shortcut = Join-Path ([Environment]::GetFolderPath('Programs')) "$name.lnk"

if ($Uninstall) {
	# Also an older copy an update moved aside while it ran.
	$running = Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith("$dir\", [StringComparison]::OrdinalIgnoreCase) }
	if ($running) {
		throw "Close pipa before uninstalling it ($($running[0].Path) is running)."
	}
	Remove-Item -LiteralPath $shortcut -Force -ErrorAction SilentlyContinue
	if (Test-Path -LiteralPath $dir) {
		Remove-Item -LiteralPath $dir -Recurse -Force
	}
	Write-Host "Removed $dir and $shortcut"
	return
}

if (-not $Exe -or -not (Test-Path -LiteralPath $Exe)) {
	throw "No pipa build at '$Exe'."
}
New-Item -ItemType Directory -Force -Path $dir | Out-Null

# A running pipa locks its exe against writes but not against renames: move
# it aside so the update works while it runs. Copies left by earlier updates
# go once nothing runs them anymore.
Get-ChildItem -LiteralPath $dir -Filter "$name.exe.*.old" | Remove-Item -Force -ErrorAction SilentlyContinue
if (Test-Path -LiteralPath $target) {
	Move-Item -LiteralPath $target -Destination "$target.$([DateTime]::UtcNow.Ticks).old"
	Get-ChildItem -LiteralPath $dir -Filter "$name.exe.*.old" | Remove-Item -Force -ErrorAction SilentlyContinue
}
Copy-Item -LiteralPath $Exe -Destination $target

$shell = New-Object -ComObject WScript.Shell
$link = $shell.CreateShortcut($shortcut)
$link.TargetPath = $target
$link.WorkingDirectory = $env:USERPROFILE
$link.Description = 'Desktop client for oh-my-pi'
$link.Save()

Write-Host "Installed $target and $shortcut"
