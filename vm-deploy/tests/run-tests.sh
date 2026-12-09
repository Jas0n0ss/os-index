#!/usr/bin/env bash
# Runs the contract tests, the mock-backed Linux tests, and (when PowerShell is
# installed) a dry run of all three Windows plans.

set -Eeuo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"

python3 "$HERE/test_contract.py"
bash "$HERE/test_scripts.sh"

if command -v pwsh >/dev/null 2>&1; then
    for platform in esxi pve workstation; do
        pwsh -NoProfile -File "$ROOT/scripts/deploy.ps1" \
            -Plan "$ROOT/plans/windows-11-$platform.json" -DryRun >/dev/null
        printf '[ok] powershell: %s dry run\n' "$platform"
    done
else
    printf '[skip] pwsh is not on PATH; PowerShell dry-run was skipped\n'
    printf '       (CI can run it in the PowerShell container; see README.md)\n'
fi

printf '\n[ok] all available tests passed\n'
