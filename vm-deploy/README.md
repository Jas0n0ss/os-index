# VM Deploy — 跨平台 Windows 虚拟机部署向导

在 **ESXi / Proxmox VE / VMware Workstation** 上创建 Windows 虚拟机的小工具。它把“选平台、选模板、配 CPU/内存/磁盘/网络、确认、部署”做成一个五步向导，同时提供 Linux/macOS 的 `deploy.sh` 和 Windows 的 `deploy.ps1`。两边读取同一份 JSON 计划（plan），走同样的阶段，用同样的参数名。

> 本文中的 **ESXi Workstation** 按 **VMware Workstation Pro**（桌面虚拟化）处理；macOS 上使用 Fusion 自带的 `vmrun -T fusion`，`.vmx` 格式与 Workstation 相同。

---

## 1. 范围与取舍

### 1.1 覆盖什么

| 平台 | 驱动 | 部署方式 |
| --- | --- | --- |
| VMware ESXi / vCenter | `govc` | 通过 vSphere API 创建 VM、挂 ISO、设置启动顺序、开机 |
| Proxmox VE | `qm` over SSH | 把同一段 `qm` 脚本发到 PVE 节点执行，再启动 |
| VMware Workstation / Fusion | `vmrun` + `vmware-vdiskmanager` | 生成 `.vmx`、创建 `.vmdk`，用 `vmrun` 启动 |

Windows 模板：Windows 10 22H2、Windows 11 24H2/23H2、Windows Server 2022。每个模板都带有平台原生的 guest OS id（例如 ESXi 的 `windows11_64Guest`、PVE 的 `win11`、Workstation 的 `windows11-64`）。

### 1.2 不做什么

- 不下载、不上传 ISO。ESXi 的 `[datastore] path` 和 PVE 的 `storage:iso/file` 必须已经存在；Workstation 的 ISO 必须是本机可读路径。
- 不做无人值守安装、不注入驱动、不做首次启动后的系统配置、不装软件。脚本只负责“创建 VM + 挂安装介质 + 启动安装程序”。
- 不做删除、快照、克隆、迁移、清理等运维动作。
- 不改动站点现有的页面、接口，也不改动 `js/tools.js` 里已有的 QEMU / virt-install / Hyper-V / VirtualBox 脚本生成逻辑。本工具是新增的 `vm-deploy/` 目录。

### 1.3 技术栈与理由

**GUI：本地浏览器界面 + Python 3 标准库 HTTP 桥。**

- 一套 HTML/CSS/JS 在 Windows、macOS、Linux 上表现一致，不需要 Electron 的 200 MB 运行时，也不需要第二套打包流水线。
- 桥接层 `gui/server.py` 只用 Python 标准库（`http.server`、`subprocess`、`json`），不装第三方包；同一份代码负责校验计划、启动入口脚本、把日志回传给页面。
- 没有选 Tkinter：macOS 自带的 Python 经常缺 `_tkinter`，而且表单和实时日志用浏览器做更稳、更容易自动化测试。
- 没有选“纯静态页面”：浏览器不能直接执行本机的 `deploy.sh` / `deploy.ps1`，一键部署必须有一个本地小后端。

**脚本：Bash + Windows PowerShell。**

- 目标机器上 Bash（Linux/macOS）和 PowerShell 5.1（Windows 10/11）通常已经存在，不要求再装 Python；`govc`、`qm`、`vmrun` 本身就是原生命令行工具。
- Bash 按 macOS 的 3.2 语法编写（`/bin/bash` 可直接跑），同时兼容 Linux 的 4/5。
- PowerShell 按 Windows 自带的 5.1 编写，不使用 `??`、三元表达式等 7.x 才有的语法。

**契约：JSON Schema + `templates.json`。**

- 一套字段名、一套枚举、一套范围；GUI、Bash、PowerShell 都从这里取值。
- 计划版本号是 `schemaVersion: 1`。字段含义变化时才升版本。

### 1.4 和站点原来的 “Virtual machine builder” 是什么关系

