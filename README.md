# Phone Remote

Use your phone (or tablet, or another laptop) as a wireless mouse and keyboard for a PC.

Two apps:
- **Phone Remote for PC** (Windows .exe, macOS .dmg, Linux .AppImage): runs in the tray, shows a QR code, the PC address and a PIN.
- **Phone Remote for phone** (Android .apk): enter the PC address and PIN once; it remembers them.

## Use it
1. Install the PC app and open it. Allow it through the firewall on private networks.
2. Install the Android app (allow "install unknown apps" for the APK).
3. Phone and PC on the same Wi-Fi: type the PC address (like 192.168.1.5:3000) and the PIN, then Connect. Or scan the QR code with the phone camera to use the browser version.
4. Tap the "Connected" label at the top any time to switch to another PC.

## Notes
- macOS: allow Phone Remote under Privacy & Security > Accessibility.
- Linux: X11 works; Wayland may block simulated input.
- The PIN stays the same until you press "Make a new PIN" (this disconnects old devices).
- iPhone: open the address in Safari and use Share > Add to Home Screen. A real iOS app needs a Mac and an Apple developer account.
- Only use on trusted Wi-Fi.
