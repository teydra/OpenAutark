#!/system/bin/sh
# Throwaway emulator only: trust a throwaway CA (Android 14, conscrypt APEX) and fence all apps in:
# TCP 443 goes to the local feed (10.0.2.2:8443), everything else but loopback is refused. Run as root: sh emu-net.sh <hash>.0
H="$1"
mkdir -p -m 700 /data/local/tmp/ca && cp /apex/com.android.conscrypt/cacerts/* /data/local/tmp/ca/ || exit 1
mount -t tmpfs tmpfs /system/etc/security/cacerts || exit 1
cp /data/local/tmp/ca/* /system/etc/security/cacerts/
cp "/data/local/tmp/$H" /system/etc/security/cacerts/
chown root:root /system/etc/security/cacerts/*
chmod 644 /system/etc/security/cacerts/*
chcon u:object_r:system_file:s0 /system/etc/security/cacerts/*
for Z in $(pidof zygote64) $(pidof zygote); do
  nsenter --mount=/proc/$Z/ns/mnt -- /bin/mount --bind /system/etc/security/cacerts /apex/com.android.conscrypt/cacerts || exit 1
  echo "CA in zygote $Z"
done
mount --bind /system/etc/security/cacerts /apex/com.android.conscrypt/cacerts
ls /apex/com.android.conscrypt/cacerts/"$H"
U=10000-19999
iptables -t nat -A OUTPUT -p tcp --dport 443 -m owner --uid-owner $U ! -d 127.0.0.0/8 -j DNAT --to-destination 10.0.2.2:8443 || exit 1
iptables -I OUTPUT 1 -o lo -j ACCEPT
iptables -I OUTPUT 2 -m owner --uid-owner $U -d 10.0.2.2 -p tcp --dport 8443 -j ACCEPT || exit 1
iptables -I OUTPUT 3 -m owner --uid-owner $U -j REJECT || exit 1
ip6tables -I OUTPUT 1 -o lo -j ACCEPT
ip6tables -I OUTPUT 2 -m owner --uid-owner $U -j REJECT || exit 1
echo NETZ-OK