站点 `tools.html#vm-builder` 仍然只做它原来做的事：选镜像和 hypervisor，生成一段可复制的 QEMU / Hyper-V / VirtualBox / virt-install 命令。本工具不替换它，也不改它的代码；它补的是“ESXi / PVE / Workstation 上的 Windows 部署”这一块，而且把参数固定成可保存、可复现的 plan。

---

## 2. 目录结构

```text
vm-deploy/
├── README.md
├── start.sh / start.cmd              # 双击/一条命令启动向导
├── .gitignore                        # 忽略 .runs/ 和示例运行产物
├── schema/
│   ├── vm-plan.schema.json           # 唯一的参数契约（JSON Schema 2020-12）
│   └── templates.json                # 三个平台、三个 Windows 模板、guest OS 映射
├── plans/
│   ├── windows-11-esxi.json          # 三个可直接用的示例计划
│   ├── windows-11-pve.json
│   └── windows-11-workstation.json
├── scripts/
│   ├── deploy.sh                     # Linux/macOS 入口
│   ├── deploy.ps1                    # Windows 入口
│   ├── lib/
│   │   ├── common.sh                 # 加载、校验、阶段调度、dry-run
│   │   └── common.ps1                # 与 common.sh 同阶段、同字段
│   └── platforms/
│       ├── esxi.sh / esxi.ps1
│       ├── pve.sh / pve.ps1
│       └── workstation.sh / workstation.ps1
├── gui/
│   ├── server.py                     # 127.0.0.1 上的本地桥
│   └── ui/
│       ├── index.html                # 五步向导
│       ├── wizard.css
│       ├── wizard.js
│       └── favicon.svg
└── tests/
    ├── run-tests.sh                  # 统一测试入口
    ├── test_contract.py              # schema / 模板 / 参数 / 平台对齐
    └── test_scripts.sh               # 用 mock 的 govc/qm/vmrun 真正执行三个平台
```

运行时会生成 `vm-deploy/.runs/`，每次 Validate 或 Deploy 一个子目录，里面有 `plan.json` 和 `deploy.log`。它已被 `.gitignore` 忽略。

---

## 3. 快速开始

### 3.1 运行向导

前置条件：

- Python 3.8+；
- 一个现代浏览器；
- Linux/macOS 上还需要 `jq`（入口脚本用它读 plan）；Windows 不需要，PowerShell 自带 `ConvertFrom-Json`。

macOS / Linux：

```bash
cd vm-deploy
./start.sh
# 或
python3 gui/server.py
```

Windows：

```bat
cd vm-deploy
start.cmd
REM 或
py -3 gui\server.py
```

默认打开 `http://127.0.0.1:8765/`。端口被占用时会自动往后试 20 个端口。

可选参数：

```bash
python3 gui/server.py --port 8800
python3 gui/server.py --no-open        # 不自动开浏览器
python3 gui/server.py --host 127.0.0.1 # 只允许回环地址
```

### 3.2 用命令行跑同一份计划

Linux / macOS：

```bash
cd vm-deploy

# 只看命令，不创建任何东西
bash scripts/deploy.sh --plan plans/windows-11-esxi.json --dry-run

# 真正部署（ESXi 示例默认 start=false，见第 8 节）
ESXI_PASSWORD='你的密码' bash scripts/deploy.sh --plan plans/windows-11-esxi.json

# PVE
bash scripts/deploy.sh --plan plans/windows-11-pve.json

# Workstation（在 ISO 所在机器上）
bash scripts/deploy.sh --plan plans/windows-11-workstation.json
```

Windows PowerShell：

```powershell
cd vm-deploy

# 环境变量给 ESXi 密码（plan 里只记变量名，不记密码）
$env:ESXI_PASSWORD = '你的密码'

# 只预演
powershell -ExecutionPolicy Bypass -File .\scripts\deploy.ps1 `
  -Plan .\plans\windows-11-esxi.json -DryRun

