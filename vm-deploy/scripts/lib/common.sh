#!/usr/bin/env bash
# vm-deploy — shared parameter contract and deployment flow (Linux/macOS).
#
# deploy.sh sources this file, loads one plan, validates it and calls the same
# five platform hooks for every platform:
#
#   platform_preflight -> platform_create -> platform_start -> platform_summary
#
# The PowerShell twin (scripts/lib/common.ps1) implements the same stages with
# the same plan keys and the same hook names, so a plan and its log read the
# same on Windows and on Linux.

# The plan variables loaded below are consumed by the platform adapters that
# are sourced later, so unused-variable warnings are expected in this file.
# shellcheck disable=SC2034

VMD_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

PLAN_FILE="${PLAN_FILE:-}"
PLAN_DIR=""
DRY_RUN="${DRY_RUN:-0}"

# --------------------------------------------------------------- output

step() { printf '\n[%s] %s\n' "$1" "$2"; }
ok() { printf '[ok] %s\n' "$*"; }
warn() { printf '[warn] %s\n' "$*" >&2; }
die() {
    printf '[error] %s\n' "$*" >&2
    exit 1
}
cmd_line() {
    printf '+'
    local arg
    for arg in "$@"; do printf ' %q' "$arg"; done
    printf '\n'
}

# ------------------------------------------------------------- plan I/O

have() { command -v "$1" >/dev/null 2>&1; }

need() {
    if ((DRY_RUN)); then return 0; fi
    have "$1" || die "'$1' is required but was not found on PATH"
}

# Print one plan value. Objects are addressed with dotted paths: vm.cpu.
# null and missing values print nothing; false prints "false".
plan_raw() {
    jq -r --arg key "$1" '
        getpath($key | split("."))
        | if . == null then empty else . end
    ' "$PLAN_FILE"
}

plan_str() {
    local value
    value="$(plan_raw "$1" 2>/dev/null || true)"
    printf '%s' "$value"
}

plan_num() {
    local value
    value="$(plan_raw "$1" 2>/dev/null || true)"
    printf '%s' "${value:-0}"
}

plan_is_true() { [[ "$(plan_raw "$1" 2>/dev/null || true)" == "true" ]]; }

is_int() { [[ "$1" =~ ^[0-9]+$ ]]; }
in_range() { is_int "$1" && (($1 >= $2 && $1 <= $3)); }

# Plan strings feed commands and the Workstation .vmx; a line break would let a
# value escape its line, so every free-form field is checked before use.
assert_single_line() {
    case "$2" in
        *$'\n'* | *$'\r'*) die "$1 must not contain a line break" ;;
    esac
}

load_plan() {
    [[ -n "$PLAN_FILE" ]] || die "no plan given (use --plan <file.json>)"
    [[ -f "$PLAN_FILE" ]] || die "plan not found: $PLAN_FILE"
    need jq
    jq -e . "$PLAN_FILE" >/dev/null 2>&1 || die "plan is not valid JSON: $PLAN_FILE"

    PLAN_FILE="$(cd "$(dirname "$PLAN_FILE")" && pwd)/$(basename "$PLAN_FILE")"
    PLAN_DIR="$(dirname "$PLAN_FILE")"

    PLATFORM="$(plan_str platform)"
    SCHEMA_VERSION="$(plan_num schemaVersion)"

    VM_NAME="$(plan_str vm.name)"
    VM_TEMPLATE="$(plan_str vm.template)"
    GUEST_OS="$(plan_str vm.guestOs)"
    VM_CPU="$(plan_num vm.cpu)"
    VM_RAM="$(plan_num vm.memoryMb)"
    VM_DISK="$(plan_num vm.diskGb)"
    VM_FIRMWARE="$(plan_str vm.firmware)"
    VM_HWVERSION="$(plan_num vm.hardwareVersion)"
    VM_VMID="$(plan_num vm.vmid)"

    VM_SECURE=false
    if plan_is_true vm.secureBoot; then VM_SECURE=true; fi
    VM_VTPM=false
    if plan_is_true vm.vtpm; then VM_VTPM=true; fi

    CONN_HOST="$(plan_str connection.host)"
    CONN_USER="$(plan_str connection.user)"
    CONN_PORT="$(plan_num connection.port)"
    CONN_PASSWORD_ENV="$(plan_str connection.passwordEnv)"
    CONN_GOVC="$(plan_str connection.govcPath)"
    CONN_VMRUN="$(plan_str connection.vmrunPath)"
    CONN_INSECURE=false
    if plan_is_true connection.insecure; then CONN_INSECURE=true; fi

    STORE_DATASTORE="$(plan_str storage.datastore)"
    STORE_DISK_FORMAT="$(plan_str storage.diskFormat)"
    STORE_DIR="$(plan_str storage.directory)"

    NET_NAME="$(plan_str network.name)"
    NET_ADAPTER="$(plan_str network.adapter)"
    NET_MAC="$(plan_str network.mac)"

    MEDIA_ISO="$(plan_str media.iso)"
    MEDIA_VIRTIO="$(plan_str media.virtioIso)"

    OPT_START=true
    if [[ "$(plan_raw options.start 2>/dev/null || true)" == "false" ]]; then OPT_START=false; fi
    if plan_is_true options.dryRun; then DRY_RUN=1; fi

    # Defaults that keep plans short without changing their meaning.
    if [[ -z "$VM_FIRMWARE" ]]; then VM_FIRMWARE=efi; fi
    if [[ -z "$VM_HWVERSION" || "$VM_HWVERSION" == "0" ]]; then VM_HWVERSION=20; fi
    if [[ -z "$STORE_DISK_FORMAT" ]]; then STORE_DISK_FORMAT=thin; fi
    if [[ -z "$NET_ADAPTER" ]]; then NET_ADAPTER=e1000e; fi
    if [[ -z "$CONN_PORT" || "$CONN_PORT" == "0" ]]; then CONN_PORT=22; fi
    if [[ -z "$CONN_PASSWORD_ENV" && "$PLATFORM" == "esxi" ]]; then
        CONN_PASSWORD_ENV=ESXI_PASSWORD
    fi

    # Workstation paths are local; make them absolute against the plan file.
    if [[ "$PLATFORM" == "workstation" ]]; then
        if [[ -n "$STORE_DIR" ]]; then STORE_DIR="$(resolve_local "$STORE_DIR")"; fi
        if [[ -n "$MEDIA_ISO" ]]; then MEDIA_ISO="$(resolve_local "$MEDIA_ISO")"; fi
        if [[ -n "$MEDIA_VIRTIO" ]]; then MEDIA_VIRTIO="$(resolve_local "$MEDIA_VIRTIO")"; fi
    fi

    ok "plan loaded: $PLATFORM / $VM_NAME"
}

