"""
Install Node 26 and the Prodlenka Hono app.
"""

from env_loader import DEPLOY_DIR, load_env, optional
from pyinfra import host
from pyinfra.operations import apt, files, server, systemd

PROJECT_DIR = DEPLOY_DIR.parent
DEPLOY_USER = host.data.get("deploy_user", "prodlenka")
APP_DIR = host.data.get("app_dir", f"/opt/{DEPLOY_USER}")
APP_PORT = int(host.data.get("app_port", 3000))
APP_PUBLIC_URL = host.data.get("app_public_url", "https://prodlenka.m0rph.dev")
LOCAL_DIST = PROJECT_DIR / "dist"
PROJECT_ENV = load_env(PROJECT_DIR / ".env")

if not LOCAL_DIST.exists():
    raise SystemExit("Build the app first: npm run build")

apt.packages(
    name="Install NodeSource dependencies",
    packages=["ca-certificates", "curl", "gnupg"],
    _sudo=True,
)
files.directory(
    name="Ensure keyrings directory",
    path="/usr/share/keyrings",
    _sudo=True,
)
files.download(
    name="Download NodeSource GPG key",
    src="https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key",
    dest="/tmp/nodesource-repo.gpg.key",
)
server.shell(
    name="Install NodeSource GPG keyring",
    commands=[
        "gpg --batch --yes --no-tty --dearmor -o /usr/share/keyrings/nodesource.gpg /tmp/nodesource-repo.gpg.key",
        "chmod 644 /usr/share/keyrings/nodesource.gpg",
    ],
    _sudo=True,
)
files.put(
    name="Write NodeSource apt list",
    src="files/nodesource.list",
    dest="/etc/apt/sources.list.d/nodesource.list",
    mode="644",
    user="root",
    group="root",
    _sudo=True,
)
apt.update(name="Update apt after adding NodeSource", _sudo=True)
apt.packages(name="Install Node.js 26", packages=["nodejs"], _sudo=True)

files.directory(
    name="Create app directory",
    path=APP_DIR,
    user=DEPLOY_USER,
    group=DEPLOY_USER,
    mode="755",
    _sudo=True,
)
files.put(
    name="Upload package.json",
    src=str(PROJECT_DIR / "package.json"),
    dest=f"{APP_DIR}/package.json",
    user=DEPLOY_USER,
    group=DEPLOY_USER,
    mode="644",
    _sudo=True,
)
files.put(
    name="Upload package-lock.json",
    src=str(PROJECT_DIR / "package-lock.json"),
    dest=f"{APP_DIR}/package-lock.json",
    user=DEPLOY_USER,
    group=DEPLOY_USER,
    mode="644",
    _sudo=True,
)
files.sync(
    name="Sync dist",
    src=str(PROJECT_DIR / "dist"),
    dest=f"{APP_DIR}/dist",
    user=DEPLOY_USER,
    group=DEPLOY_USER,
    delete=True,
    _sudo=True,
)

files.template(
    name="Write app environment",
    src="templates/prodlenka.env.j2",
    dest="/etc/prodlenka.env",
    mode="640",
    user="root",
    group=DEPLOY_USER,
    app_port=APP_PORT,
    app_public_url=APP_PUBLIC_URL,
    yookassa_shop_id=optional(PROJECT_ENV, "YOOKASSA_SHOP_ID"),
    yookassa_secret_key=optional(PROJECT_ENV, "YOOKASSA_SECRET_KEY"),
    yookassa_api_base_url=optional(
        PROJECT_ENV,
        "YOOKASSA_API_BASE_URL",
        "https://api.yookassa.ru/v3",
    ),
    yookassa_mcp_token=optional(PROJECT_ENV, "YOOKASSA_MCP_TOKEN"),
    yookassa_mcp_url=optional(
        PROJECT_ENV, "YOOKASSA_MCP_URL", "https://mcp.yookassa.ru"
    ),
    openrouter_api_key=optional(PROJECT_ENV, "OPENROUTER_API_KEY"),
    openrouter_model=optional(PROJECT_ENV, "OPENROUTER_MODEL", "openai/gpt-4o"),
    demo_fail_payment_method_id=optional(PROJECT_ENV, "DEMO_FAIL_PAYMENT_METHOD_ID"),
    _sudo=True,
)
server.shell(
    name="Install production npm dependencies",
    commands=["npm ci --omit=dev"],
    _sudo=True,
    _sudo_user=DEPLOY_USER,
    _chdir=APP_DIR,
)

files.template(
    name="Write systemd unit",
    src="templates/prodlenka.service.j2",
    dest="/etc/systemd/system/prodlenka.service",
    mode="644",
    user="root",
    group="root",
    deploy_user=DEPLOY_USER,
    app_dir=APP_DIR,
    _sudo=True,
)
systemd.service(
    name="Enable prodlenka app",
    service="prodlenka",
    running=True,
    restarted=True,
    enabled=True,
    daemon_reload=True,
    _sudo=True,
)