# 真正部署
powershell -ExecutionPolicy Bypass -File .\scripts\deploy.ps1 `
  -Plan .\plans\windows-11-pve.json
```

### 3.3 三个示例计划

| 文件 | 平台 | 说明 |
| --- | --- | --- |
| `plans/windows-11-esxi.json` | ESXi | `start: false`：先把 VM 建出来，在 vSphere Client 里补 vTPM，再开机。Windows 10 / Server 2022 可以改成 `true`。 |
| `plans/windows-11-pve.json` | PVE | 需要 `local:iso/virtio-win.iso`；VMID 200。 |
| `plans/windows-11-workstation.json` | Workstation | 相对路径以 plan 文件所在目录为基准；ISO 必须在本机。 |

示例只是起点。把 host、datastore/storage、ISO 卷、网络名换成你自己的即可。

---

## 4. 向导步骤与参数清单

### 4.1 五个步骤

| 步骤 | 页面 | 用户做什么 | 必填/校验 |
| --- | --- | --- | --- |
| 01 | Platform | 选 ESXi / Proxmox VE / Workstation，填连接信息 | host、user；PVE 还要 port；ESXi 还要密码环境变量名 |
| 02 | Template | 选 Windows 11 / 10 / Server 2022 | 模板决定 guest OS id、固件、Secure Boot、vTPM 默认值 |
| 03 | Hardware | 名称、vCPU、内存、磁盘、UEFI/BIOS、Secure Boot、vTPM | 名称格式；CPU 1–64；内存 1–1024 GB；磁盘 8–16384 GB；Secure Boot/vTPM 必须 UEFI |
| 04 | Placement | 存储、网络、安装介质、是否开机 | 各平台的 datastore/bridge/ISO 路径格式；MAC 可选 |
| 05 | Deploy | 检查摘要和警告，点 Validate，再点 Deploy | 由入口脚本 `--dry-run` 做最终校验；日志实时回传 |

向导会记住草稿（`localStorage`），但不保存密码；刷新页面后需要重新输入密码。

### 4.2 完整参数表

所有字段都在 `schema/vm-plan.schema.json`。Bash 和 PowerShell 读的是同一组点分路径。

