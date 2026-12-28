#!/usr/bin/env bash
# For films only, never for main: the bubble closes by a clock (postDelayed FOLD_MS) that Android's animation speed does not slow, so a
# slowed film would cut the closing off. Here that clock follows the speed; at normal speed it is the same number.
# Run: bash patch.sh <checkout of the app>
set -euo pipefail
file="$1/apps/android/app/src/main/java/com/teydralab/autark/android/phoneuse/TodoButton.java"
sed -i -E '/main\.postDelayed/ s/, BubbleTyping\.(FOLD|GROW)_MS\);/, (long) (BubbleTyping.\1_MS * android.animation.ValueAnimator.getDurationScale()));/' "$file"
echo "closing clocks that follow the animation speed: $(grep -c 'getDurationScale' "$file" || true)"
