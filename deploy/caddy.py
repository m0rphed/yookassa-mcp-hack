"""
Install Caddy with automatic TLS for the prodlenka host.
"""

from pyinfra import host
from pyinfra.operations import apt, files, server, systemd

DOMAIN = host.data.get("domain", "prodlenka.m0rph.dev")
APP_PORT = int(host.data.get("app_port", 3000))

apt.packages(
    name="Install Caddy repo dependencies",
    packages=["debian-keyring", "debian-archive-keyring", "apt-transport-https", "curl", "gpg"],
    _sudo=True,
)
files.directory(
    name="Ensure keyrings directory",
    path="/usr/share/keyrings",
    _sudo=True,
)
files.download(
    name="Download Caddy GPG key",
    src="https://dl.cloudsmith.io/public/caddy/stable/gpg.key",
    dest="/tmp/caddy-stable.gpg.key",
)
server.shell(
    name="Install Caddy GPG keyring",
    commands=[
        "gpg --batch --yes --no-tty --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg /tmp/caddy-stable.gpg.key",
        "chmod 644 /usr/share/keyrings/caddy-stable-archive-keyring.gpg",
    ],
    _sudo=True,
)
files.download(
    name="Write Caddy apt list",
    src="https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt",
    dest="/etc/apt/sources.list.d/caddy-stable.list",
    _sudo=True,
)
apt.update(name="Update apt after adding Caddy repo", _sudo=True)
apt.packages(name="Install Caddy", packages=["caddy"], _sudo=True)

files.template(
    name="Write Caddyfile",
    src="templates/Caddyfile.j2",
    dest="/etc/caddy/Caddyfile",
    mode="644",
    user="root",
    group="root",
    domain=DOMAIN,
    app_port=APP_PORT,
    _sudo=True,
)
server.shell(name="Validate Caddyfile", commands=["caddy validate --config /etc/caddy/Caddyfile"], _sudo=True)
systemd.service(
    name="Enable Caddy",
    service="caddy",
    running=True,
    restarted=True,
    enabled=True,
    _sudo=True,
)
