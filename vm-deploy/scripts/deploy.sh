#!/usr/bin/env bash
# vm-deploy — Linux/macOS entry point.
#
#   ./scripts/deploy.sh --plan plans/windows-11-esxi.json
#   ./scripts/deploy.sh --plan plans/windows-11-pve.json --dry-run
#
# The same plan, keys and stage order are used by scripts/deploy.ps1 on Windows.

set -Eeuo pipefail

# PLAN_FILE and DRY_RUN are consumed by invoke_plan in lib/common.sh.
# shellcheck disable=SC2034

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# shellcheck source=lib/common.sh
# shellcheck disable=SC1091
. "$HERE/lib/common.sh"

usage() {
    cat <<'USAGE'
vm-deploy — create a Windows VM on ESXi, Proxmox VE or VMware Workstation.

Usage:
  deploy.sh --plan <plan.json> [--dry-run]

Options:
  --plan <file>   Plan produced by the wizard or copied from plans/ (required).
  --dry-run       Validate and print every command; change nothing.
  -h, --help      Show this help.

Environment:
  ESXI_PASSWORD   ESXi/vCenter password when connection.passwordEnv is
                  ESXI_PASSWORD (the default). The wizard can pass it without
                  writing it to disk.

Exit codes:
  0 success, 1 bad plan or command failure, 2 usage error.
USAGE
}

while (($#)); do
    case "$1" in
        --plan)
            [[ $# -ge 2 ]] || { usage >&2; exit 2; }
            PLAN_FILE="$2"
            shift 2
            ;;
        --plan=*)
            # shellcheck disable=SC2034
            PLAN_FILE="${1#*=}"
            shift
            ;;
        --dry-run)
            # shellcheck disable=SC2034
            DRY_RUN=1
            shift
            ;;
        -h | --help)
            usage
            exit 0
            ;;
        *)
            printf '[error] unknown argument: %s\n\n' "$1" >&2
            usage >&2
            exit 2
            ;;
    esac
done

invoke_plan
