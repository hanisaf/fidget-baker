#!/bin/sh
cd "$(dirname "$0")" || exit 1

echo "Step 1 of 2: building"
if ! npm run build; then
  echo "Build failed. Nothing was deployed."
  exit 1
fi

echo "Step 2 of 2: deploying"
if ! firebase deploy --only hosting; then
  echo "Deploy failed."
  exit 1
fi
