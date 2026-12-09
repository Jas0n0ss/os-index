#!/usr/bin/env bash
# Real-run tests for the Linux entry script with mocked hypervisor tools.
#
# The mocks record every argv the adapters produce, so the tests assert the
# create/boot/start commands without touching an ESXi host, a PVE node or
# Workstation. Uses bash 3.2-compatible syntax (macOS /bin/bash).

set -Eeuo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
BASH_BIN="${BASH_BIN:-/bin/bash}"
[[ -x "$BASH_BIN" ]] || BASH_BIN="$(command -v bash)"

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

BIN="$TMP/bin"
STATE="$TMP/state"
LOG="$TMP/calls.log"
mkdir -p "$BIN" "$STATE"
: >"$LOG"

FAIL=0
pass() { printf '[ok] %s\n' "$*"; }
fail() {
    printf '[error] %s\n' "$*" >&2
    FAIL=$((FAIL + 1))
}

if ! command -v jq >/dev/null 2>&1; then
    printf '[skip] jq is not installed; script tests need it\n'
    exit 0
fi

# --------------------------------------------------------------- mock tools

cat >"$BIN/govc" <<'MOCK'
#!/usr/bin/env bash
printf 'govc %s\n' "$*" >>"$MOCK_LOG"
case "$1" in
    vm.info)
        [[ -f "$MOCK_STATE/govc-created" ]] && exit 0 || exit 1
        ;;
    vm.create)
        : >"$MOCK_STATE/govc-created"
        exit 0
        ;;
    *) exit 0 ;;
esac
MOCK

cat >"$BIN/qm" <<'MOCK'
#!/usr/bin/env bash
printf 'qm %s\n' "$*" >>"$MOCK_LOG"
case "$1" in
    status) [[ -f "$MOCK_STATE/qm-created" ]] && exit 0 || exit 1 ;;
    create) : >"$MOCK_STATE/qm-created"; exit 0 ;;
    start) exit 0 ;;
    *) exit 0 ;;
esac
MOCK

cat >"$BIN/vmrun" <<'MOCK'
#!/usr/bin/env bash
printf 'vmrun %s\n' "$*" >>"$MOCK_LOG"
exit 0
MOCK

cat >"$BIN/vmware-vdiskmanager" <<'MOCK'
#!/usr/bin/env bash
printf 'vdisk %s\n' "$*" >>"$MOCK_LOG"
last=""
for argument in "$@"; do last="$argument"; done
[[ -n "$last" ]] && : >"$last"
exit 0
MOCK

chmod +x "$BIN/govc" "$BIN/qm" "$BIN/vmrun" "$BIN/vmware-vdiskmanager"
export PATH="$BIN:$PATH"
export MOCK_LOG="$LOG"
export MOCK_STATE="$STATE"
export ESXI_PASSWORD="test-only"

reset_mocks() {
    : >"$LOG"
    rm -f "$STATE"/govc-created "$STATE"/qm-created
}

has_call() {
    grep -qF -- "$1" "$LOG" || fail "missing command: $1"
}

run_plan() {
    local name="$1" plan="$2"
    if "$BASH_BIN" "$ROOT/scripts/deploy.sh" --plan "$plan" >"$TMP/$name.out" 2>&1; then
        pass "$name: create and start"
    else
        fail "$name: real run failed"
        sed -n '1,100p' "$TMP/$name.out" >&2
    fi
}

# ---------------------------------------------------------------- fixtures

jq '.connection.host = "esxi.test" | .options.start = true' \
    "$ROOT/plans/windows-11-esxi.json" >"$TMP/esxi.json"
jq '.connection.host = "localhost" | .options.start = true' \
    "$ROOT/plans/windows-11-pve.json" >"$TMP/pve.json"
: >"$TMP/win11.iso"
jq --arg directory "$TMP/ws" --arg iso "$TMP/win11.iso" \
    '.storage.directory = $directory | .media.iso = $iso | .options.start = true' \
    "$ROOT/plans/windows-11-workstation.json" >"$TMP/ws.json"

# ------------------------------------------------------------------- ESXi

reset_mocks
run_plan esxi "$TMP/esxi.json"
has_call "govc about"
has_call "govc vm.create -on=false -g windows11_64Guest"
has_call "-disk 64GB"
has_call "-net VM Network"
has_call "-firmware efi"
has_call "-iso [datastore1] ISO/Win11_24H2_English_x64.iso"
has_call "govc device.boot -vm win11-lab -order cdrom,disk"
has_call "govc device.boot -vm win11-lab -firmware efi -secure=true"
has_call "govc vm.power -on win11-lab"
has_call "govc vm.info win11-lab"

