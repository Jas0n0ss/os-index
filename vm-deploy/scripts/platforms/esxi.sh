#!/usr/bin/env bash
# ESXi / vCenter adapter. Uses govc for every operation so the same flags work
# from Linux, macOS and Windows (the .ps1 twin shells out to govc.exe).

GOVC="${GOVC:-}"

platform_preflight() {
    if [[ -n "$CONN_GOVC" ]]; then
        GOVC="$CONN_GOVC"
        if [[ ! -x "$GOVC" ]]; then
            die "connection.govcPath is not executable: $GOVC"
        fi
    else
        need govc
        GOVC="$(command -v govc 2>/dev/null || true)"
        [[ -n "$GOVC" ]] || GOVC=govc
    fi

    case "$CONN_HOST" in
        http://* | https://*) GOVC_URL="$CONN_HOST" ;;
        *) GOVC_URL="https://${CONN_HOST%/}/sdk" ;;
    esac
    export GOVC_URL
    export GOVC_USERNAME="$CONN_USER"

    if [[ -n "$CONN_PASSWORD_ENV" ]]; then
        if [[ -n "${!CONN_PASSWORD_ENV:-}" ]]; then
            export GOVC_PASSWORD="${!CONN_PASSWORD_ENV}"
        elif ((DRY_RUN)); then
            warn "environment variable $CONN_PASSWORD_ENV is not set; the real run will need it"
        else
            die "environment variable $CONN_PASSWORD_ENV is not set (export it before running)"
        fi
    fi

    if [[ "$CONN_INSECURE" == "true" ]]; then
        export GOVC_INSECURE=1
    else
        unset GOVC_INSECURE 2>/dev/null || true
    fi

    if ((DRY_RUN)); then
        cmd_line "$GOVC" about
        cmd_line "$GOVC" vm.info "$VM_NAME"
    else
        "$GOVC" about || die "cannot reach $GOVC_URL (check host, user and password)"
        if "$GOVC" vm.info "$VM_NAME" >/dev/null 2>&1; then
            die "a VM named '$VM_NAME' already exists on this ESXi host"
        fi
    fi
    ok "govc is ready for $GOVC_URL"
}

platform_create() {
    local args=(
        vm.create
        -on=false
        -g "$GUEST_OS"
        -c "$VM_CPU"
        -m "$VM_RAM"
        -disk "${VM_DISK}GB"
        -disk-datastore "$STORE_DATASTORE"
        -net "$NET_NAME"
        -net.adapter "$NET_ADAPTER"
        -firmware "$VM_FIRMWARE"
        -iso "$MEDIA_ISO"
    )
    if [[ -n "$NET_MAC" ]]; then args+=(-net.address "$NET_MAC"); fi
    case "$STORE_DISK_FORMAT" in
        thick) args+=(-disk.thick) ;;
        eagerZeroedThick) args+=(-disk.thick -disk.eager) ;;
    esac

    run "$GOVC" "${args[@]}" "$VM_NAME"
    run "$GOVC" device.boot -vm "$VM_NAME" -order "cdrom,disk"

    if [[ "$VM_FIRMWARE" == "efi" && "$VM_SECURE" == "true" ]]; then
        run "$GOVC" device.boot -vm "$VM_NAME" -firmware efi -secure=true
    fi

    if [[ "$VM_VTPM" == "true" ]]; then
        warn "govc cannot add a vTPM. In the vSphere Client: VM > Edit settings > Add device > Trusted Platform Module."
        warn "Windows 11 Setup will stop at the TPM check until that device exists."
    fi
    ok "VM '$VM_NAME' created (${VM_CPU} vCPU, ${VM_RAM} MiB, ${VM_DISK} GB, $GUEST_OS)"
}

platform_start() {
    if [[ "$OPT_START" != "true" ]]; then
        ok "options.start=false; the VM was left powered off"
        return 0
    fi
    run "$GOVC" vm.power -on "$VM_NAME"
    ok "VM '$VM_NAME' powered on"
}

platform_summary() {
    run "$GOVC" vm.info "$VM_NAME"
    if ((DRY_RUN)); then
        ok "dry run: no ESXi changes were made"
        return 0
    fi
    ok "next: open the vSphere Client console and finish Windows Setup"
}
