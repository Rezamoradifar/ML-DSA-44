#!/usr/bin/env bash
# Install and run the local hybrid payment demo on a Linux VPS.
set -euo pipefail

web=0
case "$#:${1:-}" in
  0:) ;;
  1:--web) web=1 ;;
  *) echo 'Usage: install-linux.sh [--web]' >&2; exit 2 ;;
esac
app_commit=6071931da8c7d10b34f6be3082cd65ed25ed85e8
node_version=v24.22.3
if [[ $(uname -s) != Linux ]]; then
  echo 'This installer requires Linux.' >&2
  exit 1
fi

if (( EUID == 0 )); then
  default_root=/opt/ml-dsa-44
else
  default_root="${HOME}/.local/share/ml-dsa-44"
fi
root=${ML_DSA_INSTALL_DIR:-$default_root}
if (( web )); then
  if (( EUID != 0 )) || [[ $root != /opt/ml-dsa-44 || ! -d /run/systemd/system ]]; then
    echo 'Web mode requires root on a running systemd host with /opt/ml-dsa-44 as the install directory.' >&2
    exit 1
  fi
  umask 022
  install -d -m 755 -- "$root"
else
  mkdir -p -- "$root"
fi
root=$(cd -- "$root" && pwd -P)
exec 9>"$root/.install.lock"
flock -w 90 9
tmp=$(mktemp -d -- "$root/.install.XXXXXXXX")
trap 'rm -rf -- "$tmp"' EXIT
app="$root/app-$app_commit"
base_url="https://raw.githubusercontent.com/Rezamoradifar/ML-DSA-44/$app_commit"

cat > "$tmp/checksums" <<'SUMS'
fae500db4d7fb98de4dd1b4d7d9f22df533ef57ac6c7fc381f73f383a5c1d33d  README.md
691dfb28c8cae7a42420352694352c2fb2bb63f043d07054168bd3cf92c172e9  demo.mjs
88028d9e0cc0364ebde2a2d11761169cba5996911f392707163a12d670cd3494  payments.mjs
3a91130be53bb5bef255c2f7a8ef6b361a46d9d23e14f9db8c50f92e906565b8  payments.test.mjs
05e508b047c1fd792998729be21e3148bca0751b99fbeec77865e77562b4b62d  sample-payment.mjs
fbe7e721cf22d5f345fe8437f99d9c57baceed57737376d748f82efc7dda47d5  server.mjs
eb3fd9292f8c7a336242a2a5b32c25a4cdc8258a0d8b707ea963e1319a7693bd  web.html
44e158eab7a305420b17adaee9fc47a909bf753d55dc5d1089f6b333528ce1bf  scripts/ml-dsa-44-web.service
394c2e6e5552e5dba202bee6390b9d6aa2754d657f5b9869e83b3d265a315501  vendor/LICENSE-noble.txt
5a9283de6d68c861617fa3418e9f18408330d74eaf96d8a7ef1b1961145689a5  vendor/noble-secp256k1.ts
SUMS

download() {
  curl --proto '=https' --proto-redir '=https' --fail --silent --show-error \
    --location --retry 3 --connect-timeout 15 --max-time 300 --output "$2" "$1"
}

candidate=$app
if [[ ! -e $app ]]; then
  candidate="$tmp/app"
  mkdir -p -- "$candidate/vendor" "$candidate/scripts"
  while read -r digest file; do
    download "$base_url/$file" "$candidate/$file"
  done < "$tmp/checksums"
fi
(cd -- "$candidate" && sha256sum --strict -c "$tmp/checksums")

compatible() {
  [[ -x $1 ]] && "$1" -e '
    if (Number(process.versions.node.split(".")[0]) < 24) process.exit(1);
    require("node:crypto").generateKeyPairSync("ml-dsa-44");
  ' >/dev/null 2>&1
}