| 键 | 类型 / 范围 | 默认 | 适用平台 | 说明 |
| --- | --- | --- | --- | --- |
| `schemaVersion` | `1` | — | 全部 | 契约版本 |
| `platform` | `esxi` / `pve` / `workstation` | — | 全部 | 目标平台 |
| `connection.host` | string | — | ESXi、PVE | ESXi/vCenter 地址，或 PVE 节点的 SSH 地址 |
| `connection.user` | string | `root` | ESXi、PVE | vSphere 账号或 PVE 的 SSH 用户 |
| `connection.port` | 1–65535 | `22` | PVE | SSH 端口 |
| `connection.passwordEnv` | 环境变量名 | `ESXI_PASSWORD` | ESXi | 密码从哪个环境变量读；plan 不存密码 |
| `connection.insecure` | boolean | `true` | ESXi | 接受自签名证书（govc `-k`） |
| `connection.govcPath` | string | 自动查找 | ESXi | 指定 `govc` 路径 |
| `connection.vmrunPath` | string | 自动查找 | Workstation | 指定 `vmrun` 路径 |
| `vm.name` | `^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$` | — | 全部 | VM 名、磁盘/vmx 文件名 |
| `vm.template` | `windows-10` / `windows-11` / `windows-server-2022` | — | 全部 | 对应 `templates.json` |
| `vm.guestOs` | string | 模板映射 | 全部 | 平台原生 guest OS id |
| `vm.cpu` | 1–64 | 模板默认 | 全部 | vCPU 数 |
| `vm.memoryMb` | 1024–1048576 | 模板默认 | 全部 | 内存，单位 MiB |
| `vm.diskGb` | 8–16384 | 模板默认 | 全部 | 系统盘大小，单位 GiB |
| `vm.firmware` | `efi` / `bios` | `efi` | 全部 | UEFI 或 BIOS |
| `vm.secureBoot` | boolean | 模板默认 | 全部 | 需要 `firmware=efi` |
| `vm.vtpm` | boolean | 模板默认 | 全部 | Windows 11 需要；各平台实现方式不同，见第 8 节 |
| `vm.hardwareVersion` | 9–22 | `20` | Workstation | `.vmx` 的 `virtualHW.version` |
| `vm.vmid` | 100–999999999 | — | PVE | Proxmox 的 VM ID |
| `storage.datastore` | string | — | ESXi、PVE | ESXi datastore 名；PVE 的系统盘存储 ID（如 `local-lvm`） |
| `storage.diskFormat` | `thin` / `thick` / `eagerZeroedThick` | `thin` | ESXi | govc 的置备方式 |
| `storage.directory` | string | — | Workstation | `.vmx` / `.vmdk` 所在目录；相对路径以 plan 文件目录为基准 |
| `network.name` | string | — | 全部 | ESXi port group、PVE bridge（`vmbr0`）或 Workstation `nat`/`bridged`/`hostonly`/`custom:vmnetX` |
| `network.adapter` | `e1000e` / `e1000` / `vmxnet3` / `virtio` | `e1000e` | 全部 | ESXi 只接受前三种；PVE/Workstation 可用 `virtio`。安装阶段建议 `e1000e`，装好驱动后再换 |
| `network.mac` | MAC 或 null | 自动生成 | 全部 | 可选固定 MAC |
| `media.iso` | string | — | 全部 | ESXi：`[datastore] ISO/file.iso`；PVE：`storage:iso/file.iso`；Workstation：本机路径 |
| `media.virtioIso` | string | — | PVE | 第二张 CD，Windows 安装时加载 VirtIO SCSI 驱动 |
| `options.start` | boolean | `true` | 全部 | 创建完成后是否开机 |
| `options.dryRun` | boolean | `false` | 全部 | plan 内也可以要求 dry-run；任一为 true 即 dry-run，CLI 只能开启、不能取消 plan 里的 `true` |

### 4.3 一份最小 ESXi 计划

```json
{
  "schemaVersion": 1,
  "platform": "esxi",
  "connection": {
    "host": "esxi.lab.local",
    "user": "root",
    "passwordEnv": "ESXI_PASSWORD",
    "insecure": true
  },
  "vm": {
    "name": "win11-lab",
    "template": "windows-11",
    "guestOs": "windows11_64Guest",
    "cpu": 4,
    "memoryMb": 8192,
    "diskGb": 64,
    "firmware": "efi",
    "secureBoot": true,
    "vtpm": true
  },
  "storage": { "datastore": "datastore1", "diskFormat": "thin" },
  "network": { "name": "VM Network", "adapter": "e1000e", "mac": null },
  "media": { "iso": "[datastore1] ISO/Win11_24H2_English_x64.iso" },
  "options": { "start": false }
}
```

---

## 5. 部署入口脚本

### 5.1 两个入口，同一套命令行语义

| | Linux / macOS | Windows |
| --- | --- | --- |
| 入口 | `scripts/deploy.sh` | `scripts/deploy.ps1` |
| 计划 | `--plan <file>` | `-Plan <file>` |
| 预演 | `--dry-run` | `-DryRun` |
| 帮助 | `--help` | `Get-Help .\scripts\deploy.ps1` |
| 退出码 | 0 成功；1 计划/命令失败；2 用法错误 | 0 成功；1 失败（参数绑定错误由 PowerShell 自己报） |

`deploy.sh` 支持 `--plan=file` 写法；`deploy.ps1` 的计划参数可以按位置传（`.\scripts\deploy.ps1 .\plans\...`）。

### 5.2 两个入口共同执行的五个阶段

