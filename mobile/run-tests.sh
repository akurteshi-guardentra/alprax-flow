#!/usr/bin/env bash
# Runs the phone tests on the started Android emulator or iPhone simulator: mobile/run-tests.sh android|ios
# TEST_USER_1_PASSWORD is needed for everything after the welcome screen.
set -euo pipefail
platform=$1
tests=$(cd "$(dirname "$0")/tests" && pwd)
mkdir -p mobile-pictures
pictures=$(cd mobile-pictures && pwd)
export MAESTRO_CLI_NO_ANALYTICS=1 MAESTRO_CLI_ANALYSIS_NOTIFICATION_DISABLED=true MAESTRO_DRIVER_STARTUP_TIMEOUT=240000

# Its log repeats what was typed, so only the pictures leave the place it writes to.
run() {
  echo "== $1"
  local out="${RUNNER_TEMP:-/tmp}/maestro-$1" result=0
  maestro test --test-output-dir "$out" --debug-output "$out" --flatten-debug-output \
    -e EMAIL=alprax.test1@guardentra.com -e PASSWORD="${TEST_USER_1_PASSWORD:-}" \
    -e PAYEE=alprax.test2@guardentra.com "$tests/$1.yaml" || result=$?
  find "$out" -name '*.png' | while read -r picture; do
    name=$(basename "$picture")
    case $name in [0-9]-*) ;; *) name="$1-$name" ;; esac
    cp "$picture" "$pictures/$name"
  done
  if [ $result != 0 ]; then
    # The app's own log isn't shown: it holds the sign-in.
    echo "== Words on the screen when it failed"
    maestro hierarchy 2>/dev/null | grep -oE '"(text|accessibilityText|hintText)" *: *"[^"]+"' | sort -u || true
    ls -l "$pictures"
    if [ "$platform" = android ]; then timeout 30 node "$tests/../page-state.mjs" || true; fi
  fi
  return $result
}

# The code goes into Android's own window, so it is typed like on a keyboard, once the named picture is taken.
# The test tool stays connected meanwhile, like a screen reader: one that comes later can find an empty page.
run_with_code() {
  local log="${RUNNER_TEMP:-/tmp}/$1-steps.txt" typing result=0
  : > "$log"
  {
    until grep -q "Take screenshot $2.*COMPLETED" "$log"; do sleep 1; done
    adb shell input text 1234
    adb shell input keyevent KEYCODE_ENTER
  } >/dev/null 2>&1 &
  typing=$!
  run "$1" | tee "$log" || result=$?
  kill "$typing" 2>/dev/null || true
  return $result
}

if [ "$platform" = ios ] && [ -n "${TEST_USER_1_PASSWORD:-}" ]; then
  # Face ID is set up, and recognises the owner once the locked app has been seen.
  xcrun simctl spawn booted notifyutil -s com.apple.BiometricKit.enrollmentChanged 1
  xcrun simctl spawn booted notifyutil -p com.apple.BiometricKit.enrollmentChanged
  log="${RUNNER_TEMP:-/tmp}/iphone-steps.txt"
  : > "$log"
  {
    until grep -q 'Take screenshot 5-locked.*COMPLETED' "$log"; do sleep 1; done
    while sleep 4; do xcrun simctl spawn booted notifyutil -p com.apple.BiometricKit_Sim.pearl.match; done
  } >/dev/null 2>&1 &
  answers=$!
  trap 'kill $answers' EXIT
  run iphone | tee "$log"
  exit 0
fi

# On a busy machine Android's own "System UI isn't responding" can cover the app.
adb shell settings put global hide_error_dialogs 1
run 1-welcome
if [ -z "${TEST_USER_1_PASSWORD:-}" ]; then
  echo "::notice::TEST_USER_1_PASSWORD is not set, so signing in was not tested"
  exit 0
fi
run 2-sign-in
adb shell locksettings set-pin 1234
adb shell settings put secure show_ime_with_hard_keyboard 1

# Unlocks again and again, because the empty page comes only now and then.
if [ -n "${UNLOCKS:-}" ]; then
  log="${RUNNER_TEMP:-/tmp}/unlock-often.txt"
  : > "$log"
  {
    for turn in $(seq "$UNLOCKS"); do
      until [ "$(grep -c 'Take screenshot 5-unlock.*COMPLETED' "$log")" -ge "$turn" ]; do sleep 1; done
      adb shell input text 1234
      adb shell input keyevent KEYCODE_ENTER
    done
  } >/dev/null 2>&1 &
  typing=$!
  # Not the tool's own "repeat": that names its steps only the first time.
  { printf 'appId: com.alprax.app\n---\n'; for _ in $(seq "$UNLOCKS"); do echo '- runFlow: unlock-once.yaml'; done; } > "$tests/unlock-often.yaml"
  run unlock-often | tee "$log" || true
  kill "$typing" 2>/dev/null || true
  adb shell dumpsys webviewupdate | grep -i "current webview" || true
  echo "Unlocked $(grep -c 'Take screenshot 5-unlock.*COMPLETED' "$log") times"
  echo "Read at once: $(grep -c 'Take screenshot read-at-once.*COMPLETED' "$log")"
  echo "Read after leaving and coming back: $(grep -c 'Take screenshot read-after-return.*COMPLETED' "$log")"
  exit 0
fi
run_with_code unlock-and-find 5-unlock

# Sending: the main button stays above the phone's own keyboard, and the phone asks for its owner first.
node "$tests/../page-state.mjs" "Find them" above-keyboard
run send-2-amount
node "$tests/../page-state.mjs" "Continue" above-keyboard
run send-3-ask
# Only when started by hand: payments of two runs at once would get in each other's way.
if [ "${SEND:-}" = yes ]; then run_with_code send-4-pay 8-confirm-again; fi
# Closed and opened again, the app starts on Home, where signing out begins.
run_with_code unlock-and-sign-out 5-unlock