# -------------------------------------------------------------------- PVE

reset_mocks
run_plan pve "$TMP/pve.json"
has_call "qm create 200"
has_call "--ostype win11"
has_call "--scsihw virtio-scsi-single --scsi0 local-lvm:64"
has_call "--net0 virtio,bridge=vmbr0"
has_call "--ide2 local:iso/Win11_24H2_English_x64.iso,media=cdrom"
has_call "--ide0 local:iso/virtio-win.iso,media=cdrom"
has_call "--machine q35 --bios ovmf"
has_call "--efidisk0 local-lvm:1,efitype=4m,pre-enrolled-keys=1"
has_call "--tpmstate0 local-lvm:1,version=v2.0"
has_call "qm start 200"

# ------------------------------------------------------------ Workstation

reset_mocks
run_plan workstation "$TMP/ws.json"
has_call "vdisk -c -s 64GB -a lsilogic -t 0 $TMP/ws/win11-lab.vmdk"
grep -Eq "vmrun -T (ws|fusion) start $TMP/ws/win11-lab.vmx" "$LOG" ||
    fail "missing vmrun start call"

if [[ -f "$TMP/ws/win11-lab.vmx" ]]; then
    pass "workstation: .vmx written"
    for expected in \
        'guestOS = "windows11-64"' \
        'firmware = "efi"' \
        'uefi.secureBoot.enabled = "TRUE"' \
        'managedVM.autoAddVTPM = "software"' \
        'scsi0.virtualDev = "lsisas1068"' \
        'ethernet0.connectionType = "nat"'; do
        grep -qF "$expected" "$TMP/ws/win11-lab.vmx" || fail "vmx missing: $expected"
    done
else
    fail "workstation: .vmx was not written"
fi
if [[ -f "$TMP/ws/win11-lab.vmdk" ]]; then
    pass "workstation: .vmdk created"
else
    fail "workstation: .vmdk missing"
fi

# ------------------------------------------------------ validation failures

expect_failure() {
    local name="$1" plan="$2" needle="$3"
    if "$BASH_BIN" "$ROOT/scripts/deploy.sh" --plan "$plan" --dry-run >"$TMP/$name.out" 2>&1; then
        fail "$name: should have been rejected"
    elif grep -qF "$needle" "$TMP/$name.out"; then
        pass "$name: rejected with a useful message"
    else
        fail "$name: rejected without '$needle'"
        sed -n '1,40p' "$TMP/$name.out" >&2
    fi
}

jq '.vm.name = "bad name"' "$TMP/esxi.json" >"$TMP/bad-name.json"
expect_failure bad-name "$TMP/bad-name.json" "vm.name"

jq '.vm.firmware = "bios" | .vm.secureBoot = true' "$TMP/esxi.json" >"$TMP/bad-boot.json"
expect_failure bad-boot "$TMP/bad-boot.json" "requires vm.firmware=efi"

jq 'del(.media.virtioIso)' "$TMP/pve.json" >"$TMP/bad-pve.json"
expect_failure bad-pve "$TMP/bad-pve.json" "media.virtioIso"

jq --arg name "$(printf 'vmbr0\ninjected')" '.network.name = $name' "$TMP/pve.json" >"$TMP/bad-newline.json"
expect_failure bad-newline "$TMP/bad-newline.json" "line break"

# ------------------------------------------------------------------- CLI

if "$BASH_BIN" "$ROOT/scripts/deploy.sh" --help >"$TMP/help.out" 2>&1 &&
    grep -qF "Usage:" "$TMP/help.out"; then
    pass "cli: --help"
else
    fail "cli: --help"
fi

if "$BASH_BIN" "$ROOT/scripts/deploy.sh" --plan "$TMP/nope.json" >"$TMP/missing.out" 2>&1; then
    fail "cli: missing plan should fail"
else
    if grep -qF "plan not found" "$TMP/missing.out"; then
        pass "cli: missing plan"
    else
        fail "cli: missing plan message"
    fi
fi

if ((FAIL)); then
    printf '\n%d script test(s) failed\n' "$FAIL" >&2
    exit 1
fi

printf '\n[ok] all script tests passed\n'
