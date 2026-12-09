# Proxmox VE adapter for Windows. Sends the same qm script to the node over
# OpenSSH as scripts/platforms/pve.sh does.

$script:PvePrelude = @'
set -euo pipefail
if command -v qm >/dev/null 2>&1; then QM=qm; elif [ -x /usr/sbin/qm ]; then QM=/usr/sbin/qm; else echo NO_QM; exit 0; fi
'@
$script:PvePrelude += "`n"

function Test-PveLocal {
    return ($script:CONN_HOST -in @('', 'localhost', '127.0.0.1', '::1'))
}

function Get-PveSshArguments {
    return @(
        '-o', 'BatchMode=yes',
        '-o', 'ConnectTimeout=15',
        '-p', [string]$script:CONN_PORT
    )
}

function Invoke-PveScript {
    param([Parameter(Mandatory)][string]$Script)

    if ($script:DryRunMode) {
        if (Test-PveLocal) {
            Write-Output "+ bash -s <<'PVE'"
        } else {
            Write-Output "+ ssh -o BatchMode=yes -o ConnectTimeout=15 -p $($script:CONN_PORT) $($script:CONN_USER)@$($script:CONN_HOST) bash -s <<'PVE'"
        }
        Write-Output $Script
        Write-Output 'PVE'
        return
    }

    if (Test-PveLocal) {
        $Script | & bash -s
        if ($LASTEXITCODE -ne 0) { throw 'local qm script failed' }
    } else {
        $sshArguments = Get-PveSshArguments
        $Script | & ssh @sshArguments "$($script:CONN_USER)@$($script:CONN_HOST)" bash -s
        if ($LASTEXITCODE -ne 0) {
            throw "ssh to $($script:CONN_USER)@$($script:CONN_HOST) failed (check the host, port and key)"
        }
    }
}

function Invoke-PveCapture {
    param([Parameter(Mandatory)][string]$Script)

    if (Test-PveLocal) {
        $output = $Script | & bash -s
        if ($LASTEXITCODE -ne 0) { throw 'local qm check failed' }
    } else {
        $sshArguments = Get-PveSshArguments
        $output = $Script | & ssh @sshArguments "$($script:CONN_USER)@$($script:CONN_HOST)" bash -s
        if ($LASTEXITCODE -ne 0) {
            throw "ssh to $($script:CONN_USER)@$($script:CONN_HOST) failed (check the host, port and key)"
        }
    }
    return (($output | Out-String).Trim())
}

function Get-PveCheckScript {
    $vmid = ConvertTo-PosixSingleQuoted ([string]$script:VM_VMID)
    return $script:PvePrelude + "if `$QM status $vmid >/dev/null 2>&1; then echo EXISTS; else echo ABSENT; fi`n"
}

function Get-PveCreateScript {
    $qvmid = ConvertTo-PosixSingleQuoted ([string]$script:VM_VMID)
    $qname = ConvertTo-PosixSingleQuoted $script:VM_NAME
    $qostype = ConvertTo-PosixSingleQuoted $script:GUEST_OS
    $qiso = ConvertTo-PosixSingleQuoted ("$($script:MEDIA_ISO),media=cdrom")
    $qscsi = ConvertTo-PosixSingleQuoted ("$($script:STORE_DATASTORE):$($script:VM_DISK)")

    $network = "$($script:NET_ADAPTER),bridge=$($script:NET_NAME)"
    if ($script:NET_MAC) { $network += ",macaddr=$($script:NET_MAC)" }
    $qnet = ConvertTo-PosixSingleQuoted $network

    $efi = "$($script:STORE_DATASTORE):1,efitype=4m"
    if ($script:VM_SECURE) { $efi += ',pre-enrolled-keys=1' }

    $qmArgs = "--name $qname --ostype $qostype --cpu host --cores $($script:VM_CPU) --memory $($script:VM_RAM)"
    $qmArgs += " --scsihw virtio-scsi-single --scsi0 $qscsi"
    $qmArgs += " --net0 $qnet --agent enabled=1 --vga std"
    $qmArgs += " --ide2 $qiso --boot order=ide2"

    if ($script:MEDIA_VIRTIO) {
        $qvirtio = ConvertTo-PosixSingleQuoted ("$($script:MEDIA_VIRTIO),media=cdrom")
        $qmArgs += " --ide0 $qvirtio"
    }
    if ($script:VM_FIRMWARE -eq 'efi') {
        $qmArgs += " --machine q35 --bios ovmf --efidisk0 $(ConvertTo-PosixSingleQuoted $efi)"
    } else {
        $qmArgs += ' --bios seabios'
    }
    if ($script:VM_VTPM) {
        $qmArgs += " --tpmstate0 $(ConvertTo-PosixSingleQuoted ("$($script:STORE_DATASTORE):1,version=v2.0"))"
    }

    return $script:PvePrelude + "`$QM create $qvmid $qmArgs`n"
}

function Invoke-PlatformPreflight {
    if (Test-PveLocal) {
        if (-not (Get-Command bash -ErrorAction SilentlyContinue)) {
            if ($script:DryRunMode) {
                Write-Warn 'bash was not found; a local qm run needs it'
            } else {
                throw 'bash is required for a local PVE run'
            }
        }
    } else {
        if (-not (Get-Command ssh -ErrorAction SilentlyContinue)) {
            if ($script:DryRunMode) {
                Write-Warn 'ssh was not found; the real run needs the Windows OpenSSH client'
            } else {
                throw 'ssh is required (Settings > Apps > Optional features > OpenSSH Client)'
            }
        }
    }

    if ($script:DryRunMode) {
        Invoke-PveScript (Get-PveCheckScript)
        Write-Ok "would check qm and VMID $($script:VM_VMID)"
        return
    }

    $state = Invoke-PveCapture (Get-PveCheckScript)
    switch ($state) {
        'NO_QM' { throw "qm was not found on $($script:CONN_HOST) (this must be a Proxmox VE node)" }
        'EXISTS' { throw "VMID $($script:VM_VMID) is already in use on $($script:CONN_HOST)" }
        'ABSENT' { Write-Ok "PVE node $($script:CONN_HOST) is reachable; VMID $($script:VM_VMID) is free" }
        default { throw "unexpected answer from the PVE node: $state" }
    }
}

function Invoke-PlatformCreate {
    Invoke-PveScript (Get-PveCreateScript)
    Write-Ok "VM $($script:VM_VMID) ('$($script:VM_NAME)') created on $($script:CONN_HOST) ($($script:VM_CPU) vCPU, $($script:VM_RAM) MiB, $($script:VM_DISK) GB)"
    if ($script:MEDIA_VIRTIO) {
        Write-Ok 'VirtIO ISO attached as ide0; load the SCSI driver from it during Setup'
    }
}

function Invoke-PlatformStart {
    if (-not $script:OPT_START) {
        Write-Ok "options.start=false; VM $($script:VM_VMID) was left stopped"
        return
    }
    $vmid = ConvertTo-PosixSingleQuoted ([string]$script:VM_VMID)
    Invoke-PveScript ($script:PvePrelude + "`$QM start $vmid`n")
    Write-Ok "VM $($script:VM_VMID) started"
}

function Write-PlatformSummary {
    $vmid = ConvertTo-PosixSingleQuoted ([string]$script:VM_VMID)
    Invoke-PveScript ($script:PvePrelude + "`$QM status $vmid`n")
    if ($script:DryRunMode) {
        Write-Ok 'dry run: no PVE changes were made'
        return
    }
    Write-Ok "next: https://$($script:CONN_HOST):8006 -> VM $($script:VM_VMID) -> Console, then finish Windows Setup"
}
