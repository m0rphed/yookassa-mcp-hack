import os
import re
import subprocess
from pathlib import Path

DEPLOY_DIR = Path(__file__).resolve().parent
ENV_PATH = DEPLOY_DIR / ".env"

PUBKEY_RE = re.compile(
    r"^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(?:256|384|521))\s+\S+(?:\s+.*)?$",
)


def load_env(path: Path = ENV_PATH) -> dict[str, str]:
    values: dict[str, str] = {}
    if not path.exists():
        return values

    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        values[key.strip()] = value.strip().strip("'").strip('"')

    return values


def require(values: dict[str, str], key: str) -> str:
    value = values.get(key, "").strip()
    if not value:
        raise SystemExit(f"Set {key} in deploy/.env")
    return value


def optional(values: dict[str, str], key: str, default: str = "") -> str:
    return values.get(key, default).strip() or default


def sha512_crypt(plain: str) -> str:
    return subprocess.check_output(
        ["openssl", "passwd", "-6", plain],
        text=True,
    ).strip()


def require_pubkey(value: str) -> str:
    key = value.strip()
    if not PUBKEY_RE.match(key):
        raise SystemExit("DEPLOY_USER_PUB_KEY is not a supported OpenSSH public key")
    return key
