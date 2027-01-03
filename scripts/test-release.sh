#!/usr/bin/env bash
# Run before signing. No phone, music account, GitHub token or signing credentials required.
set -euo pipefail
cd "$(dirname "$0")/.."
node_modules/.bin/tsc --noEmit
node scripts/i18n-check.mjs
node_modules/.bin/eslint src --quiet
npm test
bash scripts/test-native-release.sh
