#!/bin/zsh
# Builds Deadwax.app next to this script. Needs macOS 13+, Node, and Apple's command line tools (xcode-select --install).
set -e
cd "${0:A:h}"
command -v node >/dev/null || { echo "Install Node first: https://nodejs.org"; exit 1; }
A=Deadwax.app/Contents; rm -rf Deadwax.app; mkdir -p $A/MacOS $A/Resources
swiftc -O -o $A/MacOS/Deadwax main.swift -framework AppKit -framework WebKit -framework ServiceManagement
cp ../server.js $A/Resources/; cp -R ../web $A/Resources/web
cat > $A/Info.plist <<P
<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>CFBundleExecutable</key><string>Deadwax</string><key>CFBundleIdentifier</key><string>local.runout.turntable</string><key>CFBundleName</key><string>Deadwax</string><key>CFBundlePackageType</key><string>APPL</string><key>CFBundleShortVersionString</key><string>1.0</string><key>CFBundleVersion</key><string>1</string><key>LSMinimumSystemVersion</key><string>13.0</string><key>LSUIElement</key><true/><key>NSAppleEventsUsageDescription</key><string>Deadwax reads the current song from Spotify and Music, and sends play, pause and skip.</string><key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict></dict></plist>
P
codesign --force --deep -s - Deadwax.app
echo "Built $PWD/Deadwax.app. Drag it to Applications, or run: open Deadwax.app"