resolve_local() {
    local path="$1"
    # shellcheck disable=SC2088  # match a literal leading ~/, then expand it
    case "$path" in
        "~/"*) path="$HOME/${path#\~/}" ;;
        "~") path="$HOME" ;;
    esac
    if [[ "$path" != /* ]]; then
        path="$PLAN_DIR/$path"
    fi
    printf '%s' "$path"
}

# ----------------------------------------------------------- validation

validate_plan() {
    [[ "$SCHEMA_VERSION" == "1" ]] || die "schemaVersion must be 1 (got: ${SCHEMA_VERSION:-empty})"

    case "$PLATFORM" in
        esxi | pve | workstation) ;;
        *) die "platform must be esxi, pve or workstation (got: ${PLATFORM:-empty})" ;;
    esac

    [[ "$VM_NAME" =~ ^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$ ]] ||
        die "vm.name must start with a letter or digit and use only A-Z a-z 0-9 . _ - (max 63 chars)"

    case "$VM_TEMPLATE" in
        windows-10 | windows-11 | windows-server-2022) ;;
        *) die "vm.template must be windows-10, windows-11 or windows-server-2022 (got: ${VM_TEMPLATE:-empty})" ;;
    esac

    [[ -n "$GUEST_OS" ]] || die "vm.guestOs is required (take it from schema/templates.json)"
    [[ "$GUEST_OS" =~ ^[A-Za-z0-9_.-]+$ ]] || die "vm.guestOs contains invalid characters"
    assert_single_line "connection.host" "$CONN_HOST"
    assert_single_line "connection.user" "$CONN_USER"
    assert_single_line "storage.datastore" "$STORE_DATASTORE"
    assert_single_line "storage.directory" "$STORE_DIR"
    assert_single_line "network.name" "$NET_NAME"
    assert_single_line "media.iso" "$MEDIA_ISO"
    assert_single_line "media.virtioIso" "$MEDIA_VIRTIO"
    in_range "$VM_CPU" 1 64 || die "vm.cpu must be an integer from 1 to 64"
    in_range "$VM_RAM" 1024 1048576 || die "vm.memoryMb must be an integer from 1024 to 1048576"
    in_range "$VM_DISK" 8 16384 || die "vm.diskGb must be an integer from 8 to 16384"

    case "$VM_FIRMWARE" in
        efi | bios) ;;
        *) die "vm.firmware must be efi or bios" ;;
    esac
    case "$STORE_DISK_FORMAT" in
        thin | thick | eagerZeroedThick) ;;
        *) die "storage.diskFormat must be thin, thick or eagerZeroedThick" ;;
    esac
    if [[ "$VM_SECURE" == "true" && "$VM_FIRMWARE" != "efi" ]]; then
        die "vm.secureBoot=true requires vm.firmware=efi"
    fi
    if [[ "$VM_VTPM" == "true" && "$VM_FIRMWARE" != "efi" ]]; then
        die "vm.vtpm=true requires vm.firmware=efi"
    fi

    [[ -n "$NET_NAME" ]] || die "network.name is required"
    case "$NET_ADAPTER" in
        e1000e | e1000 | vmxnet3 | virtio) ;;
        *) die "network.adapter must be e1000e, e1000, vmxnet3 or virtio" ;;
    esac
    if [[ -n "$NET_MAC" && ! "$NET_MAC" =~ ^([0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}$ ]]; then
        die "network.mac must look like 00:50:56:ab:cd:ef (or be omitted)"
    fi

    [[ -n "$MEDIA_ISO" ]] || die "media.iso is required"
    if [[ -n "$CONN_PASSWORD_ENV" && ! "$CONN_PASSWORD_ENV" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]]; then
        die "connection.passwordEnv must be a valid environment variable name"
    fi

    case "$PLATFORM" in
        esxi)
            [[ -n "$CONN_HOST" ]] || die "connection.host is required for ESXi"
            [[ -n "$CONN_USER" ]] || die "connection.user is required for ESXi"
            [[ -n "$STORE_DATASTORE" ]] || die "storage.datastore is required for ESXi"
            case "$NET_ADAPTER" in
                e1000e | e1000 | vmxnet3) ;;
                *) die "ESXi network.adapter must be e1000e, e1000 or vmxnet3" ;;
            esac
            [[ "$MEDIA_ISO" =~ ^\[[^]]+\][[:space:]]+[^[:space:]] ]] ||
                die "ESXi media.iso must be a datastore path: [datastore1] ISO/file.iso"
            ;;
        pve)
            [[ -n "$CONN_HOST" ]] || die "connection.host is required for PVE"
            [[ -n "$CONN_USER" ]] || die "connection.user is required for PVE"
            in_range "$CONN_PORT" 1 65535 || die "connection.port must be 1-65535"
            in_range "$VM_VMID" 100 999999999 || die "vm.vmid must be an integer from 100 to 999999999"
            [[ -n "$STORE_DATASTORE" ]] || die "storage.datastore is required for PVE (the disk storage id)"
            [[ "$MEDIA_ISO" =~ ^[A-Za-z0-9._-]+:iso/[^[:space:]]+$ ]] ||
                die "PVE media.iso must be a volume id: local:iso/Win11.iso"
            [[ -n "$MEDIA_VIRTIO" ]] || die "media.virtioIso is required for a PVE Windows guest (VirtIO SCSI driver)"
            [[ "$MEDIA_VIRTIO" =~ ^[A-Za-z0-9._-]+:iso/[^[:space:]]+$ ]] ||
                die "PVE media.virtioIso must be a volume id: local:iso/virtio-win.iso"
            ;;
        workstation)
            [[ -n "$STORE_DIR" ]] || die "storage.directory is required for Workstation"
            in_range "$VM_HWVERSION" 9 22 || die "vm.hardwareVersion must be an integer from 9 to 22"
            if [[ ! -f "$MEDIA_ISO" ]]; then
                if ((DRY_RUN)); then
                    warn "media.iso does not exist yet: $MEDIA_ISO"
                else
                    die "media.iso not found: $MEDIA_ISO"
                fi
            fi
            ;;
    esac

    if [[ "$PLATFORM" == "pve" && "$VM_FIRMWARE" == "bios" ]]; then
        warn "PVE Windows guests are normally UEFI (vm.firmware=efi); continuing with SeaBIOS."
    fi

    ok "parameters valid"
}

# -------------------------------------------------------------- helpers

# Quote a value for a bash -s script that runs on the PVE node.
shquote() { printf '%q' "$1"; }

# Run a command, or print it in dry-run mode. Fails the script on a non-zero exit.
run() {
    if ((DRY_RUN)); then
        cmd_line "$@"
        return 0
    fi
    "$@" || die "command failed: $1"
}

# Run a command more than once allowed to fail (returns its status).
run_ok() {
    if ((DRY_RUN)); then
        cmd_line "$@"
        return 0
    fi
    "$@"
}

# Discard output but keep the exit status.
run_quiet() {
    if ((DRY_RUN)); then
        cmd_line "$@"
        return 0
    fi
    "$@" >/dev/null 2>&1
}

load_platform() {
    local file="$VMD_ROOT/scripts/platforms/$PLATFORM.sh"
    [[ -f "$file" ]] || die "missing platform adapter: $file"
    # shellcheck source=/dev/null
    . "$file"
}

# ---------------------------------------------------------------- flow

invoke_plan() {
    step "1/5" "Load plan"
    load_plan

    step "2/5" "Validate parameters"
    validate_plan

    load_platform

    step "3/5" "Preflight"
    platform_preflight

    step "4/5" "Create VM"
    platform_create

    step "5/5" "Start VM"
    platform_start

    platform_summary

    if ((DRY_RUN)); then
        ok "dry run complete; nothing was created or started"
    fi
}
