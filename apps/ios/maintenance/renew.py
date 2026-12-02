"""Maintain one Personal Team installation using Xcode's automatic provisioning."""
import argparse
import fcntl
import json
import os
import plistlib
import subprocess
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path.home() / "Library/Application Support/estomago-ios-signing"
BUNDLE = "net.owner.estomago"
LEAD = timedelta(days=2)


def run(args, *, timeout=90, stdout=subprocess.PIPE):
    return subprocess.run(args, check=True, stdout=stdout, stderr=subprocess.PIPE,
                          timeout=timeout).stdout


def write_state(name, values):
    with tempfile.NamedTemporaryFile(mode="w", dir=ROOT, delete=False) as temp:
        json.dump(values, temp, ensure_ascii=False)
        temp.write("\n")
    os.replace(temp.name, ROOT / name)


def read_state(name):
    return json.loads((ROOT / name).read_text())


def profile(app, settings):
    run(["/usr/bin/codesign", "--verify", "--deep", "--strict", app])
    info = plistlib.loads((app / "Info.plist").read_bytes())
    raw = run(["/usr/bin/security", "cms", "-D", "-i", app / "embedded.mobileprovision"])
    p = plistlib.loads(raw)
    app_id = settings["team"] + "." + BUNDLE
    if (info["CFBundleIdentifier"] != BUNDLE or p["Entitlements"]["application-identifier"] != app_id
            or settings["device"].lower() not in {d.lower() for d in p["ProvisionedDevices"]}):
        raise ValueError("构建的 App、团队或目标手机与登记不一致")
    return {"expiry": p["ExpirationDate"].replace(tzinfo=timezone.utc).isoformat(),
            "build": str(info["CFBundleVersion"]), "profile": p["UUID"]}


def installed_build(settings):
    with tempfile.TemporaryDirectory(dir=ROOT) as work:
        receipt = Path(work) / "apps.json"
        run(["/usr/bin/xcrun", "devicectl", "device", "info", "apps", "--device", settings["device"],
             "--bundle-id", BUNDLE, "--json-output", receipt, "--quiet", "--timeout", "18"], timeout=30)
        apps = json.loads(receipt.read_text())["result"]["apps"]
        return next((str(a["bundleVersion"]) for a in apps if a["bundleIdentifier"] == BUNDLE), None)


def maintain(settings, *, initial=None, probe=False):
    now = datetime.now(timezone.utc)
    if initial is not None:
        current = profile(initial, settings)
        if installed_build(settings) != current["build"]:
            raise ValueError("安装版本未得到手机回执，不能登记")
        write_state("installed.json", current)
        return "已登记实机安装版本", current["expiry"]
    current = read_state("installed.json")
    expiry = datetime.fromisoformat(current["expiry"])
    if expiry - now > LEAD and not probe:
        return "签名仍有效，未打扰手机", current["expiry"]
    if installed_build(settings) != current["build"]:
        raise ValueError("目标 App 已移除或版本已变，保留手机现状；请重新登记版本")
    build = ROOT / "Build"
    with (ROOT / "last-build.log").open("wb") as log:
        run(["/usr/bin/xcodebuild", "-project", ROOT / "source/apps/ios/Estomago.xcodeproj",
             "-scheme", "Estomago", "-configuration", "Debug", "-destination", "id=" + settings["device"],
             "-destination-timeout", "30", "-allowProvisioningUpdates", "-allowProvisioningDeviceRegistration",
             "-derivedDataPath", build, "DEVELOPMENT_TEAM=" + settings["team"], "build"], timeout=600, stdout=log)
    app = build / "Build/Products/Debug-iphoneos/Estomago.app"
    candidate = profile(app, settings)
    if candidate["build"] != current["build"]:
        raise ValueError("维护快照版本不匹配，保留手机现状")
    if datetime.fromisoformat(candidate["expiry"]) <= max(now, expiry):
        return "Xcode 返回原有效期，未覆盖安装，下一轮再查", current["expiry"]
    if probe:
        return "检查到更新的签名，探测模式未安装", current["expiry"]
    run(["/usr/bin/xcrun", "devicectl", "device", "install", "app", "--device", settings["device"],
         "--timeout", "120", app], timeout=150)
    if installed_build(settings) != candidate["build"]:
        raise RuntimeError("已请求安装，手机尚未确认")
    write_state("installed.json", candidate)
    return "续签安装成功", candidate["expiry"]


def main():
    parser = argparse.ArgumentParser()
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--register-installed", type=Path)
    modes.add_argument("--probe", action="store_true", help="核对设备并构建，始终不安装")
    args = parser.parse_args()
    with (ROOT / "job.lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return 0
        try:
            state, expires = maintain(read_state("settings.json"), initial=args.register_installed, probe=args.probe)
            report = {"status": state, "installedExpiry": expires}
            code = 0
        except (OSError, ValueError, KeyError, RuntimeError, subprocess.SubprocessError) as exc:
            # Keep identifiers, provisioning output and filesystem contents out of status.
            if isinstance(exc, subprocess.CalledProcessError):
                reason = f"{Path(exc.cmd[0]).name} 返回 {exc.returncode}"
            elif isinstance(exc, (ValueError, RuntimeError)) and not isinstance(exc, json.JSONDecodeError):
                reason = str(exc)
            else:
                reason = type(exc).__name__
            report = {"status": "维护未完成，将重试", "reason": reason}
            code = 1
        report["checkedAt"] = datetime.now(timezone.utc).isoformat()
        write_state("status.json", report)
        print(json.dumps(report, ensure_ascii=False))
        return code


if __name__ == "__main__":
    sys.exit(main())