```text
[1/5] Load plan          读取 JSON，填默认值，解析本地路径
[2/5] Validate parameters 检查版本、平台、名称、范围、平台必填项
[3/5] Preflight           govc about / qm status / vmrun list；检查同名 VM、VMID、目标文件
[4/5] Create VM           govc vm.create / qm create / 写 .vmx + vmware-vdiskmanager
[5/5] Start VM            govc vm.power -on / qm start / vmrun start
      Summary             输出 VM 信息、控制台入口、下一步
```

`--dry-run` / `-DryRun` 会走完加载和校验，把每一条将要执行的命令打印出来，但不执行任何创建/启动动作。GUI 的 “Validate” 调用的就是这一步，不是前端自己模拟。

### 5.3 平台命令映射

| 阶段 | ESXi | PVE | Workstation |
| --- | --- | --- | --- |
| 预检 | `govc about`、`govc vm.info` | 通过 SSH 执行 `qm status <vmid>` | `vmrun list`，检查 `.vmx`/`.vmdk` 是否已存在 |
| 创建 | `govc vm.create -on=false ...` | `qm create <vmid> --scsihw virtio-scsi-single --scsi0 ...` | `vmware-vdiskmanager -c` + 写 `.vmx` |
| 光盘 | `vm.create -iso` 挂 ISO | `--ide2 <iso>,media=cdrom` + `--ide0 <virtio>,media=cdrom` | `.vmx` 的 `ide1:0` |
| 启动项 | `govc device.boot -order cdrom,disk` | `--boot order=ide2` | `bios.bootOrder = "cdrom,hdd"` |
| 安全启动 | `govc device.boot -firmware efi -secure=true` | `--efidisk0 ...,pre-enrolled-keys=1` | `uefi.secureBoot.enabled = "TRUE"` |
| vTPM | **govc 不支持，需手动补** | `--tpmstate0 <storage>:1,version=v2.0` | `managedVM.autoAddVTPM = "software"` |
| 开机 | `govc vm.power -on` | `qm start` | `vmrun -T ws/fusion start` |

### 5.4 密码与凭据

- ESXi：`connection.passwordEnv` 指定环境变量名，脚本从环境变量读密码，再交给 `govc` 的 `GOVC_PASSWORD`。plan 文件和日志里都没有密码。
- GUI 的密码输入框只把值放在内存里，通过子进程环境变量传给入口脚本，不落盘。
- PVE 用 SSH 密钥认证，脚本带 `BatchMode=yes`，不会在终端里等密码。第一次使用前：

```bash
ssh-copy-id root@pve.lab.local
```

Windows 10 1809+ / Windows 11 通常自带 OpenSSH Client；没有的话在“设置 → 应用 → 可选功能”里装。

---

## 6. Linux 与 Windows 如何共用同一套参数和流程

这一节回答“为什么说两边是同一套”，以及哪些地方是平台差异。

### 6.1 同一个 plan，同一组字段

Bash 的 `plan_str` / `plan_num` / `plan_is_true` 和 PowerShell 的 `Get-PlanValue` / `Test-PlanTrue` 读的是完全相同的点分路径。`tests/test_contract.py` 会扫描两边的脚本，确认每个被读取的键都存在于 `vm-plan.schema.json`，防止一边改了字段另一边漏改。

### 6.2 同一组阶段和钩子

| 阶段 | Bash 钩子 | PowerShell 钩子 |
| --- | --- | --- |
| 预检 | `platform_preflight` | `Invoke-PlatformPreflight` |
| 创建 | `platform_create` | `Invoke-PlatformCreate` |
| 启动 | `platform_start` | `Invoke-PlatformStart` |
| 汇总 | `platform_summary` | `Write-PlatformSummary` |

三个平台的适配器都实现这四个钩子；入口脚本只按顺序调用它们。`tests/test_contract.py` 也会检查每个 `platforms/*.sh` 和 `platforms/*.ps1` 是否都定义了对应的钩子。

### 6.3 同一套校验

两边的校验项一一对应：

