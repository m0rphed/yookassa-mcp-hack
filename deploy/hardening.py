"""Primary Debian hardening: deploy user, UFW, SSH, fail2ban."""

from pyinfra import host
from pyinfra.operations import apt, files, python, server, systemd

SSH_NEW_PORT = int(host.data.get("ssh_new_port", 2222))
SSH_TRANSITION_PORT = host.data.get("ssh_transition_port")
DEPLOY_USER = host.data.get("deploy_user", "prodlenka")
DEPLOY_PUBKEY = str(host.data.get("deploy_user_pub_key", "")).strip()
PASSWORD_DEPLOY_USER = host.data.get("deploy_user_password") or None
PASSWORD_ROOT = host.data.get("root_password") or None
BOOTSTRAP_REQUIRES_SUDO = host.data.get("ssh_user", "root") != "root"

if not DEPLOY_PUBKEY:
    raise SystemExit("Set DEPLOY_USER_PUB_KEY in deploy/.env before hardening")

tcp_ports = list(host.data.get("allowed_tcp_ports", []))
udp_ports = list(host.data.get("allowed_udp_ports", []))
both_ports = list(host.data.get("allowed_both_ports", []))
if SSH_NEW_PORT not in tcp_ports:
    tcp_ports.append(SSH_NEW_PORT)
if (
    isinstance(SSH_TRANSITION_PORT, int)
    and SSH_TRANSITION_PORT not in tcp_ports
    and SSH_TRANSITION_PORT not in both_ports
):
    tcp_ports.append(SSH_TRANSITION_PORT)

ssh_ports = str(SSH_NEW_PORT)
ssh_additional_ports = []
if isinstance(SSH_TRANSITION_PORT, int) and SSH_TRANSITION_PORT != SSH_NEW_PORT:
    ssh_additional_ports.append(SSH_TRANSITION_PORT)
    ssh_ports = f"{SSH_NEW_PORT},{SSH_TRANSITION_PORT}"

apt.update(name="Update apt cache", _sudo=BOOTSTRAP_REQUIRES_SUDO)
apt.packages(
    name="Install sudo",
    packages=["sudo"],
    _sudo=BOOTSTRAP_REQUIRES_SUDO,
)

server.group(name=f"Create group {DEPLOY_USER}", group=DEPLOY_USER, _sudo=True)
server.user(
    name=f"Create user {DEPLOY_USER}",
    user=DEPLOY_USER,
    group=DEPLOY_USER,
    groups=["sudo"],
    shell="/bin/bash",
    home=f"/home/{DEPLOY_USER}",
    create_home=True,
    public_keys=[DEPLOY_PUBKEY],
    password=PASSWORD_DEPLOY_USER,
    _sudo=True,
)
files.directory(
    name="Prepare deploy .ssh",
    path=f"/home/{DEPLOY_USER}/.ssh",
    user=DEPLOY_USER,
    group=DEPLOY_USER,
    mode="700",
    _sudo=True,
)

if PASSWORD_ROOT:
    server.shell(
        name="Set root password hash",
        commands=[f"echo 'root:{PASSWORD_ROOT}' | chpasswd -e"],
        _sudo=True,
    )

apt.packages(
    name="Install base tools, UFW and fail2ban",
    packages=["curl", "wget", "jq", "ca-certificates", "ufw", "fail2ban"],
    _sudo=True,
)

server.shell(
    name="Reset UFW to deny incoming",
    commands=[
        "ufw --force reset",
        "ufw default deny incoming",
        "ufw default allow outgoing",
    ],
    _sudo=True,
)

for port in tcp_ports:
    server.shell(
        name=f"UFW allow TCP {port}",
        commands=[f"ufw allow {port}/tcp"],
        _sudo=True,
    )

for port in udp_ports:
    server.shell(
        name=f"UFW allow UDP {port}",
        commands=[f"ufw allow {port}/udp"],
        _sudo=True,
    )

for port in both_ports:
    server.shell(
        name=f"UFW allow TCP+UDP {port}",
        commands=[f"ufw allow {port}"],
        _sudo=True,
    )

server.shell(name="Enable UFW", commands=["ufw --force enable"], _sudo=True)

files.template(
    name="Write sshd_config",
    src="templates/sshd_config.j2",
    dest="/etc/ssh/sshd_config",
    mode="644",
    user="root",
    group="root",
    ssh_new_port=SSH_NEW_PORT,
    ssh_additional_ports=ssh_additional_ports,
    deploy_user=DEPLOY_USER,
    _sudo=True,
)
server.shell(name="Validate sshd_config", commands=["sshd -t"], _sudo=True)
systemd.service(
    name="Restart ssh",
    service="ssh",
    running=True,
    restarted=True,
    enabled=True,
    _sudo=True,
)

files.template(
    name="Write fail2ban jail.local",
    src="templates/fail2ban_jail.local.j2",
    dest="/etc/fail2ban/jail.local",
    mode="644",
    user="root",
    group="root",
    trusted_ip=host.data.get("trusted_ip", "127.0.0.1"),
    ssh_ports=ssh_ports,
    _sudo=True,
)
systemd.service(
    name="Enable fail2ban",
    service="fail2ban",
    running=True,
    restarted=True,
    enabled=True,
    _sudo=True,
)

for key, value in {
    "net.ipv4.conf.all.rp_filter": 2,
    "net.ipv4.conf.default.rp_filter": 2,
    "net.ipv4.conf.all.accept_redirects": 0,
    "net.ipv6.conf.all.accept_redirects": 0,
    "net.ipv4.tcp_syncookies": 1,
    "net.ipv4.conf.all.accept_source_route": 0,
    "net.ipv6.conf.all.accept_source_route": 0,
}.items():
    server.sysctl(name=f"sysctl {key}", key=key, value=value, persist=True, _sudo=True)


def print_summary(state, host):
    hostname = host.data.get("ssh_hostname") or host.name
    print()
    print("Hardening done.")
    print(
        f"Next SSH: ssh -p {SSH_NEW_PORT} {DEPLOY_USER}@{hostname}"
    )
    print("Update deploy/.env SSH_USER/SSH_PORT/SSH_KEY, then run caddy.")
    print()


python.call(name="Print summary", function=print_summary)
