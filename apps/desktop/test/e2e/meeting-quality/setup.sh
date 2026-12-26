#!/usr/bin/env bash
# A Linux machine for test/e2e/meeting-quality: every person (a, b, …) gets a line of their own (a network namespace on a
# shared switch), a camera (v4l2loopback) and a sound server with one microphone and one speaker. Nothing of it is real.
#   setup.sh <work folder> a b
# With MEET_LINK set the lines also lead to the internet, for a product whose server stands there.
# Needs sudo, and the packages the workflow meeting-quality.yml installs. Changes the machine: for CI or a throwaway one.
set -euo pipefail
work=$1; shift
mkdir -p "$work"
for module in sch_netem sch_tbf sch_plug veth bridge; do sudo modprobe "$module"; done

numbers=(); labels=(); caps=(); at=10
for person in "$@"; do numbers+=("$at"); labels+=("Camera ${person^^}"); caps+=(1); at=$((at + 1)); done
join() { local IFS=,; echo "$*"; }
sudo modprobe v4l2loopback devices=$# video_nr="$(join "${numbers[@]}")" card_label="$(join "${labels[@]}")" exclusive_caps="$(join "${caps[@]}")"
sudo udevadm settle # udev sets a new camera's rights itself, now and then after the chmod below: then it could not be opened
for number in "${numbers[@]}"; do sudo chmod 666 "/dev/video$number"; done

# Mount points in here stay out of the machine's own.
sudo mkdir -p /run/meet; mountpoint -q /run/meet || { sudo mount --bind /run/meet /run/meet; sudo mount --make-private /run/meet; }
sudo ip link add meet0 type bridge; sudo ip addr add 10.77.0.254/24 dev meet0; sudo ip link set meet0 up
sudo sysctl -qw net.bridge.bridge-nf-call-iptables=0 2>/dev/null || true # Docker's firewall would drop what passes the switch

if [ -n "${MEET_LINK:-}" ]; then
  sudo sysctl -qw net.ipv4.ip_forward=1
  sudo iptables -t nat -A POSTROUTING -s 10.77.0.0/24 ! -o meet0 -j MASQUERADE
  sudo iptables -I FORWARD -i meet0 -j ACCEPT; sudo iptables -I FORWARD -o meet0 -j ACCEPT
fi

# nsenter that needs no root: a browser started through it keeps its user and the pipes Playwright talks over.
cp "$(command -v nsenter)" "$work/enter"; sudo setcap cap_sys_admin,cap_sys_chroot+ep "$work/enter"

at=0
for person in "$@"; do
  sudo ip netns add "$person"
  sudo ip link add "$person-out" netns "$person" type veth peer name "$person-line"
  sudo ip link set "$person-line" master meet0 up
  sudo ip netns exec "$person" ip link set lo up
  sudo ip netns exec "$person" ip addr add "10.77.0.$((at + 1))/24" dev "$person-out"
  sudo ip netns exec "$person" ip link set "$person-out" up
  # large packets built by the sender would pass the line as one: loss and rate count real packets
  sudo ip netns exec "$person" ethtool -K "$person-out" tso off gso off gro off >/dev/null
  sudo ethtool -K "$person-line" tso off gso off gro off >/dev/null

  # its own view of /dev: only its own camera
  sudo touch "/run/meet/$person"; sudo unshare --mount="/run/meet/$person" true
  for number in "${numbers[@]}"; do
    [ "$number" = "${numbers[$at]}" ] || sudo nsenter --mount="/run/meet/$person" mount --bind /dev/null "/dev/video$number"
  done
  ln -sfn "/dev/video${numbers[$at]}" "$work/camera-$person"

  # its own sound server: what is played into "voice" is the microphone, what the browser plays is in speaker.monitor
  sound="$work/sound-$person"; mkdir -p -m 700 "$sound"
  env -u DBUS_SESSION_BUS_ADDRESS HOME="$sound" XDG_RUNTIME_DIR="$sound" PULSE_RUNTIME_PATH="$sound" PULSE_STATE_PATH="$sound" \
    nohup pulseaudio -n --daemonize=no --exit-idle-time=-1 --use-pid-file=no --disable-shm=yes --log-target=stderr \
    -L "module-native-protocol-unix socket=$sound/native auth-anonymous=1" \
    -L "module-null-sink sink_name=speaker rate=48000 channels=2 sink_properties=device.description=Speaker" \
    -L "module-null-sink sink_name=voice rate=48000 channels=2 sink_properties=device.description=Voice" \
    -L "module-remap-source master=voice.monitor source_name=microphone source_properties=device.description=Microphone" \
    > "$sound/log.txt" 2>&1 &
  export PULSE_SERVER="unix:$sound/native"
  for _ in $(seq 50); do pactl info >/dev/null 2>&1 && break; sleep 0.1; done
  { pactl set-default-sink speaker && pactl set-default-source microphone; } || { cat "$sound/log.txt"; exit 1; }

  if [ -n "${MEET_LINK:-}" ]; then
    sudo ip netns exec "$person" ip route add default via 10.77.0.254
    printf 'nameserver 1.1.1.1\nnameserver 8.8.8.8\n' > "$work/names"
    sudo nsenter --mount="/run/meet/$person" mount --bind "$work/names" "$(readlink -f /etc/resolv.conf)" # the machine's own answers on its loopback only
  fi

  cat > "$work/chrome-$person" <<EOF
#!/usr/bin/env bash
export PULSE_SERVER=unix:$sound/native
exec "$work/enter" --net=/run/netns/$person --mount=/run/meet/$person \${MEET_CHROME:-/opt/google/chrome/chrome} "\$@"
EOF
  chmod +x "$work/chrome-$person"
  at=$((at + 1))
done
echo "ready: $* in $work"