- `schemaVersion == 1`、平台枚举、模板枚举；
- `vm.name` 正则；`vm.guestOs` 字符集；
- vCPU / 内存 / 磁盘范围；
- Secure Boot 和 vTPM 必须配合 UEFI；
- 各平台必填字段：ESXi 的 datastore 和 `[datastore] path`、PVE 的 VMID / `storage:iso/...` / VirtIO ISO、Workstation 的目录和本机 ISO；
- 所有自由文本字段不得包含换行（防止值逃逸到 `.vmx` 的下一行）；
- MAC 格式。

Python 桥在把 plan 交给脚本之前还会做一次结构检查和“无换行”检查，作为第二道门。

### 6.4 关于“不改动现有 Linux 脚本逻辑”

仓库里原有的 Linux 相关逻辑是 `js/tools.js` 中的 QEMU / virt-install / Hyper-V / VirtualBox 命令生成器。它没有被动过。本工具新增的 `scripts/platforms/*.sh` 是 ESXi/PVE/Workstation 的 Linux 参考实现；`scripts/platforms/*.ps1` 是它的 Windows 孪生实现。两边是并列新增，不是改写旧脚本。

### 6.5 测试怎么证明

```bash
cd vm-deploy
bash tests/run-tests.sh
```

- `test_contract.py`：148 项检查；覆盖 schema、模板映射、示例计划、脚本读取的字段、平台钩子、三个示例的 dry-run。
- `test_scripts.sh`：用 mock 的 `govc`、`qm`、`vmrun`、`vmware-vdiskmanager` 真正执行三个平台，断言创建/启动命令、`.vmx` 内容，以及名称、固件、VirtIO、换行注入等失败路径。
- 如果本机有 `pwsh`，`run-tests.sh` 会再把三个 Windows plan 各跑一次 `-DryRun`。

在 Apple silicon 上用 Docker 跑 PowerShell 的示例：

```bash
cd vm-deploy
docker run --rm --platform linux/amd64 -v "$PWD:/work" -w /work \
  mcr.microsoft.com/powershell:lts-alpine \
  pwsh -NoProfile -File scripts/deploy.ps1 -Plan plans/windows-11-pve.json -DryRun
```

Intel 机器去掉 `--platform linux/amd64`。测试不会连接真实 hypervisor。

---

## 7. 各平台准备

### 7.1 ESXi / vCenter

1. 安装 `govc`（govmomi 的 CLI），确保 `govc version` 能跑。
2. 准备一个有创建/开机权限的账号。
3. 把 Windows ISO 上传到 datastore，路径写成 `[datastore1] ISO/Win11.iso`。
4. 确认 port group 名称（默认示例是 `VM Network`）。

```bash
bash scripts/deploy.sh --plan plans/windows-11-esxi.json --dry-run
```

ESXi 的 Windows 11 有一个现实限制：`govc` 能建 VM、能开 UEFI Secure Boot，但**不能添加 vTPM**。所以示例计划用 `"start": false`：

1. 脚本建好 VM、挂好 ISO；
2. 在 vSphere Client 里给这台 VM 加 Trusted Platform Module；
3. 再开机安装 Windows 11。

Windows 10 和 Server 2022 不需要 vTPM，可以把 `options.start` 改成 `true` 一次跑完。

安装完成后在 VM 设置里断开安装 ISO，否则重启会再次进入安装程序。

### 7.2 Proxmox VE

1. PVE 8.x，节点上 `qm` 可用（root）。
2. 从本机到节点配置 SSH 密钥：

```bash
ssh-copy-id root@pve.lab.local
ssh root@pve.lab.local 'qm --version'
```

3. 上传 Windows ISO 和 `virtio-win.iso` 到 PVE storage，卷 id 形如 `local:iso/Win11.iso`、`local:iso/virtio-win.iso`。
4. 确认系统盘存储（示例 `local-lvm`）和 bridge（示例 `vmbr0`）。

脚本会创建 `virtio-scsi-single` 系统盘、OVMF EFI 盘、Windows 11 的 `tpmstate0`，把 VirtIO ISO 挂到 `ide0`。Windows 安装程序问“安装到哪里”时，从第二张 CD 里加载 VirtIO SCSI 驱动。

