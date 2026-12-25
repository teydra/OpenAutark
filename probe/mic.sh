# THROWAWAY, runs on the emulator as root: says when the phone's microphone device is really open, by the files its sound service holds.
id | cut -c1-40; ls -l /dev/snd /proc/asound 2>&1 | head -40
P=''
for p in $(ps -A -o PID,NAME | grep -iE 'audio' | while read a b; do echo $a; done); do echo "sound service $p $(cat /proc/$p/cmdline | tr '\0' ' ')"; P="$P /proc/$p/fd"; done
last=x
while :; do
  # a capture device's name ends in c: pcmC0D0c
  case "$(ls -l $P 2>/dev/null)" in *pcmC[0-9]D[0-9]c*) is=OPEN;; *) is=SHUT;; esac
  [ $is = $last ] || { echo "$(date +%s.%N) $is"; last=$is; }
  sleep 0.01
done
