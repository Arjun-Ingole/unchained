#!/usr/bin/env bash
# Temporary: runs the tests while printing what the machine is doing.
nproc; free -m; swapon --show; systemctl is-active systemd-oomd earlyoom; uname -r
T=/sys/kernel/tracing
sudo sh -c "echo 'sig==15 || sig==9' > $T/events/signal/signal_generate/filter; echo 1 > $T/events/signal/signal_generate/enable"
sudo cat $T/trace_pipe | sed -u 's/^/SIGNAL /' &
sudo journalctl -f -n 0 -o short-precise | grep --line-buffered -viE 'sudo|audit' | sed -u 's/^/JOURNAL /' &
(while :; do
  echo "SAMPLE $(date +%T) avail=$(awk '/MemAvailable/{print int($2/1024)}' /proc/meminfo) swapfree=$(awk '/SwapFree/{print int($2/1024)}' /proc/meminfo) load=$(cut -d' ' -f1 /proc/loadavg) disk=$(df -m --output=avail / | tail -1) psi=$(awk '/full/{print $2}' /proc/pressure/memory) bun=$(ps -eo rss,comm | awk '$2~/bun/{n++;s+=$1} END{print n"x"int(s/1024)}') top=$(ps -eo rss,pid,comm --sort=-rss | awk 'NR>1&&NR<7{printf "%s:%s:%d ",$3,$2,$1/1024}')"
  sleep 1
done) &
"$@" > /tmp/test.log 2>&1; code=$?
echo "EXIT $code"; grep -E '^ *[0-9]+ (pass|fail|skip)|^Ran|\(fail\)|crashed' /tmp/test.log
sudo dmesg | grep -iE 'oom|out of memory|killed' | tail
exit $code
