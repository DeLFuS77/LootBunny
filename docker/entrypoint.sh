#!/bin/sh
# Starts the virtual screen, the VNC server (loopback only) and LootBunny, as the PUID/PGID user.
set -eu
# The browser profiles hold the stores' signed-in sessions: nothing LootBunny writes is for other users.
umask 077

PUID="${PUID:-99}"
PGID="${PGID:-100}"

if [ "$(id -u)" = "0" ]; then
  if ! getent group "$PGID" >/dev/null; then groupadd -g "$PGID" lootbunny; fi
  if ! getent passwd "$PUID" >/dev/null; then
    # Unraid uses 99:100, below the range useradd expects for people: widen it, quietly.
    useradd -K UID_MIN=1 -K UID_MAX=2147483646 -u "$PUID" -g "$PGID" -d /home/lootbunny -m \
      -s /usr/sbin/nologin lootbunny
  fi
  # Not fatal: a read-only or foreign-owned folder is reported clearly by LootBunny itself.
  chown "$PUID:$PGID" "$LOOTBUNNY_CONFIG" 2>/dev/null || true
  RUN_AS="setpriv --reuid=$PUID --regid=$PGID --init-groups"
else
  RUN_AS=""
fi
# Done as the folder's owner: root may lack CAP_FOWNER when capabilities are dropped.
$RUN_AS chmod 700 "$LOOTBUNNY_CONFIG" 2>/dev/null || true

HOME="$(getent passwd "$PUID" | cut -d: -f6 || true)"
[ -n "$HOME" ] || HOME=/tmp
export HOME

rm -f /tmp/.X1-lock /tmp/.X11-unix/X1
$RUN_AS Xvfb :1 -screen 0 1280x800x24 -nolisten tcp -dpi 96 >/dev/null 2>&1 &
i=0
while [ ! -e /tmp/.X11-unix/X1 ] && [ "$i" -lt 50 ]; do i=$((i + 1)); sleep 0.1; done

# Keeps the keyboard focus on the browser window, so its menus stay open under the pointer.
$RUN_AS matchbox-window-manager -use_titlebar no >/dev/null 2>&1 &

# Listens on 127.0.0.1 only; the panel reaches it through its own authenticated bridge.
$RUN_AS x11vnc -display :1 -localhost -rfbport 5900 -forever -shared -nopw -quiet \
  -o /tmp/x11vnc.log >/dev/null 2>&1 &

exec $RUN_AS node /app/apps/server/dist/main.js
