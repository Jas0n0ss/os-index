#!/usr/bin/env bash
# Proxmox VE adapter. The same qm script runs locally on the node or through
# ssh; the Windows twin (pve.ps1) sends the identical script over ssh.

PVE_PRELUDE='set -euo pipefail
if command -v qm >/dev/null 2>&1; then QM=qm; elif [ -x /usr/sbin/qm ]; then QM=/usr/sbin/qm; else echo NO_QM; exit 0; fi'

pve_is_local() {
    case "$CONN_HOST" in
        "" | localhost | 127.0.0.1 | ::1) return 0 ;;
        *) return 1 ;;
    esac
}

# Print the remote script in dry-run mode; otherwise pipe it to bash on the node.
pve_run_script() {
    local script="$1"
    if ((DRY_RUN)); then
        if pve_is_local; then
            printf '%s\n' "+ bash -s <<'PVE'" "$script" "PVE"
        else
            printf '%s\n' \
                "+ ssh -o BatchMode=yes -o ConnectTimeout=15 -p $CONN_PORT $CONN_USER@$CONN_HOST bash -s <<'PVE'" \
                "$script" "PVE"
        fi
        return 0
    fi
    if pve_is_local; then
        printf '%s\n' "$script" | bash -s || die "local qm script failed"
    else
        printf '%s\n' "$script" | ssh -o BatchMode=yes -o ConnectTimeout=15 \
            -p "$CONN_PORT" "$CONN_USER@$CONN_HOST" bash -s ||
            die "ssh to $CONN_USER@$CONN_HOST failed (check the host, port and key)"
    fi
}

# Execute a script and return its stdout (used for the VMID check).
pve_capture_script() {
    local script="$1" output
    if pve_is_local; then
        output="$(printf '%s\n' "$script" | bash -s)" || die "local qm check failed"
    else
        output="$(printf '%s\n' "$script" | ssh -o BatchMode=yes -o ConnectTimeout=15 \
            -p "$CONN_PORT" "$CONN_USER@$CONN_HOST" bash -s)" ||
            die "ssh to $CONN_USER@$CONN_HOST failed (check the host, port and key)"
    fi
    printf '%s' "$output"
}

pve_check_script() {
    printf '%s\n%s\n' "$PVE_PRELUDE" \
        "if \$QM status $(shquote "$VM_VMID") >/dev/null 2>&1; then echo EXISTS; else echo ABSENT; fi"
}

platform_preflight() {
    if pve_is_local; then
        need bash
    else
        need ssh
    fi

    if ((DRY_RUN)); then
        pve_run_script "$(pve_check_script)"
        ok "would check qm and VMID $VM_VMID"
        return 0
    fi

    local state
    state="$(pve_capture_script "$(pve_check_script)")"
    case "$state" in
        NO_QM) die "qm was not found on $CONN_HOST (this must be a Proxmox VE node)" ;;
        EXISTS) die "VMID $VM_VMID is already in use on $CONN_HOST" ;;
        ABSENT) ok "PVE node $CONN_HOST is reachable; VMID $VM_VMID is free" ;;
        *) die "unexpected answer from the PVE node: $state" ;;
    esac
}

pve_create_script() {
    local qvmid qname qiso qvirtio qscsi qnet efi
    qvmid="$(shquote "$VM_VMID")"
    qname="$(shquote "$VM_NAME")"
    qiso="$(shquote "$MEDIA_ISO,media=cdrom")"
    qscsi="$(shquote "$STORE_DATASTORE:$VM_DISK")"
    qnet="$(shquote "$NET_ADAPTER,bridge=$NET_NAME${NET_MAC:+,macaddr=$NET_MAC}")"
    efi="$STORE_DATASTORE:1,efitype=4m"
    if [[ "$VM_SECURE" == "true" ]]; then efi="$efi,pre-enrolled-keys=1"; fi

    local args
    args="--name $qname --ostype $(shquote "$GUEST_OS") --cpu host --cores $VM_CPU --memory $VM_RAM"
    args="$args --scsihw virtio-scsi-single --scsi0 $qscsi"
    args="$args --net0 $qnet --agent enabled=1 --vga std"
    args="$args --ide2 $qiso --boot order=ide2"

    if [[ -n "$MEDIA_VIRTIO" ]]; then
        qvirtio="$(shquote "$MEDIA_VIRTIO,media=cdrom")"
        args="$args --ide0 $qvirtio"
    fi
    if [[ "$VM_FIRMWARE" == "efi" ]]; then
        args="$args --machine q35 --bios ovmf --efidisk0 $(shquote "$efi")"
    else
        args="$args --bios seabios"
    fi
    if [[ "$VM_VTPM" == "true" ]]; then
        args="$args --tpmstate0 $(shquote "$STORE_DATASTORE:1,version=v2.0")"
    fi

    printf '%s\n%s create %s %s\n' "$PVE_PRELUDE" "\$QM" "$qvmid" "$args"
}

platform_create() {
    pve_run_script "$(pve_create_script)"
    ok "VM $VM_VMID ('$VM_NAME') created on $CONN_HOST (${VM_CPU} vCPU, ${VM_RAM} MiB, ${VM_DISK} GB)"
    if [[ -n "$MEDIA_VIRTIO" ]]; then
        ok "VirtIO ISO attached as ide0; load the SCSI driver from it during Setup"
    fi
}

platform_start() {
    if [[ "$OPT_START" != "true" ]]; then
        ok "options.start=false; VM $VM_VMID was left stopped"
        return 0
    fi
    pve_run_script "$PVE_PRELUDE
\$QM start $(shquote "$VM_VMID")"
    ok "VM $VM_VMID started"
}

platform_summary() {
    pve_run_script "$PVE_PRELUDE
\$QM status $(shquote "$VM_VMID")"
    if ((DRY_RUN)); then
        ok "dry run: no PVE changes were made"
        return 0
    fi
    ok "next: https://$CONN_HOST:8006 -> VM $VM_VMID -> Console, then finish Windows Setup"
}
