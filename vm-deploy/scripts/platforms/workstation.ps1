# VMware Workstation / Fusion adapter for Windows. Writes the .vmx, creates the
# .vmdk with vmware-vdiskmanager and starts the VM with vmrun, mirroring
# scripts/platforms/workstation.sh.

$script:Vmrun = $null
$script:Vdisk = $null
$script:VmType = 'ws'

function Resolve-WorkstationTools {
    $vmrunCandidates = @()
    $vdiskCandidates = @()

    if ($script:CONN_VMRUN) {
        $vmrunCandidates += $script:CONN_VMRUN
    }
    if ($env:ProgramFiles) {
        $vmrunCandidates += (Join-Path $env:ProgramFiles 'VMware\VMware Workstation\vmrun.exe')
        $vdiskCandidates += (Join-Path $env:ProgramFiles 'VMware\VMware Workstation\vmware-vdiskmanager.exe')
    }
    if (${env:ProgramFiles(x86)}) {
        $vmrunCandidates += (Join-Path ${env:ProgramFiles(x86)} 'VMware\VMware Workstation\vmrun.exe')
        $vdiskCandidates += (Join-Path ${env:ProgramFiles(x86)} 'VMware\VMware Workstation\vmware-vdiskmanager.exe')
    }
    $vmrunCandidates += @('vmrun.exe', 'vmrun')
    $vdiskCandidates += @('vmware-vdiskmanager.exe', 'vmware-vdiskmanager')

    $script:Vmrun = Find-Tool -Candidates $vmrunCandidates
    $script:Vdisk = Find-Tool -Candidates $vdiskCandidates

    if (-not $script:Vmrun -or -not $script:Vdisk) {
        if ($script:DryRunMode) {
            Write-Warn 'vmrun / vmware-vdiskmanager not found; showing the planned commands anyway'
            if (-not $script:Vmrun) { $script:Vmrun = 'vmrun.exe' }
            if (-not $script:Vdisk) { $script:Vdisk = 'vmware-vdiskmanager.exe' }
        } else {
            throw 'vmrun and vmware-vdiskmanager are required (VMware Workstation 17 Pro)'
        }
    }
}

function Invoke-PlatformPreflight {
    Resolve-WorkstationTools

    if ($script:NET_NAME -notin @('nat', 'bridged', 'hostonly') -and
        $script:NET_NAME -notmatch '^custom:.+$') {
        throw 'Workstation network.name must be nat, bridged, hostonly or custom:vmnetX'
    }

    $vmx = Join-Path $script:STORE_DIR "$($script:VM_NAME).vmx"
    $vmdk = Join-Path $script:STORE_DIR "$($script:VM_NAME).vmdk"
    if ((Test-Path -LiteralPath $vmx) -or (Test-Path -LiteralPath $vmdk)) {
        if ($script:DryRunMode) {
            Write-Warn "a file already exists at $vmx or $vmdk; a real run would stop"
        } else {
            throw "refusing to overwrite $vmx or $vmdk"
        }
    }

    Invoke-Native -FilePath $script:Vmrun -Arguments @('-T', $script:VmType, 'list')
    Write-Ok "vmrun ($($script:VmType)) is ready; VM folder: $($script:STORE_DIR)"
}

