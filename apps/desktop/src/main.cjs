const { app, BrowserWindow, shell, Menu } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const devUrl = process.env.KATHA_DEV_URL;
const isDev = Boolean(devUrl);

function resolveWebRoot() {
  const packaged = path.join(process.resourcesPath, 'web');
  if (fs.existsSync(path.join(packaged, 'index.html'))) return packaged;
  return path.join(__dirname, '../../web/dist');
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

  window.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: 'deny' };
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
  window?.webContents.executeJavaScript("window.dispatchEvent(new Event('katha:support-open'))");
}

function buildMenu() {
  const template = [
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    {
      label: 'फ़ाइल',
      submenu: [{ role: 'quit', label: 'बंद करें' }],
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
              "window.dispatchEvent(new CustomEvent('katha:open-notifications'))",
            );
          },
        },
      ],
    },
    { role: 'windowMenu', label: 'विंडो' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

app.whenReady().then(() => {
  if (process.platform === 'win32') app.setAppUserModelId('app.katha.desktop');
  buildMenu();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
