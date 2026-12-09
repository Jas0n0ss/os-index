# vm-deploy — shared parameter contract and deployment flow (Windows PowerShell).
#
# deploy.ps1 dot-sources this file. The stages, the plan keys and the adapter
# hook names are identical to scripts/lib/common.sh:
#
#   Invoke-PlatformPreflight -> Invoke-PlatformCreate -> Invoke-PlatformStart
#   -> Write-PlatformSummary
#
# The file is written for Windows PowerShell 5.1 (the version that ships with
# Windows 10/11), so it avoids PS 7-only syntax.

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$global:LASTEXITCODE = 0

$script:VmdRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$script:PlanFile = $null
$script:PlanDir = $null
$script:PlanObject = $null
$script:DryRunMode = $false

$script:Platform = ''
$script:SchemaVersion = 0

# --------------------------------------------------------------- output

function Write-Step {
    param([string]$Number, [string]$Text)
    Write-Output ''
    Write-Output "[$Number] $Text"
}

function Write-Ok {
    param([string]$Text)
    Write-Output "[ok] $Text"
}

function Write-Warn {
    param([string]$Text)
    [Console]::Error.WriteLine("[warn] $Text")
}

function Write-Fail {
    param([string]$Text)
    [Console]::Error.WriteLine("[error] $Text")
}

# ------------------------------------------------------------- plan I/O

function Get-PlanValue {
    param(
        [Parameter(Mandatory)][string]$Path,
        $Default = $null
    )
    $node = $script:PlanObject
    foreach ($part in $Path.Split('.')) {
        if ($null -eq $node) { return $Default }
        $property = $node.PSObject.Properties[$part]
        if ($null -eq $property) { return $Default }
        $node = $property.Value
    }
    if ($null -eq $node) { return $Default }
    return $node
}

function Test-PlanTrue {
    param([string]$Path)
    return ([bool](Get-PlanValue $Path $false))
}

