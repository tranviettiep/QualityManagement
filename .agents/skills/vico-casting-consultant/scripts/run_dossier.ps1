# Wrapper đa máy trạm cho Phòng NCCN VICO — Tự động chọn môi trường Python & nạp cấu hình ~/.vico-nccn/config.env
$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$cfgFile = Join-Path $HOME ".vico-nccn\config.env"
if (Test-Path $cfgFile) {
    Get-Content $cfgFile -Encoding UTF8 | ForEach-Object {
        $line = $_.Trim()
        if ($line -and -not $line.StartsWith("#") -and $line.Contains("=")) {
            $parts = $line -split "=", 2
            $k = $parts[0].Trim()
            $v = $parts[1].Trim().Trim('"').Trim("'")
            if ($k -and $v -and -not [Environment]::GetEnvironmentVariable($k, "Process")) {
                [Environment]::SetEnvironmentVariable($k, $v, "Process")
            }
        }
    }
}

$scriptPy = Join-Path $PSScriptRoot "qms_dossier.py"

$pyCandidates = @(
    (Join-Path $HOME ".vico-nccn-venv\Scripts\python.exe"),
    (Join-Path (Get-Location).Path ".venv\Scripts\python.exe")
)

$realScriptDir = (Get-Item $scriptPy).DirectoryName
$cur = Get-Item $realScriptDir
while ($null -ne $cur) {
    $repoVenv = Join-Path $cur.FullName ".venv\Scripts\python.exe"
    if (Test-Path $repoVenv) {
        $pyCandidates += $repoVenv
        break
    }
    $cur = $cur.Parent
}

$selectedPy = $null
foreach ($cand in $pyCandidates) {
    if ($cand -and (Test-Path $cand)) {
        $selectedPy = $cand
        break
    }
}

if ($selectedPy) {
    & $selectedPy $scriptPy @args
    exit $LASTEXITCODE
}

if (Get-Command python -ErrorAction SilentlyContinue) {
    & python $scriptPy @args
    exit $LASTEXITCODE
}

if (Get-Command py -ErrorAction SilentlyContinue) {
    & py -3 $scriptPy @args
    exit $LASTEXITCODE
}

Write-Error "Không tìm thấy Python trên máy trạm. Vui lòng chạy file CAI_DAT_1_CHAM_NCCN.bat trong thư mục _cai_dat_may_nccn."
exit 1
