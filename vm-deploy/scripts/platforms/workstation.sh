#!/usr/bin/env bash
# VMware Workstation / Fusion adapter. Workstation has no "create VM" verb, so
# the script writes the .vmx itself, creates the .vmdk with vmware-vdiskmanager
# and starts the result with vmrun.

VMRUN="${VMRUN:-}"
VDISK="${VDISK:-}"
VMTYPE="${VMTYPE:-}"

find_tool() {
    local candidate resolved
    for candidate in "$@"; do
        [[ -n "$candidate" ]] || continue
        if resolved="$(command -v "$candidate" 2>/dev/null)"; then
            printf '%s' "$resolved"
            return 0
        fi
    done
    return 1
}

workstation_paths() {
    VMTYPE=ws
    if [[ "$(uname -s)" == "Darwin" ]]; then VMTYPE=fusion; fi

    if [[ -n "$CONN_VMRUN" ]]; then
        VMRUN="$CONN_VMRUN"
    else
        VMRUN="$(find_tool vmrun /usr/bin/vmrun /usr/local/bin/vmrun \
            "/Applications/VMware Fusion.app/Contents/Public/vmrun" \
            "/Applications/VMware Fusion.app/Contents/Library/vmrun" || true)"
    fi

    VDISK="$(find_tool vmware-vdiskmanager /usr/bin/vmware-vdiskmanager \
        /usr/local/bin/vmware-vdiskmanager \
        "/Applications/VMware Fusion.app/Contents/Library/vmware-vdiskmanager" || true)"

    if [[ -z "$VMRUN" || -z "$VDISK" ]]; then
        if ((DRY_RUN)); then
            warn "vmrun / vmware-vdiskmanager not found; showing the planned commands anyway"
            [[ -n "$VMRUN" ]] || VMRUN=vmrun
            [[ -n "$VDISK" ]] || VDISK=vmware-vdiskmanager
        else
            die "vmrun and vmware-vdiskmanager are required (VMware Workstation 17 Pro or Fusion 13)"
        fi
    fi
}

platform_preflight() {
    workstation_paths

    case "$NET_NAME" in
        nat | bridged | hostonly | custom:*) ;;
        *) die "Workstation network.name must be nat, bridged, hostonly or custom:vmnetX" ;;
    esac

    local vmx="$STORE_DIR/$VM_NAME.vmx"
    local vmdk="$STORE_DIR/$VM_NAME.vmdk"
    if [[ -e "$vmx" || -e "$vmdk" ]]; then
        if ((DRY_RUN)); then
            warn "a file already exists at $vmx or $vmdk; a real run would stop"
        else
            die "refusing to overwrite $vmx or $vmdk"
        fi
    fi

    run "$VMRUN" -T "$VMTYPE" list
    ok "vmrun ($VMTYPE) is ready; VM folder: $STORE_DIR"
}

workstation_vmx() {
    local conn_type="$NET_NAME" vnet=""
    case "$NET_NAME" in
        custom:*)
            conn_type=custom
            vnet="${NET_NAME#custom:}"
            ;;
    esac

    local lines=()
    lines+=('.encoding = "UTF-8"')
    lines+=('config.version = "8"')
    lines+=("virtualHW.version = \"$VM_HWVERSION\"")
    lines+=("displayName = \"$VM_NAME\"")
    lines+=("guestOS = \"$GUEST_OS\"")
    lines+=("memsize = \"$VM_RAM\"")
    lines+=("numvcpus = \"$VM_CPU\"")
    lines+=("cpuid.coresPerSocket = \"$VM_CPU\"")
    lines+=("firmware = \"$VM_FIRMWARE\"")
    if [[ "$VM_FIRMWARE" == "efi" && "$VM_SECURE" == "true" ]]; then
        lines+=('uefi.secureBoot.enabled = "TRUE"')
    fi
    if [[ "$VM_VTPM" == "true" ]]; then
        lines+=('managedVM.autoAddVTPM = "software"')
    fi
    lines+=("nvram = \"$VM_NAME.nvram\"")
    lines+=('bios.bootDelay = "3000"')
    lines+=('bios.bootOrder = "cdrom,hdd"')
    lines+=('scsi0.present = "TRUE"')
    lines+=('scsi0.virtualDev = "lsisas1068"')
    lines+=('scsi0:0.present = "TRUE"')
    lines+=("scsi0:0.fileName = \"$VM_NAME.vmdk\"")
    lines+=('ide1:0.present = "TRUE"')
    lines+=("ide1:0.fileName = \"$MEDIA_ISO\"")
    lines+=('ide1:0.deviceType = "cdrom-image"')
    lines+=('ide1:0.startConnected = "TRUE"')
    lines+=('ethernet0.present = "TRUE"')
    lines+=("ethernet0.virtualDev = \"$NET_ADAPTER\"")
    lines+=("ethernet0.connectionType = \"$conn_type\"")
    if [[ -n "$vnet" ]]; then lines+=("ethernet0.vnet = \"$vnet\""); fi
    if [[ -n "$NET_MAC" ]]; then
        lines+=('ethernet0.addressType = "static"')
        lines+=("ethernet0.address = \"$NET_MAC\"")
    else
        lines+=('ethernet0.addressType = "generated"')
    fi
    lines+=('ethernet0.startConnected = "TRUE"')
    printf '%s\n' "${lines[@]}"
}

platform_create() {
    local vmx="$STORE_DIR/$VM_NAME.vmx"
    local vmdk="$STORE_DIR/$VM_NAME.vmdk"

    run mkdir -p "$STORE_DIR"
    run "$VDISK" -c -s "${VM_DISK}GB" -a lsilogic -t 0 "$vmdk"

    if ((DRY_RUN)); then
        printf '+ write %q\n' "$vmx"
        workstation_vmx | sed 's/^/    /'
    else
        workstation_vmx >"$vmx" || die "could not write $vmx"
        ok "wrote $vmx and $vmdk"
    fi

    ok "VM '$VM_NAME' created (${VM_CPU} vCPU, ${VM_RAM} MiB, ${VM_DISK} GB, $GUEST_OS)"
    if [[ "$VM_VTPM" == "true" ]]; then
        warn "vTPM is requested through managedVM.autoAddVTPM (software); it is a Workstation convenience, not a hardware TPM."
    fi
}

platform_start() {
    local vmx="$STORE_DIR/$VM_NAME.vmx"
    if [[ "$OPT_START" != "true" ]]; then
        ok "options.start=false; the VM was left powered off"
        return 0
    fi
    run "$VMRUN" -T "$VMTYPE" start "$vmx"
    ok "vmrun started $vmx"
}

platform_summary() {
    run "$VMRUN" -T "$VMTYPE" list
    if ((DRY_RUN)); then
        ok "dry run: no Workstation files were written"
        return 0
    fi
    ok "next: the Workstation/Fusion window should be open; finish Windows Setup"
    ok "reopen later with: vmrun -T $VMTYPE start \"$STORE_DIR/$VM_NAME.vmx\""
}
