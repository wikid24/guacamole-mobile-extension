#!/usr/bin/env bash
set -euo pipefail

JAR_SRC=""
TARGET_CONTAINER=""
TARGET_DIR=""
ALL_DOCKER=false
NO_RESTART=false

usage() {
  cat << 'USAGE'
Usage: deploy-guac-mobile.sh <jar-file-or-url> [options]

Options:
  --container NAME   Deploy to a specific Docker container
  --all-docker       Deploy to all running Guacamole Docker containers on this host
  --dir PATH         Deploy to a specific extensions directory (bare-metal/custom)
  --no-restart       Install the .jar without restarting Guacamole/Tomcat
USAGE
  exit 1
}

[[ $# -lt 1 ]] && usage
JAR_SRC="$1"
shift

while [[ $# -gt 0 ]]; do
  case "$1" in
    --container) TARGET_CONTAINER="${2:-}"; shift 2 ;;
    --all-docker) ALL_DOCKER=true; shift ;;
    --dir) TARGET_DIR="${2:-}"; shift 2 ;;
    --no-restart) NO_RESTART=true; shift ;;
    -h|--help) usage ;;
    *) echo "Unknown option: $1"; usage ;;
  esac
done

WORK_DIR="$(mktemp -d)"
trap 'rm -rf "$WORK_DIR"' EXIT
STAGE_JAR="$WORK_DIR/guac-mobile-ui.jar"

if [[ "$JAR_SRC" =~ ^https?:// ]]; then
  echo "Downloading $JAR_SRC..."
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL "$JAR_SRC" -o "$STAGE_JAR"
  elif command -v wget >/dev/null 2>&1; then
    wget -qO "$STAGE_JAR" "$JAR_SRC"
  else
    echo "Error: curl or wget is required." >&2
    exit 1
  fi
else
  [[ -f "$JAR_SRC" ]] || { echo "Error: file not found: $JAR_SRC" >&2; exit 1; }
  cp "$JAR_SRC" "$STAGE_JAR"
fi

python3 -m zipfile -t "$STAGE_JAR" >/dev/null 2>&1 || {
  echo "Error: $JAR_SRC is not a valid .jar/.zip archive." >&2
  exit 1
}
chmod 644 "$STAGE_JAR"

deploy_to_container() {
  local cname="$1"
  local ext_dir
  ext_dir="$(docker exec "$cname" sh -c '
    if [ -n "${GUACAMOLE_HOME:-}" ]; then echo "${GUACAMOLE_HOME}/extensions"
    elif [ -d "/config/guacamole" ]; then echo "/config/guacamole/extensions"
    else echo "/etc/guacamole/extensions"
    fi
  ')"

  echo "[$cname] Deploying to container path: $ext_dir"
  docker exec "$cname" mkdir -p "$ext_dir"
  docker cp "$STAGE_JAR" "${cname}:${ext_dir}/guac-mobile-ui.jar"

  if [[ "$NO_RESTART" == false ]]; then
    echo "[$cname] Restarting container..."
    docker restart "$cname" >/dev/null
  fi
  echo "[$cname] Done."
}

deploy_to_dir() {
  local dir="$1"
  echo "[host] Deploying to: $dir"
  mkdir -p "$dir"
  cp "$STAGE_JAR" "$dir/guac-mobile-ui.jar"
  chmod 644 "$dir/guac-mobile-ui.jar"

  if [[ "$NO_RESTART" == false ]] && command -v systemctl >/dev/null 2>&1; then
    for svc in tomcat10 tomcat9 tomcat guacamole; do
      if systemctl is-active --quiet "$svc" 2>/dev/null; then
        echo "[host] Restarting systemd service: $svc"
        systemctl restart "$svc"
        break
      fi
    done
  fi
  echo "[host] Done."
}

[[ -n "$TARGET_DIR" ]] && { deploy_to_dir "$TARGET_DIR"; exit 0; }
[[ -n "$TARGET_CONTAINER" ]] && { deploy_to_container "$TARGET_CONTAINER"; exit 0; }

DOCKER_MATCHES=()
if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
  while IFS= read -r line; do
    [[ -z "$line" ]] && continue
    cname="${line%%|*}"
    cimg="${line#*|}"
    if [[ "$cimg" != *guacd* && "$cname" != *guacd* ]] && [[ "$cimg" == *guacamole* || "$cname" == *guacamole* ]]; then
      DOCKER_MATCHES+=("$cname")
    fi
  done < <(docker ps --format '{{.Names}}|{{.Image}}')
fi

if [[ "$ALL_DOCKER" == true ]]; then
  [[ ${#DOCKER_MATCHES[@]} -eq 0 ]] && { echo "No running Guacamole Docker containers found." >&2; exit 1; }
  for c in "${DOCKER_MATCHES[@]}"; do deploy_to_container "$c"; done
  exit 0
fi

if [[ ${#DOCKER_MATCHES[@]} -eq 1 ]]; then
  deploy_to_container "${DOCKER_MATCHES[0]}"
  exit 0
elif [[ ${#DOCKER_MATCHES[@]} -gt 1 ]]; then
  echo "Multiple Guacamole containers found: ${DOCKER_MATCHES[*]}" >&2
  echo "Re-run with --container <name> or --all-docker." >&2
  exit 1
fi

for d in "${GUACAMOLE_HOME:-}/extensions" "/etc/guacamole/extensions" "/var/lib/guacamole/extensions" "/usr/share/tomcat10/.guacamole/extensions" "/usr/share/tomcat9/.guacamole/extensions" "/usr/share/tomcat/.guacamole/extensions"; do
  parent="$(dirname "$d")"
  if [[ -n "$d" && "$d" != "/extensions" && -d "$parent" ]]; then
    deploy_to_dir "$d"
    exit 0
  fi
done

echo "Could not auto-detect Guacamole. Specify --container <name> or --dir <path>." >&2
exit 1