安装完成后弹出 `ide2` 的安装 ISO，并把启动顺序改回 `scsi0`，避免重启又进安装程序。

### 7.3 VMware Workstation / Fusion

1. Workstation 17 Pro（Windows/Linux）或 Fusion 13（macOS）。
2. 确保 `vmrun` 和 `vmware-vdiskmanager` 在 PATH，或在标准安装目录；GUI 的 Validate 会提示有没有找到。
3. ISO 放在本机可读路径。
4. Workstation 的示例计划会把相对路径解析到 plan 文件目录；GUI 会把相对路径解析到 `vm-deploy/`。两者都会在日志里显示最终绝对路径。

Workstation 没有“创建 VM”命令，所以脚本自己写 `.vmx`：`virtualHW.version`、`guestOS`、`memsize`、`numvcpus`、`firmware`、`scsi0`、`ide1:0`、`ethernet0` 等。磁盘由 `vmware-vdiskmanager -c -s 64GB -a lsilogic -t 0` 创建。

安装完成后在 VM 设置里把 CD/DVD 断开，避免重启又进安装程序。

Windows 11 的 vTPM 用 `managedVM.autoAddVTPM = "software"`。VMware 把这个做法视为软件模拟的便利选项，不是硬件 TPM；如果某个 Workstation 版本不接受，改 `vm.vtpm=false`、先建 VM，在 Workstation 里手动加 TPM 再开机。

### 7.4 默认模板

| 模板 | ESXi guest OS | PVE ostype | Workstation guestOS | 固件 | Secure Boot | vTPM |
| --- | --- | --- | --- | --- | --- | --- |
| Windows 11 | `windows11_64Guest` | `win11` | `windows11-64` | UEFI | 开 | 需要 |
| Windows 10 | `windows9_64Guest` | `win10` | `windows9-64` | UEFI | 关 | 不需要 |
| Server 2022 | `windows2022srvNext_64Guest` | `win11` | `windows2019srvnext-64` | UEFI | 开 | 可选 |

默认 vCPU/内存/磁盘：Windows 11 是 4 / 8192 MiB / 64 GiB；Windows 10 是 2 / 4096 MiB / 64 GiB；Server 2022 是 4 / 8192 MiB / 80 GiB。

---

## 8. GUI 的运行与安全模型

- 服务只监听 `127.0.0.1`，不接受外部地址；`--host` 也只允许回环地址。
- 每次启动生成一个随机 token，写在页面 `<meta>` 里；除 `/api/health` 外的 `/api` 请求都要带 `X-VMD-Token`。
- POST 还检查 `Origin`，只接受同端口的 `127.0.0.1` / `localhost`，跨站请求直接 403。
- 请求体上限 256 KB；plan 字符串不得含换行/NUL；不接受任意命令，只执行固定的两个入口脚本。
- 密码只存在内存和子进程环境变量里；plan 文件、日志、`localStorage` 都不含密码。
- GUI 不绕过脚本：点击 Validate 就是 `deploy.sh --dry-run` / `deploy.ps1 -DryRun`；点击 Deploy 就是不带 `--dry-run` 的同一个入口。脚本的校验和 GUI 的校验不会分叉。
- 同一时间只允许一个 Deploy 在跑，避免双击或两个标签页重复建 VM。部署进程在页面关闭后仍会继续；日志在 `.runs/` 里。

为了本机使用方便，服务没有做用户登录。不要把它反向代理到公网，也不要把 `--host` 改成 `0.0.0.0`（代码会拒绝）。

---

## 9. 测试

```bash
cd vm-deploy
bash tests/run-tests.sh
```

单独跑：

```bash
python3 tests/test_contract.py
bash tests/test_scripts.sh
```

覆盖点：

