#!/usr/bin/env bash
# Requires JDK 17, Android SDK, ffmpeg and clang. Only uses synthetic streams and loopback.
set -euo pipefail
cd "$(dirname "$0")/.."
bash scripts/native-harness/run.sh
node scripts/native-harness/reanimated-mounted-props.mjs
node scripts/native-harness/reanimated-pending-props.mjs
bash scripts/native-harness/menu-morph/run.sh
bash scripts/wifi-transfer-harness/run.sh
