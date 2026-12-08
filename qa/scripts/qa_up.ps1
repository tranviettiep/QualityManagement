$ErrorActionPreference = "Stop"

$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..\..")
Push-Location $RepoRoot

try {
    $dirty = git status --porcelain
    if (-not [string]::IsNullOrWhiteSpace(($dirty -join "`n"))) {
        $dirtyText = ($dirty -join "`n")
        [Console]::Error.WriteLine("[FATAL][QA-UP] Working tree is dirty (git status --porcelain is not empty). Commit or stash changes before running qa_up.ps1:`n$dirtyText")
        exit 1
    }

    $headSha = (git rev-parse HEAD).Trim()
    Write-Host "[qa_up] Git working tree clean. Building QA stack at HEAD=$headSha..."

    docker compose -f docker-compose.qa.yml up -d --build
    if ($LASTEXITCODE -ne 0) {
        [Console]::Error.WriteLine("[FATAL][QA-UP] docker compose up --build failed with exit code $LASTEXITCODE")
        exit $LASTEXITCODE
    }

    # Wait up to 30s for backend-qa /api/health
    $healthy = $false
    for ($i = 0; $i -lt 30; $i++) {
        try {
            $resp = Invoke-RestMethod -Uri "http://localhost:8001/api/health" -Method Get -TimeoutSec 2
            if ($resp.status -eq "ok") {
                $healthy = $true
                break
            }
        } catch {
            Start-Sleep -Seconds 1
        }
    }

    if (-not $healthy) {
        [Console]::Error.WriteLine("[FATAL][QA-UP] backend-qa did not become healthy on http://localhost:8001/api/health")
        exit 1
    }

    $shaFile = Join-Path $RepoRoot "qa\.last_build_sha"
    [System.IO.File]::WriteAllText($shaFile, $headSha)
    Write-Host "[qa_up] OK - Recorded build SHA $headSha -> qa/.last_build_sha"
} finally {
    Pop-Location
}