runtime="$root/node-$node_version"
node_bin=$(type -P node || true)
if (( web )) || ! compatible "$node_bin"; then
  if ! compatible "$runtime"; then
    case "$(uname -m)" in
      x86_64) arch=x64; sum=4f2b175a6d53a5c617a80dba2676238a0688cef28c6da4eba35c7d844e66fcfb ;;
      aarch64|arm64) arch=arm64; sum=6e51a2ada00f0011cc266f65d98922b403d7ad88f809ca2aa615a5fe1ce6e86c ;;
      *) echo 'Install a compatible Node.js runtime for this CPU and rerun.' >&2; exit 1 ;;
    esac
    package="node-$node_version-linux-$arch"
    download "https://nodejs.org/dist/$node_version/$package.tar.xz" "$tmp/node.tar.xz"
    printf '%s  %s\n' "$sum" "$tmp/node.tar.xz" | sha256sum --strict -c -
    tar -xJOf "$tmp/node.tar.xz" "$package/bin/node" > "$tmp/node"
    chmod 755 "$tmp/node"
    if ! compatible "$tmp/node"; then
      echo 'The downloaded Node.js binary cannot run on this OS. Install a compatible Node.js runtime and rerun.' >&2
      exit 1
    fi
    mv -T -- "$tmp/node" "$runtime"
  fi
  node_bin=$runtime
fi

"$node_bin" --test "$candidate/payments.test.mjs"
"$node_bin" "$candidate/demo.mjs"
if [[ $candidate != "$app" ]]; then mv -T -- "$candidate" "$app"; fi
# Use a dedicated launcher so other applications keep their own Node runtime.
printf '#!/usr/bin/env bash\nexec %q %q\n' "$node_bin" "$app/demo.mjs" > "$tmp/run-demo"
chmod 755 "$tmp/run-demo"
mv -T -- "$tmp/run-demo" "$root/run-demo"
if (( web )); then
  # A previous CLI installation may have used a private umask.
  chmod a+rx -- "$app" "$app/vendor" "$app/scripts" "$runtime"
  while read -r digest file; do chmod a+r -- "$app/$file"; done < "$tmp/checksums"
  unit=ml-dsa-44-web.service
  unit_path=/etc/systemd/system/$unit
  fragment=$(systemctl show "$unit" -p FragmentPath --value 2>/dev/null || true)
  if [[ -n $fragment && $fragment != "$unit_path" ]] ||
     { [[ -e $unit_path || -L $unit_path ]] && ! cmp -s -- "$app/scripts/$unit" "$unit_path"; }; then
    echo "An existing, different $unit requires operator review." >&2
    exit 1
  fi
  if ! systemctl is-active --quiet "$unit"; then
    # Probe the same IPv4 wildcard binding used by the service.
    "$node_bin" -e '
      const server = require("node:net").createServer();
      server.on("error", err => {
        console.error("Cannot listen on TCP port 3003:", err.message);
        process.exitCode = 1;
      });
      server.listen(3003, "0.0.0.0", () => server.close());
    '
  fi

  link="$root/web-current"
  previous=
  if [[ -L $link ]]; then
    previous=$(readlink "$link")
  elif [[ -e $link ]]; then
    echo "$link already exists and is not a release link." >&2
    exit 1
  fi
  had_unit=0
  was_active=0
  [[ ! -e $unit_path ]] || had_unit=1
  if systemctl is-active --quiet "$unit"; then was_active=1; fi
  ln -s -- "$app" "$tmp/web-current"
  mv -Tf -- "$tmp/web-current" "$link"
  if (( ! had_unit )); then install -m 644 -- "$app/scripts/$unit" "$unit_path"; fi
  systemctl daemon-reload

  healthy=0
  if systemctl restart "$unit"; then
    for attempt in {1..20}; do
      if systemctl is-active --quiet "$unit" &&
         [[ $(curl --noproxy '*' -fsS --max-time 2 http://127.0.0.1:3003/healthz 2>/dev/null) == '{"service":"ml-dsa-44-web","ok":true}' ]]; then
        healthy=1
        break
      fi
      sleep 0.5
    done
  fi
  if (( ! healthy )); then
    journalctl -u "$unit" -n 15 --no-pager >&2 || true
    systemctl stop "$unit" || true
    if [[ -n $previous ]]; then
      ln -s -- "$previous" "$tmp/restore-link"
      mv -Tf -- "$tmp/restore-link" "$link"
    else
      rm -f -- "$link"
    fi
    if (( ! had_unit )); then rm -f -- "$unit_path"; systemctl daemon-reload; fi
    if (( was_active )); then systemctl start "$unit"; fi
    echo 'Web service failed its local health check.' >&2
    exit 1
  fi
  systemctl enable "$unit"
  if command -v ufw >/dev/null; then
    ufw_state=$(LC_ALL=C ufw status)
    if [[ $ufw_state == 'Status: active'* ]]; then ufw allow 3003/tcp; fi
  fi
  echo 'WEB OK: listening on TCP 3003'
fi
printf 'INSTALL OK\nRun again: %q\n' "$root/run-demo"
