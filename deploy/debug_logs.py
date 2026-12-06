"""Read Caddy and app logs with sudo."""

from pyinfra.operations import server

server.shell(
    name="Dump logs to tmp",
    commands=[
        "journalctl -u caddy --since '3 hours ago' --no-pager -n 200 > /tmp/prodlenka-caddy.log",
        "journalctl -u prodlenka --since '3 hours ago' --no-pager -n 200 > /tmp/prodlenka-app.log",
        "ufw status verbose > /tmp/prodlenka-ufw.log",
        "chmod 644 /tmp/prodlenka-caddy.log /tmp/prodlenka-app.log /tmp/prodlenka-ufw.log",
    ],
    _sudo=True,
)
