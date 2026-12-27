#!/usr/bin/env bash
# Runs the phone tests on the started Android emulator or iPhone simulator: mobile/run-tests.sh android|ios
# TEST_USER_1_PASSWORD is needed for everything after the welcome screen.
set -euo pipefail
platform=$1
tests=$(cd "$(dirname "$0")/tests" && pwd)
mkdir -p mobile-pictures
cd mobile-pictures
export MAESTRO_CLI_NO_ANALYTICS=1 MAESTRO_CLI_ANALYSIS_NOTIFICATION_DISABLED=true MAESTRO_DRIVER_STARTUP_TIMEOUT=240000

# Its log repeats what was typed, so the log goes to a place that is never uploaded.
run() {
  echo "== $1"
  maestro test --debug-output "${RUNNER_TEMP:-/tmp}/maestro" --flatten-debug-output \
    -e EMAIL=alprax.test1@guardentra.com -e PASSWORD="${TEST_USER_1_PASSWORD:-}" "$tests/$1.yaml"
}

run 1-welcome
if [ -z "${TEST_USER_1_PASSWORD:-}" ]; then
  echo "::notice::TEST_USER_1_PASSWORD is not set, so signing in was not tested"
  exit 0
fi
run 2-sign-in
if [ "$platform" = android ]; then
  adb shell locksettings set-pin 1234
  run 3-unlock
else
  xcrun simctl spawn booted notifyutil -s com.apple.BiometricKit.enrollmentChanged 1
  xcrun simctl spawn booted notifyutil -p com.apple.BiometricKit.enrollmentChanged
  while sleep 4; do xcrun simctl spawn booted notifyutil -p com.apple.BiometricKit_Sim.pearl.match; done &
  answers=$!
  trap 'kill $answers' EXIT
  run 3-unlock
fi
run 4-sign-out
