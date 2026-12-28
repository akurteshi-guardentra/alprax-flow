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

run 1-welcome
if [ -z "${TEST_USER_1_PASSWORD:-}" ]; then
  echo "::notice::TEST_USER_1_PASSWORD is not set, so signing in was not tested"
  exit 0
fi
run 2-sign-in
adb shell locksettings set-pin 1234
run 3-locked
# The code goes into Android's own window, so it is typed like on a keyboard.
adb shell input text 1234
adb shell input keyevent KEYCODE_ENTER
node "$tests/../page-state.mjs" "Your money"
# After Android's own window the test tool finds an empty page, although it is there. Leaving and coming back helps it.
words() { maestro hierarchy 2>/dev/null | grep -cE '"(text|accessibilityText)" *: *"[^"]+"' || true; }
wake_reader() {
  local before after
  before=$(words)
  echo "Words the test tool reads after unlocking: $before"
  for _ in 1 2 3 4 5; do
    adb shell input keyevent KEYCODE_HOME
    sleep 2
    adb shell am start -n com.alprax.app/.MainActivity
    sleep 5
    after=$(words)
    echo "Words the test tool reads: $before before, $after now"
    if [ "$after" -ge 20 ]; then break; fi
  done
}
wake_reader
run 4-unlocked

# Sending: the main button stays above the phone's own keyboard, and the phone asks for its owner first.
adb shell settings put secure show_ime_with_hard_keyboard 1
run send-1-person
node "$tests/../page-state.mjs" "Find them" above-keyboard
run send-2-amount
node "$tests/../page-state.mjs" "Continue" above-keyboard
run send-3-ask
# Whoever leaves the question sends nothing.
adb shell input keyevent KEYCODE_BACK
node "$tests/../page-state.mjs" "This is test money"
if [ "${SEND:-}" = yes ]; then
  # Only when started by hand: payments of two runs at once would get in each other's way.
  wake_reader
  run send-3-ask
  adb shell input text 1234
  adb shell input keyevent KEYCODE_ENTER
  node "$tests/../page-state.mjs" "Arrived"
  adb shell input keyevent KEYCODE_BACK
fi
# Closed and opened again, the app starts on Home, where signing out begins.
run 3-locked
adb shell input text 1234
adb shell input keyevent KEYCODE_ENTER
node "$tests/../page-state.mjs" "Your money"
wake_reader
run 5-sign-out
