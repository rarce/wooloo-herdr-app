# Prints one "key value" per line: host, os, cpu (%), memused/memtotal (bytes),
# diskused/disktotal (bytes), gpu (%), gpumemused/gpumemtotal (bytes), cores, pcores/ecores
# (performance/efficiency, Apple Silicon), gpuname, gpucores. Missing keys = unavailable.
# Runs with sh on the space's machine (macOS or Linux), no root needed. Takes ~1 s (CPU sample).
echo "host $(hostname -s 2>/dev/null || hostname)"
os=$(uname)
echo "os $os"
if [ "$os" = Darwin ]; then
  top -l 2 -n 0 -s 1 2>/dev/null | awk '/CPU usage/ { u = $3; s = $5 } END { sub("%", "", u); sub("%", "", s); if (u != "") print "cpu", u + s }'
  echo "cores $(sysctl -n hw.ncpu)"
  p=$(sysctl -n hw.perflevel0.logicalcpu 2>/dev/null) && e=$(sysctl -n hw.perflevel1.logicalcpu 2>/dev/null) && echo "pcores $p" && echo "ecores $e"
  echo "memtotal $(sysctl -n hw.memsize)"
  vm_stat | awk '
    /page size of/ { ps = $8 }
    /^Pages active/ { a = $3 } /^Pages wired down/ { w = $4 } /occupied by compressor/ { c = $5 }
    END { gsub(/\./, "", a); gsub(/\./, "", w); gsub(/\./, "", c); printf "memused %.0f\n", (a + w + c) * ps }'
  disk=/System/Volumes/Data; [ -d "$disk" ] || disk=/
  df -k "$disk" | awk 'NR == 2 { printf "disktotal %.0f\ndiskused %.0f\n", $2 * 1024, ($2 - $4) * 1024 }'
  gpu=$(ioreg -r -d 1 -w 0 -c IOAccelerator 2>/dev/null)
  echo "$gpu" | grep -o '"Device Utilization %"=[0-9]*' | head -1 | awk -F= '{ print "gpu", $2 }'
  echo "$gpu" | grep -o '"model" = "[^"]*"' | head -1 | awk -F'"' '{ print "gpuname", $4 }'
  echo "$gpu" | grep -o '"gpu-core-count" = [0-9]*' | head -1 | awk '{ print "gpucores", $3 }'
else
  echo "cores $(nproc 2>/dev/null || grep -c ^processor /proc/cpuinfo)"
  # CPU: two /proc/stat samples 1 s apart; busy = everything but idle + iowait.
  a=$(awk '/^cpu /{ print $2+$3+$4+$5+$6+$7+$8+$9, $5+$6 }' /proc/stat); sleep 1
  b=$(awk '/^cpu /{ print $2+$3+$4+$5+$6+$7+$8+$9, $5+$6 }' /proc/stat)
  echo "$a $b" | awk '{ dt = $3 - $1; if (dt > 0) printf "cpu %.1f\n", 100 * (dt - ($4 - $2)) / dt }'
  awk '/^MemTotal:/ { t = $2 } /^MemAvailable:/ { a = $2 } END { printf "memtotal %.0f\nmemused %.0f\n", t * 1024, (t - a) * 1024 }' /proc/meminfo
  df -kP / | awk 'NR == 2 { printf "disktotal %.0f\ndiskused %.0f\n", $2 * 1024, ($2 - $4) * 1024 }'
  if command -v nvidia-smi >/dev/null 2>&1; then
    nvidia-smi --query-gpu=utilization.gpu,memory.used,memory.total,name --format=csv,noheader,nounits 2>/dev/null | head -1 |
      awk -F', *' '{ print "gpu", $1; printf "gpumemused %.0f\ngpumemtotal %.0f\n", $2 * 1048576, $3 * 1048576; print "gpuname", $4 }'
  fi
fi