function Resolve-LocalPath {
    param([Parameter(Mandatory)][string]$Path)
    if ($Path.StartsWith('~')) {
        $rest = $Path.Substring(1).TrimStart([char[]]@('\', '/'))
        if ($rest) { $Path = Join-Path $HOME $rest } else { $Path = $HOME }
    }
    if (-not [IO.Path]::IsPathRooted($Path)) {
        $Path = Join-Path $script:PlanDir $Path
    }
    return [IO.Path]::GetFullPath($Path)
}

function Read-Plan {
    param([Parameter(Mandatory)][string]$Path)

    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
        throw "plan not found: $Path"
    }
    $resolved = (Resolve-Path -LiteralPath $Path).Path
    $script:PlanFile = $resolved
    $script:PlanDir = Split-Path -Parent $resolved

    try {
        $script:PlanObject = (Get-Content -LiteralPath $resolved -Raw) | ConvertFrom-Json
    } catch {
        throw "plan is not valid JSON: $Path"
    }
    if ($script:PlanObject -isnot [PSCustomObject]) {
        throw 'the plan must be a JSON object'
    }

    $script:SchemaVersion = [int](Get-PlanValue 'schemaVersion' 0)
    $script:Platform = [string](Get-PlanValue 'platform' '')

    $script:VM_NAME = [string](Get-PlanValue 'vm.name' '')
    $script:VM_TEMPLATE = [string](Get-PlanValue 'vm.template' '')
    $script:GUEST_OS = [string](Get-PlanValue 'vm.guestOs' '')
    $script:VM_CPU = [int](Get-PlanValue 'vm.cpu' 0)
    $script:VM_RAM = [int](Get-PlanValue 'vm.memoryMb' 0)
    $script:VM_DISK = [int](Get-PlanValue 'vm.diskGb' 0)
    $script:VM_FIRMWARE = [string](Get-PlanValue 'vm.firmware' '')
    $script:VM_HWVERSION = [int](Get-PlanValue 'vm.hardwareVersion' 0)
    $script:VM_VMID = [int](Get-PlanValue 'vm.vmid' 0)
    $script:VM_SECURE = [bool](Get-PlanValue 'vm.secureBoot' $false)
    $script:VM_VTPM = [bool](Get-PlanValue 'vm.vtpm' $false)

    $script:CONN_HOST = [string](Get-PlanValue 'connection.host' '')
    $script:CONN_USER = [string](Get-PlanValue 'connection.user' '')
    $script:CONN_PORT = [int](Get-PlanValue 'connection.port' 0)
    $script:CONN_PASSWORD_ENV = [string](Get-PlanValue 'connection.passwordEnv' '')
    $script:CONN_GOVC = [string](Get-PlanValue 'connection.govcPath' '')
    $script:CONN_VMRUN = [string](Get-PlanValue 'connection.vmrunPath' '')
    $script:CONN_INSECURE = [bool](Get-PlanValue 'connection.insecure' $false)

    $script:STORE_DATASTORE = [string](Get-PlanValue 'storage.datastore' '')
    $script:STORE_DISK_FORMAT = [string](Get-PlanValue 'storage.diskFormat' '')
    $script:STORE_DIR = [string](Get-PlanValue 'storage.directory' '')

    $script:NET_NAME = [string](Get-PlanValue 'network.name' '')
    $script:NET_ADAPTER = [string](Get-PlanValue 'network.adapter' '')
    $script:NET_MAC = [string](Get-PlanValue 'network.mac' '')

    $script:MEDIA_ISO = [string](Get-PlanValue 'media.iso' '')
    $script:MEDIA_VIRTIO = [string](Get-PlanValue 'media.virtioIso' '')

    $script:OPT_START = [bool](Get-PlanValue 'options.start' $true)
    if (Test-PlanTrue 'options.dryRun') { $script:DryRunMode = $true }

    if (-not $script:VM_FIRMWARE) { $script:VM_FIRMWARE = 'efi' }
    if ($script:VM_HWVERSION -eq 0) { $script:VM_HWVERSION = 20 }
    if (-not $script:STORE_DISK_FORMAT) { $script:STORE_DISK_FORMAT = 'thin' }
    if (-not $script:NET_ADAPTER) { $script:NET_ADAPTER = 'e1000e' }
    if ($script:CONN_PORT -eq 0) { $script:CONN_PORT = 22 }
    if (-not $script:CONN_PASSWORD_ENV -and $script:Platform -eq 'esxi') {
        $script:CONN_PASSWORD_ENV = 'ESXI_PASSWORD'
    }

    if ($script:Platform -eq 'workstation') {
        if ($script:STORE_DIR) { $script:STORE_DIR = Resolve-LocalPath $script:STORE_DIR }
        if ($script:MEDIA_ISO) { $script:MEDIA_ISO = Resolve-LocalPath $script:MEDIA_ISO }
        if ($script:MEDIA_VIRTIO) { $script:MEDIA_VIRTIO = Resolve-LocalPath $script:MEDIA_VIRTIO }
    }

    Write-Ok "plan loaded: $script:Platform / $script:VM_NAME"
}

# ----------------------------------------------------------- validation

function Assert-Range {
    param([int]$Value, [int]$Min, [int]$Max, [string]$Field)
    if ($Value -lt $Min -or $Value -gt $Max) {
        throw "$Field must be an integer from $Min to $Max"
    }
}

function Assert-SingleLine {
    param([string]$Value, [string]$Field)
    if ($Value -match '[\r\n]') {
        throw "$Field must not contain a line break"
    }
}

function Assert-Plan {
    if ($script:SchemaVersion -ne 1) {
        throw "schemaVersion must be 1 (got: $script:SchemaVersion)"
    }
    if ($script:Platform -notin @('esxi', 'pve', 'workstation')) {
        throw "platform must be esxi, pve or workstation (got: '$script:Platform')"
    }
    if ($script:VM_NAME -notmatch '^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$') {
        throw 'vm.name must start with a letter or digit and use only A-Z a-z 0-9 . _ - (max 63 chars)'
    }
    if ($script:VM_TEMPLATE -notin @('windows-10', 'windows-11', 'windows-server-2022')) {
        throw "vm.template must be windows-10, windows-11 or windows-server-2022 (got: '$script:VM_TEMPLATE')"
    }
    if (-not $script:GUEST_OS) { throw 'vm.guestOs is required (take it from schema/templates.json)' }
    if ($script:GUEST_OS -notmatch '^[A-Za-z0-9_.-]+$') { throw 'vm.guestOs contains invalid characters' }
    Assert-SingleLine $script:CONN_HOST 'connection.host'
    Assert-SingleLine $script:CONN_USER 'connection.user'
    Assert-SingleLine $script:STORE_DATASTORE 'storage.datastore'
    Assert-SingleLine $script:STORE_DIR 'storage.directory'
    Assert-SingleLine $script:NET_NAME 'network.name'
    Assert-SingleLine $script:MEDIA_ISO 'media.iso'
    Assert-SingleLine $script:MEDIA_VIRTIO 'media.virtioIso'
    Assert-Range $script:VM_CPU 1 64 'vm.cpu'
    Assert-Range $script:VM_RAM 1024 1048576 'vm.memoryMb'
    Assert-Range $script:VM_DISK 8 16384 'vm.diskGb'

    if ($script:VM_FIRMWARE -notin @('efi', 'bios')) {
        throw 'vm.firmware must be efi or bios'
    }
    if ($script:STORE_DISK_FORMAT -notin @('thin', 'thick', 'eagerZeroedThick')) {
        throw 'storage.diskFormat must be thin, thick or eagerZeroedThick'
    }
    if ($script:VM_SECURE -and $script:VM_FIRMWARE -ne 'efi') {
        throw 'vm.secureBoot=true requires vm.firmware=efi'
    }
    if ($script:VM_VTPM -and $script:VM_FIRMWARE -ne 'efi') {
        throw 'vm.vtpm=true requires vm.firmware=efi'
    }

    if (-not $script:NET_NAME) { throw 'network.name is required' }
    if ($script:NET_ADAPTER -notin @('e1000e', 'e1000', 'vmxnet3', 'virtio')) {
        throw 'network.adapter must be e1000e, e1000, vmxnet3 or virtio'
    }
    if ($script:NET_MAC -and $script:NET_MAC -notmatch '^([0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}$') {
        throw 'network.mac must look like 00:50:56:ab:cd:ef (or be omitted)'
    }

    if (-not $script:MEDIA_ISO) { throw 'media.iso is required' }
    if ($script:CONN_PASSWORD_ENV -and $script:CONN_PASSWORD_ENV -notmatch '^[A-Za-z_][A-Za-z0-9_]*$') {
        throw 'connection.passwordEnv must be a valid environment variable name'
    }

    switch ($script:Platform) {
        'esxi' {
            if (-not $script:CONN_HOST) { throw 'connection.host is required for ESXi' }
            if (-not $script:CONN_USER) { throw 'connection.user is required for ESXi' }
            if (-not $script:STORE_DATASTORE) { throw 'storage.datastore is required for ESXi' }
            if ($script:NET_ADAPTER -notin @('e1000e', 'e1000', 'vmxnet3')) {
                throw 'ESXi network.adapter must be e1000e, e1000 or vmxnet3'
            }
            if ($script:MEDIA_ISO -notmatch '^\[[^\]]+\]\s+\S') {
                throw 'ESXi media.iso must be a datastore path: [datastore1] ISO/file.iso'
            }
        }
        'pve' {
            if (-not $script:CONN_HOST) { throw 'connection.host is required for PVE' }
            if (-not $script:CONN_USER) { throw 'connection.user is required for PVE' }
            Assert-Range $script:CONN_PORT 1 65535 'connection.port'
            Assert-Range $script:VM_VMID 100 999999999 'vm.vmid'
            if (-not $script:STORE_DATASTORE) { throw 'storage.datastore is required for PVE (the disk storage id)' }
            if ($script:MEDIA_ISO -notmatch '^[A-Za-z0-9._-]+:iso/\S+$') {
                throw 'PVE media.iso must be a volume id: local:iso/Win11.iso'
            }
            if (-not $script:MEDIA_VIRTIO) {
                throw 'media.virtioIso is required for a PVE Windows guest (VirtIO SCSI driver)'
            }
            if ($script:MEDIA_VIRTIO -notmatch '^[A-Za-z0-9._-]+:iso/\S+$') {
                throw 'PVE media.virtioIso must be a volume id: local:iso/virtio-win.iso'
            }
        }
        'workstation' {
            if (-not $script:STORE_DIR) { throw 'storage.directory is required for Workstation' }
            Assert-Range $script:VM_HWVERSION 9 22 'vm.hardwareVersion'
            if (-not (Test-Path -LiteralPath $script:MEDIA_ISO -PathType Leaf)) {
                if ($script:DryRunMode) {
                    Write-Warn "media.iso does not exist yet: $script:MEDIA_ISO"
                } else {
                    throw "media.iso not found: $script:MEDIA_ISO"
                }
            }
            if ($script:NET_NAME -notin @('nat', 'bridged', 'hostonly') -and
                $script:NET_NAME -notmatch '^custom:.+$') {
                throw 'Workstation network.name must be nat, bridged, hostonly or custom:vmnetX'
            }
        }
    }

    if ($script:Platform -eq 'pve' -and $script:VM_FIRMWARE -eq 'bios') {
        Write-Warn 'PVE Windows guests are normally UEFI (vm.firmware=efi); continuing with SeaBIOS.'
    }

    Write-Ok 'parameters valid'
}

# -------------------------------------------------------------- helpers

function ConvertTo-PosixSingleQuoted {
    param([Parameter(Mandatory)][AllowEmptyString()][string]$Value)
    return "'" + $Value.Replace("'", "'\''") + "'"
}

function Format-Native {
    param([string]$FilePath, [string[]]$Arguments)
    $parts = New-Object System.Collections.Generic.List[string]
    [void]$parts.Add($FilePath)
    foreach ($argument in $Arguments) {
        if ($argument -match '[\s"]') {
            [void]$parts.Add('"' + ($argument -replace '"', '\"') + '"')
        } else {
            [void]$parts.Add($argument)
        }
    }
    return ($parts -join ' ')
}

function Invoke-Native {
    param(
        [Parameter(Mandatory)][string]$FilePath,
        [string[]]$Arguments = @()
    )
    if ($script:DryRunMode) {
        Write-Output ('+ ' + (Format-Native -FilePath $FilePath -Arguments $Arguments))
        return
    }
    & $FilePath @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "$FilePath exited with code $LASTEXITCODE"
    }
}