- 三个示例计划都能通过 `deploy.sh --dry-run`；
- Bash 和 PowerShell 读取的每个 plan 键都在 schema 里；
- 三个平台在两种脚本里都有完整的四个钩子；
- mock 环境下 ESXi 的 `govc vm.create`、PVE 的 `qm create`/`qm start`、Workstation 的 `vmware-vdiskmanager`/`.vmx`/`vmrun start` 都按预期发出；
- 名称非法、BIOS + Secure Boot、PVE 缺 VirtIO ISO、字段含换行都会被拒绝；
- `--help` 和“找不到 plan”的退出码正确。

CI 如果已有 PowerShell 容器，可以把 `tests/run-tests.sh` 的 PowerShell 部分换成第 6.5 节的 Docker 命令。

---

## 10. 常见问题

**`jq: command not found`（Linux/macOS）**
入口脚本用 `jq` 读 plan。macOS `brew install jq`；Debian/Ubuntu `sudo apt install jq`。Windows 的 `deploy.ps1` 不需要。

**`govc: command not found`**
装 govmomi 的 `govc` 并放进 PATH，或在 plan 里写 `connection.govcPath`。GUI 的平台卡片会显示 `govc missing`。

**`ssh ... failed` 或一直卡住**
PVE 使用 `BatchMode=yes`，不会提示密码。先 `ssh-copy-id`，确认 `ssh root@host 'qm --version'` 能直接成功。

**`VMID 200 is already in use`**
换一个 `vm.vmid`，或在 PVE 里确认那个 ID 是不是已有 VM。脚本不会覆盖已有 VM。

**`a VM named 'win11-lab' already exists`**
换 `vm.name`。ESXi 和 Workstation 都会在预检阶段拒绝同名/同文件。

**ESXi 的 ISO 路径怎么写**
`[datastore1] ISO/Win11_24H2_English_x64.iso`：方括号是 datastore 名，后面必须有空格，再写 datastore 内的路径。ISO 必须已经上传。

**PVE 的 ISO 路径怎么写**
`local:iso/Win11_24H2_English_x64.iso`：`local` 是 storage id，`iso/` 是内容类型目录。`virtioIso` 同理。

**Workstation 提示 `media.iso not found`**
Workstation 的 ISO 必须是本机路径。相对路径以 plan 文件目录为基准；用 GUI 时以 `vm-deploy/` 为基准。日志里会打印解析后的绝对路径。先用 GUI 的 Check 按钮确认文件存在。

**Windows 11 在 ESXi 上装不上 / 提示 TPM**
这是第 7.1 节说的限制。示例计划故意 `start:false`；在 vSphere Client 里加 vTPM 后再开机。Windows 10 / Server 2022 不受影响。

**PowerShell 提示执行策略**
用 `powershell -ExecutionPolicy Bypass -File .\scripts\deploy.ps1 ...`，只对这一次进程生效，不改系统设置。

**端口 8765 被占用**
`python3 gui/server.py --port 8800`，或让默认的自动递增逻辑找下一个端口。

---

## 11. 命令速查

```bash
# 向导
cd vm-deploy && ./start.sh

# 预演（三个平台）
bash scripts/deploy.sh --plan plans/windows-11-esxi.json --dry-run
bash scripts/deploy.sh --plan plans/windows-11-pve.json --dry-run
bash scripts/deploy.sh --plan plans/windows-11-workstation.json --dry-run

# ESXi 真部署
ESXI_PASSWORD='...' bash scripts/deploy.sh --plan plans/windows-11-esxi.json

# PVE 真部署
bash scripts/deploy.sh --plan plans/windows-11-pve.json

# Workstation 真部署
bash scripts/deploy.sh --plan plans/windows-11-workstation.json

# 测试
bash tests/run-tests.sh
```

```powershell
# 预演
powershell -ExecutionPolicy Bypass -File .\scripts\deploy.ps1 -Plan .\plans\windows-11-esxi.json -DryRun

# 真部署
$env:ESXI_PASSWORD = '...'
powershell -ExecutionPolicy Bypass -File .\scripts\deploy.ps1 -Plan .\plans\windows-11-esxi.json
```
