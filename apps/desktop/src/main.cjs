const { app, BrowserWindow, shell, Menu, session, ipcMain } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const devUrl = process.env.QISSO_DEV_URL;
const isDev = Boolean(devUrl);

function resolveWebRoot() {
  const packaged = path.join(process.resourcesPath, 'web');
  if (fs.existsSync(path.join(packaged, 'index.html'))) return packaged;
  return path.join(__dirname, '../../web/dist');
}

/**
 * Voice and video calls need the microphone and camera. Electron denies both by
 * default, so the shell has to answer the permission prompt itself.
 */
const ALLOWED_PERMISSIONS = new Set([
  'media',
  'audioCapture',
  'videoCapture',
  'clipboard-sanitized-write',
  'notifications',
  'fullscreen',
]);

function allowCallPermissions(target) {
  target.setPermissionRequestHandler((_contents, permission, callback) => {
    callback(ALLOWED_PERMISSIONS.has(permission));
  });
  target.setPermissionCheckHandler((_contents, permission) => ALLOWED_PERMISSIONS.has(permission));
}

const WEB_PROTOCOLS = new Set(['https:', 'http:']);

/** Anything the OS would dispatch to a handler other than the browser is refused. */
function isSafeExternal(url) {
  try {
    return WEB_PROTOCOLS.has(new URL(url).protocol);
  } catch {
    return false;
  }
}

function isSameApp(url) {
  try {
    const parsed = new URL(url);
    if (isDev) return url.startsWith(devUrl);
    return parsed.protocol === 'file:';
  } catch {
    return false;
  }
}

function createWindow() {
  const window = new BrowserWindow({
    width: 1180,
    height: 820,
    minWidth: 420,
    minHeight: 620,
    backgroundColor: '#0a0b0d',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  /**
   * PRD §43. `shell.openExternal` hands the URL to the OS, which will happily run
   * a `file:`, `ms-msdt:` or custom-scheme handler. Only web links leave the shell,
   * and the page itself is pinned to its own origin so a redirect cannot replace
   * the app with a remote document that still holds the preload bridge.
   */
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternal(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });

  window.webContents.on('will-navigate', (event, url) => {
    if (isSameApp(url)) return;
    event.preventDefault();
    if (isSafeExternal(url)) void shell.openExternal(url);
  });

  if (isDev) {
    void window.loadURL(devUrl);
    window.webContents.openDevTools({ mode: 'detach' });
    return;
  }

  const root = resolveWebRoot();
  void window.loadFile(path.join(root, 'index.html'));
}

/** Meera lives in the renderer; the menu just asks the page to open her sheet. */
function openMeera() {
  const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
  window?.webContents.executeJavaScript("window.dispatchEvent(new Event('qisso:support-open'))");
}

function buildMenu() {
  const template = [
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    {
      label: 'फ़ाइल',
      submenu: [{ role: 'quit', label: 'बंद करें' }],
    },
    {
      label: 'लाइब्रेरी',
      submenu: [
        {
          label: 'मेरी लाइब्रेरी',
          accelerator: 'CmdOrCtrl+L',
          click: () => {
            const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
            window?.webContents.executeJavaScript(
              "window.dispatchEvent(new CustomEvent('qisso:open-library'))",
            );
          },
        },
      ],
    },
    {
      label: 'खोज',
      submenu: [
        {
          label: 'कहानी, लेखक या टैग खोजें',
          accelerator: 'CmdOrCtrl+F',
          click: () => {
            const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
            window?.webContents.executeJavaScript(
              "window.dispatchEvent(new CustomEvent('qisso:open-search'))",
            );
          },
        },
      ],
    },
    { role: 'editMenu', label: 'संपादन' },
    { role: 'viewMenu', label: 'दृश्य' },
    {
      label: 'सहायता',
      submenu: [
        {
          label: 'मीरा से पूछें',
          accelerator: 'CmdOrCtrl+/',
          click: openMeera,
        },
        {
          label: 'सूचनाएँ दिखाएँ',
          click: () => {
            const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
            window?.webContents.executeJavaScript(
              "window.dispatchEvent(new CustomEvent('qisso:open-notifications'))",
            );
          },
        },
      ],
    },
    { role: 'windowMenu', label: 'विंडो' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/**
 * The renderer owns the unread count; the dock/taskbar badge is the one part of
 * it the OS draws, so the page hands the number over instead of polling.
 */
ipcMain.handle('qisso:badge', (_event, count) => {
  if (typeof count !== 'number') return 0;
  app.setBadgeCount(Math.max(0, Math.trunc(count)));
  return count;
});

app.whenReady().then(() => {
  if (process.platform === 'win32') app.setAppUserModelId('app.qisso.desktop');
  allowCallPermissions(session.defaultSession);
  buildMenu();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