function Find-Tool {
    param([string[]]$Candidates)
    foreach ($candidate in $Candidates) {
        if (-not $candidate) { continue }
        if (Test-Path -LiteralPath $candidate -PathType Leaf) {
            return (Resolve-Path -LiteralPath $candidate).Path
        }
        $command = Get-Command $candidate -ErrorAction SilentlyContinue
        if ($command) { return $command.Source }
    }
    return $null
}

function Get-PlatformFile {
    $file = Join-Path $script:VmdRoot "scripts/platforms/$($script:Platform).ps1"
    if (-not (Test-Path -LiteralPath $file -PathType Leaf)) {
        throw "missing platform adapter: $file"
    }
    return $file
}

# ---------------------------------------------------------------- flow

function Invoke-Plan {
    param(
        [Parameter(Mandatory)][string]$PlanPath,
        [switch]$DryRun
    )
    $script:DryRunMode = [bool]$DryRun

    Write-Step '1/5' 'Load plan'
    Read-Plan -Path $PlanPath

    Write-Step '2/5' 'Validate parameters'
    Assert-Plan

    # Dot-source in Invoke-Plan's own scope: a helper that dot-sources the
    # adapter would define the hooks in the helper's local scope and they
    # would disappear when it returns.
    . (Get-PlatformFile)

    Write-Step '3/5' 'Preflight'
    Invoke-PlatformPreflight

    Write-Step '4/5' 'Create VM'
    Invoke-PlatformCreate

    Write-Step '5/5' 'Start VM'
    Invoke-PlatformStart

    Write-PlatformSummary

    if ($script:DryRunMode) {
        Write-Ok 'dry run complete; nothing was created or started'
    }
}
