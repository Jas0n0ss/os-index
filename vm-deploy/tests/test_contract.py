#!/usr/bin/env python3
"""Contract tests for vm-deploy.

No third-party packages. The tests answer four questions:

1. Do the example plans match schema/templates.json?
2. Does every plan key read by the bash/PowerShell scripts exist in the schema?
3. Do the Linux and Windows adapters expose the same five hooks?
4. Do the examples pass the Linux entry script's dry run?
"""

from __future__ import annotations

import json
import re
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SCHEMA = json.loads((ROOT / "schema" / "vm-plan.schema.json").read_text(encoding="utf-8"))
TEMPLATES = json.loads((ROOT / "schema" / "templates.json").read_text(encoding="utf-8"))
PLATFORMS = ("esxi", "pve", "workstation")
TEMPLATE_BY_ID = {entry["id"]: entry for entry in TEMPLATES["templates"]}

FAILURES = []
CHECKS = 0


def check(condition, message):
    global CHECKS
    CHECKS += 1
    if not condition:
        FAILURES.append(message)


def schema_paths():
    paths = set()

    def walk(node, prefix):
        if not isinstance(node, dict):
            return
        for key, value in (node.get("properties") or {}).items():
            path = f"{prefix}.{key}" if prefix else key
            paths.add(path)
            walk(value, path)

    walk(SCHEMA, "")
    for clause in SCHEMA.get("allOf", []):
        then = clause.get("then")
        if isinstance(then, dict):
            walk(then, "")
    return paths


def script_keys():
    keys = set()
    pattern = re.compile(
        r"""plan_(?:str|num|raw|is_true)\s+(?:"([^"]+)"|'([^']+)'|([A-Za-z0-9_.-]+))"""
    )
    ps_pattern = re.compile(r"""Get-PlanValue\s+(?:"([^"]+)"|'([^']+)')""")
    ps_true_pattern = re.compile(r"""Test-PlanTrue\s+(?:"([^"]+)"|'([^']+)')""")

    for path in (ROOT / "scripts").rglob("*.sh"):
        text = path.read_text(encoding="utf-8")
        for match in pattern.finditer(text):
            key = next(group for group in match.groups() if group)
            if not key.startswith("$"):
                keys.add(key)

    for path in (ROOT / "scripts").rglob("*.ps1"):
        text = path.read_text(encoding="utf-8")
        for matcher in (ps_pattern, ps_true_pattern):
            for match in matcher.finditer(text):
                keys.add(next(group for group in match.groups() if group))
    return keys


def assert_plan(plan, source):
    check(plan.get("schemaVersion") == 1, f"{source}: schemaVersion must be 1")
    platform = plan.get("platform")
    check(platform in PLATFORMS, f"{source}: platform must be one of {PLATFORMS}")
    check(isinstance(plan.get("vm"), dict), f"{source}: vm must be an object")
    check(isinstance(plan.get("storage"), dict), f"{source}: storage must be an object")
    check(isinstance(plan.get("network"), dict), f"{source}: network must be an object")
    check(isinstance(plan.get("media"), dict), f"{source}: media must be an object")

    vm = plan.get("vm") or {}
    template = TEMPLATE_BY_ID.get(vm.get("template"))
    check(template is not None, f"{source}: unknown template {vm.get('template')!r}")
    if platform in PLATFORMS and template:
        check(
            vm.get("guestOs") == template["guestOs"][platform],
            f"{source}: guestOs must be {template['guestOs'][platform]!r} for {platform}",
        )
    check(
        bool(re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,62}", str(vm.get("name", "")))),
        f"{source}: vm.name does not match the shared pattern",
    )
    check(isinstance(vm.get("cpu"), int) and 1 <= vm["cpu"] <= 64, f"{source}: vm.cpu out of range")
    check(
        isinstance(vm.get("memoryMb"), int) and 1024 <= vm["memoryMb"] <= 1048576,
        f"{source}: vm.memoryMb out of range",
    )
    check(isinstance(vm.get("diskGb"), int) and 8 <= vm["diskGb"] <= 16384, f"{source}: vm.diskGb out of range")
    check(vm.get("firmware") in ("efi", "bios"), f"{source}: vm.firmware invalid")
    if vm.get("secureBoot") or vm.get("vtpm"):
        check(vm.get("firmware") == "efi", f"{source}: Secure Boot/vTPM require EFI")

    network = plan.get("network") or {}
    check(bool(network.get("name")), f"{source}: network.name required")
    check(network.get("adapter") in ("e1000e", "e1000", "vmxnet3", "virtio"), f"{source}: adapter invalid")
    media = plan.get("media") or {}
    check(bool(media.get("iso")), f"{source}: media.iso required")

    if platform == "esxi":
        connection = plan.get("connection") or {}
        check(bool(connection.get("host")) and bool(connection.get("user")), f"{source}: ESXi connection required")
        check(bool((plan.get("storage") or {}).get("datastore")), f"{source}: ESXi datastore required")
        check(bool(re.match(r"^\[[^\]]+\]\s+\S", str(media.get("iso", "")))), f"{source}: ESXi ISO is not a datastore path")
    elif platform == "pve":
        connection = plan.get("connection") or {}
        check(bool(connection.get("host")) and bool(connection.get("user")), f"{source}: PVE connection required")
        check(isinstance(vm.get("vmid"), int) and 100 <= vm["vmid"] <= 999999999, f"{source}: PVE vmid invalid")
        check(bool((plan.get("storage") or {}).get("datastore")), f"{source}: PVE disk storage required")
        check(bool(re.match(r"^[A-Za-z0-9._-]+:iso/\S+$", str(media.get("iso", "")))), f"{source}: PVE ISO invalid")
        check(bool(media.get("virtioIso")), f"{source}: PVE VirtIO ISO required")
    else:
        check(bool((plan.get("storage") or {}).get("directory")), f"{source}: Workstation directory required")
        check(isinstance(vm.get("hardwareVersion"), int), f"{source}: Workstation hardwareVersion required in examples")