function Get-WorkstationVmx {
    $connectionType = $script:NET_NAME
    $vnet = ''
    if ($script:NET_NAME -match '^custom:(.+)$') {
        $connectionType = 'custom'
        $vnet = $Matches[1]
    }

    $lines = New-Object System.Collections.Generic.List[string]
    [void]$lines.Add('.encoding = "UTF-8"')
    [void]$lines.Add('config.version = "8"')
    [void]$lines.Add("virtualHW.version = `"$($script:VM_HWVERSION)`"")
    [void]$lines.Add("displayName = `"$($script:VM_NAME)`"")
    [void]$lines.Add("guestOS = `"$($script:GUEST_OS)`"")
    [void]$lines.Add("memsize = `"$($script:VM_RAM)`"")
    [void]$lines.Add("numvcpus = `"$($script:VM_CPU)`"")
    [void]$lines.Add("cpuid.coresPerSocket = `"$($script:VM_CPU)`"")
    [void]$lines.Add("firmware = `"$($script:VM_FIRMWARE)`"")
    if ($script:VM_FIRMWARE -eq 'efi' -and $script:VM_SECURE) {
        [void]$lines.Add('uefi.secureBoot.enabled = "TRUE"')
    }
    if ($script:VM_VTPM) {
        [void]$lines.Add('managedVM.autoAddVTPM = "software"')
    }
    [void]$lines.Add("nvram = `"$($script:VM_NAME).nvram`"")
    [void]$lines.Add('bios.bootDelay = "3000"')
    [void]$lines.Add('bios.bootOrder = "cdrom,hdd"')
    [void]$lines.Add('scsi0.present = "TRUE"')
    [void]$lines.Add('scsi0.virtualDev = "lsisas1068"')
    [void]$lines.Add('scsi0:0.present = "TRUE"')
    [void]$lines.Add("scsi0:0.fileName = `"$($script:VM_NAME).vmdk`"")
    [void]$lines.Add('ide1:0.present = "TRUE"')
    $isoPath = $script:MEDIA_ISO
    if ($env:OS -eq 'Windows_NT') { $isoPath = $isoPath.Replace('/', '\') }
    [void]$lines.Add("ide1:0.fileName = `"$isoPath`"")
    [void]$lines.Add('ide1:0.deviceType = "cdrom-image"')
    [void]$lines.Add('ide1:0.startConnected = "TRUE"')
    [void]$lines.Add('ethernet0.present = "TRUE"')
    [void]$lines.Add("ethernet0.virtualDev = `"$($script:NET_ADAPTER)`"")
    [void]$lines.Add("ethernet0.connectionType = `"$connectionType`"")
    if ($vnet) { [void]$lines.Add("ethernet0.vnet = `"$vnet`"") }
    if ($script:NET_MAC) {
        [void]$lines.Add('ethernet0.addressType = "static"')
        [void]$lines.Add("ethernet0.address = `"$($script:NET_MAC)`"")
    } else {
        [void]$lines.Add('ethernet0.addressType = "generated"')
    }
    [void]$lines.Add('ethernet0.startConnected = "TRUE"')

    return (($lines -join "`r`n") + "`r`n")
}

function Invoke-PlatformCreate {
    $vmx = Join-Path $script:STORE_DIR "$($script:VM_NAME).vmx"
    $vmdk = Join-Path $script:STORE_DIR "$($script:VM_NAME).vmdk"

    if ($script:DryRunMode) {
        Write-Output "+ mkdir -p `"$($script:STORE_DIR)`""
    } else {
        New-Item -ItemType Directory -Force -Path $script:STORE_DIR | Out-Null
    }

    Invoke-Native -FilePath $script:Vdisk -Arguments @(
        '-c', '-s', "$($script:VM_DISK)GB", '-a', 'lsilogic', '-t', '0', $vmdk
    )

    $vmxText = Get-WorkstationVmx
    if ($script:DryRunMode) {
        Write-Output "+ write `"$vmx`""
        ($vmxText.TrimEnd() -split "`r?`n") | ForEach-Object { Write-Output "    $_" }
    } else {
        $encoding = New-Object System.Text.UTF8Encoding($false)
        [IO.File]::WriteAllText($vmx, $vmxText, $encoding)
        Write-Ok "wrote $vmx and $vmdk"
    }

    Write-Ok "VM '$script:VM_NAME' created ($($script:VM_CPU) vCPU, $($script:VM_RAM) MiB, $($script:VM_DISK) GB, $($script:GUEST_OS))"
    if ($script:VM_VTPM) {
        Write-Warn 'vTPM is requested through managedVM.autoAddVTPM (software); it is a Workstation convenience, not a hardware TPM.'
    }
}

function Invoke-PlatformStart {
    $vmx = Join-Path $script:STORE_DIR "$($script:VM_NAME).vmx"
    if (-not $script:OPT_START) {
        Write-Ok 'options.start=false; the VM was left powered off'
        return
    }
    Invoke-Native -FilePath $script:Vmrun -Arguments @('-T', $script:VmType, 'start', $vmx)
    Write-Ok "vmrun started $vmx"
}

function Write-PlatformSummary {
    Invoke-Native -FilePath $script:Vmrun -Arguments @('-T', $script:VmType, 'list')
    if ($script:DryRunMode) {
        Write-Ok 'dry run: no Workstation files were written'
        return
    }
    $vmxPath = Join-Path $script:STORE_DIR "$($script:VM_NAME).vmx"
    Write-Ok 'next: the Workstation window should be open; finish Windows Setup'
    Write-Ok "reopen later with: vmrun -T $($script:VmType) start `"$vmxPath`""
}
