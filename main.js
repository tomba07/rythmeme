const { app, BrowserWindow, ipcMain, systemPreferences } = require("electron");

ipcMain.handle("request-mic-permission", async () => {
  try {
    const access = await systemPreferences.askForMediaAccess("microphone");
    return access;
  } catch (err) {
    return false;
  }
});

function createWindow() {
  const win = new BrowserWindow({
    width: 800,
    height: 600,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false
    }
  });

  // Load index.html with ?dev=true if in dev mode
  const devMode = process.argv.includes("--dev");
  win.loadFile("index.html", { query: { dev: devMode ? "true" : "false" } });
}

app.whenReady().then(createWindow);

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