def main():
    check(SCHEMA.get("type") == "object", "schema root must be an object")
    check([entry["id"] for entry in TEMPLATES["templates"]] == ["windows-11", "windows-10", "windows-server-2022"],
          "template order changed; update the wizard ordering intentionally")

    for template in TEMPLATES["templates"]:
        check(set(template["guestOs"]) == set(PLATFORMS), f"{template['id']}: guestOs must cover every platform")
        for platform in PLATFORMS:
            check(bool(template["guestOs"][platform]), f"{template['id']}: empty guest OS for {platform}")
        check(template["firmware"] in ("efi", "bios"), f"{template['id']}: firmware invalid")
        check(isinstance(template["defaults"]["cpu"], int), f"{template['id']}: cpu default invalid")

    known_paths = schema_paths()
    for key in sorted(script_keys()):
        check(key in known_paths, f"script reads '{key}', which is not a schema property")

    hooks = {
        "sh": ("platform_preflight", "platform_create", "platform_start", "platform_summary"),
        "ps1": ("Invoke-PlatformPreflight", "Invoke-PlatformCreate", "Invoke-PlatformStart", "Write-PlatformSummary"),
    }
    for platform in PLATFORMS:
        for extension, names in hooks.items():
            path = ROOT / "scripts" / "platforms" / f"{platform}.{extension}"
            check(path.is_file(), f"missing adapter {path.relative_to(ROOT)}")
            if path.is_file():
                text = path.read_text(encoding="utf-8")
                for name in names:
                    check(name in text, f"{path.name}: missing hook {name}")

    plans = sorted((ROOT / "plans").glob("*.json"))
    check(len(plans) >= 3, "expected at least three example plans")
    for path in plans:
        assert_plan(json.loads(path.read_text(encoding="utf-8")), path.name)

    if shutil.which("bash") and shutil.which("jq"):
        for path in plans:
            result = subprocess.run(
                [shutil.which("bash"), str(ROOT / "scripts" / "deploy.sh"), "--plan", str(path), "--dry-run"],
                cwd=str(ROOT),
                capture_output=True,
                text=True,
            )
            check(result.returncode == 0, f"{path.name}: dry run failed: {result.stderr.strip()}")
            check("[1/5] Load plan" in result.stdout, f"{path.name}: dry run did not use the shared flow")
    else:
        print("[skip] bash/jq not available; skipped dry-run integration")

    if FAILURES:
        print(f"\n{len(FAILURES)} contract failure(s) out of {CHECKS} checks:\n")
        for failure in FAILURES:
            print(f"  - {failure}")
        return 1

    print(f"[ok] contract: {CHECKS} checks passed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
