# ESXi / vCenter adapter for Windows. Shells out to govc.exe with the same
# flags as scripts/platforms/esxi.sh.

$script:Govc = $null

function Invoke-PlatformPreflight {
    if ($script:CONN_GOVC) {
        $script:Govc = Find-Tool -Candidates @($script:CONN_GOVC)
        if (-not $script:Govc) {
            throw "connection.govcPath is not executable: $($script:CONN_GOVC)"
        }
    } else {
        $script:Govc = Find-Tool -Candidates @('govc', 'govc.exe')
        if (-not $script:Govc) {
            if ($script:DryRunMode) {
                Write-Warn 'govc was not found on PATH; showing the planned commands anyway'
                $script:Govc = 'govc'
            } else {
                throw 'govc is required but was not found on PATH (download it from github.com/vmware/govmomi)'
            }
        }
    }

    if ($script:CONN_HOST -match '^https?://') {
        $script:GovcUrl = $script:CONN_HOST
    } else {
        $script:GovcUrl = "https://$($script:CONN_HOST.TrimEnd([char[]]@('/')))/sdk"
    }
    $env:GOVC_URL = $script:GovcUrl
    $env:GOVC_USERNAME = $script:CONN_USER

    if ($script:CONN_PASSWORD_ENV) {
        $password = [Environment]::GetEnvironmentVariable($script:CONN_PASSWORD_ENV, 'Process')
        if ($password) {
            $env:GOVC_PASSWORD = $password
        } elseif ($script:DryRunMode) {
            Write-Warn "environment variable $($script:CONN_PASSWORD_ENV) is not set; the real run will need it"
        } else {
            throw "environment variable $($script:CONN_PASSWORD_ENV) is not set (set it before running)"
        }
    }

    if ($script:CONN_INSECURE) {
        $env:GOVC_INSECURE = '1'
    } else {
        Remove-Item Env:\GOVC_INSECURE -ErrorAction SilentlyContinue
    }

    if ($script:DryRunMode) {
        Invoke-Native -FilePath $script:Govc -Arguments @('about')
        Invoke-Native -FilePath $script:Govc -Arguments @('vm.info', $script:VM_NAME)
    } else {
        Invoke-Native -FilePath $script:Govc -Arguments @('about')
        $null = & $script:Govc vm.info $script:VM_NAME 2>$null
        if ($LASTEXITCODE -eq 0) {
            throw "a VM named '$script:VM_NAME' already exists on this ESXi host"
        }
    }
    Write-Ok "govc is ready for $script:GovcUrl"
}

function Invoke-PlatformCreate {
    $arguments = @(
        'vm.create', '-on=false',
        '-g', $script:GUEST_OS,
        '-c', [string]$script:VM_CPU,
        '-m', [string]$script:VM_RAM,
        '-disk', "$($script:VM_DISK)GB",
        '-disk-datastore', $script:STORE_DATASTORE,
        '-net', $script:NET_NAME,
        '-net.adapter', $script:NET_ADAPTER,
        '-firmware', $script:VM_FIRMWARE,
        '-iso', $script:MEDIA_ISO
    )
    if ($script:NET_MAC) { $arguments += @('-net.address', $script:NET_MAC) }
    if ($script:STORE_DISK_FORMAT -eq 'thick') { $arguments += '-disk.thick' }
    if ($script:STORE_DISK_FORMAT -eq 'eagerZeroedThick') {
        $arguments += @('-disk.thick', '-disk.eager')
    }
    $arguments += $script:VM_NAME

    Invoke-Native -FilePath $script:Govc -Arguments $arguments
    Invoke-Native -FilePath $script:Govc -Arguments @('device.boot', '-vm', $script:VM_NAME, '-order', 'cdrom,disk')

    if ($script:VM_FIRMWARE -eq 'efi' -and $script:VM_SECURE) {
        Invoke-Native -FilePath $script:Govc -Arguments @(
            'device.boot', '-vm', $script:VM_NAME, '-firmware', 'efi', '-secure=true'
        )
    }

    if ($script:VM_VTPM) {
        Write-Warn 'govc cannot add a vTPM. In the vSphere Client: VM > Edit settings > Add device > Trusted Platform Module.'
        Write-Warn 'Windows 11 Setup will stop at the TPM check until that device exists.'
    }
    Write-Ok "VM '$script:VM_NAME' created ($($script:VM_CPU) vCPU, $($script:VM_RAM) MiB, $($script:VM_DISK) GB, $($script:GUEST_OS))"
}

function Invoke-PlatformStart {
    if (-not $script:OPT_START) {
        Write-Ok 'options.start=false; the VM was left powered off'
        return
    }
    Invoke-Native -FilePath $script:Govc -Arguments @('vm.power', '-on', $script:VM_NAME)
    Write-Ok "VM '$script:VM_NAME' powered on"
}

function Write-PlatformSummary {
    Invoke-Native -FilePath $script:Govc -Arguments @('vm.info', $script:VM_NAME)
    if ($script:DryRunMode) {
        Write-Ok 'dry run: no ESXi changes were made'
        return
    }
    Write-Ok 'next: open the vSphere Client console and finish Windows Setup'
}
