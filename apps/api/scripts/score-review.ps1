# Scores reviews-v5.json and every reviews-v5-<flag>-off.json with run.mjs's
# judge (same Gemini judge as every other tool), then prints the table.
#
#   cd $HOME\Downloads\synapse-bench
#   .\score-v5.ps1
#
# run.mjs reads results\reviews-<SYNAPSE_VERSION>-<GEMINI_MODEL>.json, so each
# file is copied to that name first. All 48 PRs are already reviewed, so
# run.mjs only judges (it never re-reviews). Judge answers are cached in
# results\judge-<JUDGE_MODEL>.json; re-running resumes.
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$envFile = Join-Path $HOME 'Desktop\synapse\.env.bench'
$model = (Get-Content $envFile | Where-Object { $_ -match '^\s*GEMINI_MODEL\s*=' } |
  ForEach-Object { ($_ -split '=', 2)[1].Trim().Trim('"', "'") }) | Select-Object -First 1
if (-not $model) { $model = 'gemini-3.5-flash-lite' }

$files = Get-ChildItem (Join-Path $here 'results') -Filter 'reviews-v*.json' |
  Where-Object { $_.Name -notmatch '\.(details|summary|misses-.*)\.json$' -and $_.Name -notmatch "-$([regex]::Escape($model))\.json$" }
foreach ($f in $files) {
  $version = [IO.Path]::GetFileNameWithoutExtension($f.Name) -replace '^reviews-', ''
  # An incomplete file would make run.mjs fill the gaps with its own v1 reviews.
  $obj = Get-Content $f.FullName -Raw | ConvertFrom-Json; $count = @($obj.PSObject.Properties).Count
  if ($count -lt 48) { Write-Warning "$($f.Name): only $count/48 PRs reviewed; skipped (finish it with eval:review first)"; continue }
  Copy-Item $f.FullName (Join-Path $here "results\reviews-$version-$model.json") -Force
  Write-Host "== judging $version"
  $env:SYNAPSE_VERSION = $version
  node (Join-Path $here 'run.mjs')
}
Remove-Item Env:SYNAPSE_VERSION -ErrorAction SilentlyContinue
node (Join-Path $here 'run.mjs') score



