# Browser extension

Shortens the page you're on with your own Shortlink server and copies the result. Works in Chrome, Edge, Brave and other Chromium browsers.

1. Download this folder: [the repository as a ZIP](https://github.com/botnick/shortlink/archive/refs/heads/main.zip), then unpack it.
2. Open `chrome://extensions`, switch on **Developer mode**, press **Load unpacked** and pick the `extension` folder.
3. In Shortlink, open **API keys** and make a key.
4. Press the extension's button, type your server's address and the key.

After that, press the button (or `Alt+Shift+S`) on any page.

The key is kept in your browser and only sent to the server you typed. The extension asks the browser for access to that one server, and sees a tab's address only when you press the button.
