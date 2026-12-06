import os
from pathlib import Path

from env_loader import load_env, optional, require, require_pubkey, sha512_crypt

env = load_env()
ssh_user = optional(env, "SSH_USER", "root")
ssh_key = optional(env, "SSH_KEY")
deploy_user = optional(env, "DEPLOY_USER", "prodlenka")
ssh_new_port = int(optional(env, "SSH_NEW_PORT", "2222"))
transition = optional(env, "SSH_TRANSITION_PORT", "22")
ssh_transition_port = int(transition) if transition else None
root_password = optional(env, "ROOT_PASSWORD")
deploy_password = optional(env, "DEPLOY_USER_PASSWORD")
data = {
    "ssh_hostname": optional(env, "SSH_HOSTNAME", "193.124.36.196"),
    "ssh_user": ssh_user,
    "ssh_port": int(optional(env, "SSH_PORT", "22")),
    "ssh_password": optional(env, "INITIAL_ROOT_PASSWORD") or None,
    "ssh_sudo_password": deploy_password if ssh_user != "root" else None,
    "_sudo_password": deploy_password if ssh_user != "root" else None,
    "ssh_connect_timeout": 20,
    "ssh_strict_host_key_checking": "accept-new",
    "deploy_user": deploy_user,
    "deploy_user_pub_key": require_pubkey(require(env, "DEPLOY_USER_PUB_KEY"))
    if env.get("DEPLOY_USER_PUB_KEY", "").strip()
    else "",
    "root_password": sha512_crypt(root_password) if root_password else "",
    "deploy_user_password": sha512_crypt(deploy_password) if deploy_password else "",
    "trusted_ip": optional(env, "TRUSTED_IP", "127.0.0.1"),
    "ssh_new_port": ssh_new_port,
    "ssh_transition_port": ssh_transition_port,
    "allowed_tcp_ports": [80],
    "allowed_udp_ports": [],
    "allowed_both_ports": [443],
    "domain": optional(env, "DOMAIN", "prodlenka.m0rph.dev"),
    "app_port": int(optional(env, "APP_PORT", "3000")),
    "app_public_url": optional(env, "APP_PUBLIC_URL", "https://prodlenka.m0rph.dev"),
    "app_dir": f"/opt/{deploy_user}",
}

if ssh_key:
    data["ssh_key"] = str(Path(ssh_key).expanduser())
    data["ssh_look_for_keys"] = False
    data["ssh_allow_agent"] = False
elif not data["ssh_password"]:
    data["ssh_look_for_keys"] = True
    data["ssh_allow_agent"] = True

os.environ.setdefault("PYINFRA_STRICT_HOST_KEY_CHECKING", "accept-new")

targets = [
    (data["ssh_hostname"], data),
]
