#!/usr/bin/env bash
# Install and run the local hybrid payment demo on a Linux VPS.
set -euo pipefail

app_commit=6757553e080a5a8ba6dae4f93b49ed5707486e07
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
mkdir -p -- "$root"
root=$(cd -- "$root" && pwd -P)
exec 9>"$root/.install.lock"
flock -w 90 9
tmp=$(mktemp -d -- "$root/.install.XXXXXXXX")
trap 'rm -rf -- "$tmp"' EXIT
app="$root/app-$app_commit"
base_url="https://raw.githubusercontent.com/Rezamoradifar/ML-DSA-44/$app_commit"

cat > "$tmp/checksums" <<'SUMS'
1218b0738c6e146ea82637ff292d13e999bdd1e58a612ec6b0d021d3276d823d  README.md
b269f94acaf6dfd23db02f127d53567022be4378174a9a936060e2d2f8313338  demo.mjs
88028d9e0cc0364ebde2a2d11761169cba5996911f392707163a12d670cd3494  payments.mjs
3a91130be53bb5bef255c2f7a8ef6b361a46d9d23e14f9db8c50f92e906565b8  payments.test.mjs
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
  mkdir -p -- "$candidate/vendor"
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
if ! compatible "$node_bin"; then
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
printf 'INSTALL OK\nRun again: %q\n' "$root/run-demo"
