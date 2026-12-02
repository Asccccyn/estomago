"""Install a per-user maintenance job pinned to the verified iPhone build."""
import argparse
import json
import os
import plistlib
import shutil
import subprocess
import tempfile
import uuid
from pathlib import Path

from renew import ROOT, profile, installed_build, write_state

LABEL = "net.owner.estomago.renew"
HERE = Path(__file__).resolve().parent
IOS = HERE.parent


def install(device, app):
    ROOT.mkdir(parents=True, exist_ok=True, mode=0o700)
    # Resolve the team from the signed app, never from a password or private key.
    raw = subprocess.check_output(["/usr/bin/security", "cms", "-D", "-i", app / "embedded.mobileprovision"])
    team = plistlib.loads(raw)["TeamIdentifier"][0]
    settings = {"device": device, "team": team}
    current = profile(app, settings)
    if installed_build(settings) != current["build"]:
        raise SystemExit("请先将该版本安装到目标手机，再登记自动维护。")
    # Keep unattended rebuilds isolated from changes other developers make in the live checkout.
    snapshots = ROOT / "snapshots"
    snapshots.mkdir(exist_ok=True)
    snapshot = Path(tempfile.mkdtemp(prefix="build-" + current["build"] + "-", dir=snapshots))
    target = snapshot / "apps/ios"
    target.mkdir(parents=True)
    shutil.copytree(IOS / "Estomago", target / "Estomago")
    project = target / "Estomago.xcodeproj"
    project.mkdir()
    shutil.copy2(IOS / "Estomago.xcodeproj/project.pbxproj", project)
    shutil.copy2(IOS / "Build.xcconfig", target)
    shutil.copy2(IOS / "CallInfo.plist", target)
    runner = ROOT / "renew.py"
    agent = Path.home() / "Library/LaunchAgents" / (LABEL + ".plist")
    domain = "gui/" + str(os.getuid())
    job = domain + "/" + LABEL
    if subprocess.run(["/bin/launchctl", "print", job], capture_output=True).returncode == 0:
        subprocess.run(["/bin/launchctl", "bootout", job], check=True)
    link = ROOT / ("new-source-" + uuid.uuid4().hex)
    link.symlink_to(snapshot)
    os.replace(link, ROOT / "source")
    shutil.copy2(HERE / "renew.py", runner)
    write_state("settings.json", settings)
    write_state("installed.json", current)
    agent.parent.mkdir(exist_ok=True)
    agent.write_bytes(plistlib.dumps({
        "Label": LABEL,
        "ProgramArguments": ["/usr/bin/python3", str(runner)],
        "RunAtLoad": True,
        "StartInterval": 10800,
        "ProcessType": "Background",
        "WorkingDirectory": str(ROOT),
        "StandardOutPath": "/dev/null",
        "StandardErrorPath": str(ROOT / "last-agent-error.log"),
    }))
    subprocess.run(["/bin/launchctl", "bootstrap", domain, agent], check=True)
    print(json.dumps({"installedBuild": current["build"], "expires": current["expiry"],
                      "checkIntervalHours": 3, "renewBeforeHours": 48}, ensure_ascii=False))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--device", required=True)
    parser.add_argument("--installed-app", type=Path, required=True)
    arguments = parser.parse_args()
    install(arguments.device, arguments.installed_app.resolve())
