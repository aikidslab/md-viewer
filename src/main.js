const { app, BrowserWindow, dialog, Menu, ipcMain, shell } = require('electron');
const path = require('path');
const fs = require('fs');

// 개발 실행(npm start)과 설치본이 같은 락/데이터를 공유해 충돌하지 않도록 분리
if (!app.isPackaged) {
  app.setPath('userData', path.join(app.getPath('appData'), 'md-viewer-dev'));
}

const MD_EXT = /\.(md|markdown|mdown|mkd|txt)$/i;
const RECENTS_PATH = () => path.join(app.getPath('userData'), 'recents.json');
const MAX_RECENTS = 10;

let win = null;
let pendingFile = null;
let currentFile = null;
let rendererReady = false;

// ---------- 최근 파일 ----------
function loadRecents() {
  try {
    return JSON.parse(fs.readFileSync(RECENTS_PATH(), 'utf8')).filter((p) => fs.existsSync(p));
  } catch {
    return [];
  }
}

function saveRecents(list) {
  try {
    fs.writeFileSync(RECENTS_PATH(), JSON.stringify(list.slice(0, MAX_RECENTS)));
  } catch {}
}

function addRecent(filePath) {
  const list = loadRecents().filter((p) => p !== filePath);
  list.unshift(filePath);
  saveRecents(list);
  app.addRecentDocument(filePath);
  buildMenu();
}

// ---------- 파일 열기 ----------
function resolveArgFile(argv) {
  const args = argv.slice(app.isPackaged ? 1 : 2);
  for (const a of args) {
    if (MD_EXT.test(a) && fs.existsSync(a)) return path.resolve(a);
  }
  return null;
}

function openFile(filePath) {
  if (!win) {
    pendingFile = filePath;
    return;
  }
  if (!rendererReady) {
    pendingFile = filePath;
    return;
  }
  let content;
  try {
    content = fs.readFileSync(filePath, 'utf8');
  } catch (err) {
    dialog.showErrorBox('파일을 열 수 없습니다', `${filePath}\n\n${err.message}`);
    return;
  }
  unwatchFile();
  currentFile = filePath;
  watchFile(filePath);
  addRecent(filePath);
  win.setTitle(path.basename(filePath));
  if (process.platform === 'darwin') win.setRepresentedFilename(filePath);
  win.webContents.send('file-opened', { path: filePath, content });
}

// 저장 중인 파일이 바뀌면 자동 새로고침
function watchFile(filePath) {
  fs.watchFile(filePath, { interval: 500 }, () => {
    if (!win || currentFile !== filePath) return;
    try {
      const content = fs.readFileSync(filePath, 'utf8');
      win.webContents.send('file-updated', { path: filePath, content });
    } catch {}
  });
}

function unwatchFile() {
  if (currentFile) fs.unwatchFile(currentFile);
}

async function openFileDialog() {
  const result = await dialog.showOpenDialog(win, {
    properties: ['openFile'],
    filters: [
      { name: 'Markdown', extensions: ['md', 'markdown', 'mdown', 'mkd', 'txt'] },
      { name: '모든 파일', extensions: ['*'] },
    ],
  });
  if (!result.canceled && result.filePaths[0]) openFile(result.filePaths[0]);
}

// ---------- 웹페이지(HTML)로 내보내기 ----------
function escapeHtml(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const IMG_MIME = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
  svg: 'image/svg+xml', webp: 'image/webp', bmp: 'image/bmp', ico: 'image/x-icon',
};

// 로컬 이미지를 base64로 내장해 어디서든 열리는 단일 HTML 파일로 만든다
function inlineLocalImages(html) {
  return html.replace(/src="file:\/\/([^"]+)"/g, (match, rawPath) => {
    try {
      const fp = decodeURI(rawPath);
      const ext = path.extname(fp).slice(1).toLowerCase();
      const mime = IMG_MIME[ext];
      if (!mime) return match;
      const stat = fs.statSync(fp);
      if (stat.size > 20 * 1024 * 1024) return match; // 20MB 초과 이미지는 건너뜀
      const data = fs.readFileSync(fp).toString('base64');
      return `src="data:${mime};base64,${data}"`;
    } catch {
      return match;
    }
  });
}

function buildExportPage({ title, html, toc, dark }) {
  const css = fs.readFileSync(path.join(__dirname, 'renderer', 'style.css'), 'utf8');
  const tocHtml = toc
    .map((t) => `<a class="toc-item lv${t.level}" href="#${t.id}">${escapeHtml(t.text)}</a>`)
    .join('\n      ');

  return `<!DOCTYPE html>
<html lang="ko"${dark ? ' data-theme="dark"' : ''}>
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(title)}</title>
<style>
${css}
/* ===== 내보내기 페이지 전용 ===== */
html, body { overflow: auto; height: auto; display: block; }
html { scroll-behavior: smooth; }
.ex-layout { display: flex; max-width: 1160px; margin: 0 auto; align-items: flex-start; }
.ex-toc {
  position: sticky; top: 0; flex: 0 0 232px;
  max-height: 100vh; overflow-y: auto;
  padding: 32px 8px 32px 16px;
  border-right: 1px solid var(--border);
}
.ex-main { flex: 1; min-width: 0; }
.ex-theme {
  position: fixed; top: 14px; right: 16px; z-index: 10;
  width: 34px; height: 34px; border-radius: 8px;
  border: 1px solid var(--border-strong); background: var(--bg);
  color: var(--text-muted); font-size: 15px; cursor: pointer;
}
.ex-theme:hover { color: var(--text-strong); }
.toc-item.active { color: var(--accent); font-weight: 500; }
@media (max-width: 860px) { .ex-toc { display: none; } .markdown-body { padding: 32px 22px 80px; } }
</style>
</head>
<body>
<button class="ex-theme" id="exTheme" title="라이트/다크 전환">◐</button>
<div class="ex-layout">
  ${toc.length ? `<nav class="ex-toc"><div class="toc-title">목차</div>
      ${tocHtml}
  </nav>` : ''}
  <main class="ex-main"><article class="markdown-body">
${html}
  </article></main>
</div>
<script>
document.getElementById('exTheme').addEventListener('click', function () {
  var root = document.documentElement;
  root.dataset.theme = root.dataset.theme === 'dark' ? '' : 'dark';
});
// 스크롤 위치에 따라 목차 현재 항목 강조
var tocLinks = Array.prototype.slice.call(document.querySelectorAll('.ex-toc .toc-item'));
var headings = tocLinks.map(function (a) {
  return document.getElementById(a.getAttribute('href').slice(1));
}).filter(Boolean);
function syncToc() {
  var active = headings[0];
  for (var i = 0; i < headings.length; i++) {
    if (headings[i].getBoundingClientRect().top <= 80) active = headings[i];
    else break;
  }
  tocLinks.forEach(function (a) {
    a.classList.toggle('active', active && a.getAttribute('href') === '#' + active.id);
  });
}
window.addEventListener('scroll', syncToc, { passive: true });
syncToc();
</script>
</body>
</html>`;
}

async function exportHtmlToFile(payload) {
  if (!win || !currentFile) return { ok: false };
  const defName = path.basename(currentFile).replace(/\.[^.]+$/, '') + '.html';
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    title: '웹페이지로 내보내기',
    defaultPath: path.join(app.getPath('documents'), defName),
    filters: [{ name: '웹페이지', extensions: ['html'] }],
  });
  if (canceled || !filePath) return { ok: false };
  try {
    const page = buildExportPage({ ...payload, html: inlineLocalImages(payload.html) });
    fs.writeFileSync(filePath, page, 'utf8');
    shell.openPath(filePath); // 기본 브라우저로 바로 확인
    return { ok: true, path: filePath };
  } catch (err) {
    dialog.showErrorBox('내보내기 실패', err.message);
    return { ok: false };
  }
}

// ---------- 메뉴 ----------
function buildMenu() {
  const recents = loadRecents();
  const recentItems = recents.length
    ? recents.map((p) => ({
        label: path.basename(p),
        sublabel: process.platform === 'darwin' ? undefined : p,
        toolTip: p,
        click: () => openFile(p),
      }))
    : [{ label: '최근 파일 없음', enabled: false }];

  const template = [
    ...(process.platform === 'darwin'
      ? [{
          label: app.name,
          submenu: [
            { role: 'about', label: 'MD Viewer 정보' },
            { type: 'separator' },
            { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' },
            { type: 'separator' },
            { role: 'quit', label: 'MD Viewer 종료' },
          ],
        }]
      : []),
    {
      label: '파일',
      submenu: [
        { label: '열기…', accelerator: 'CmdOrCtrl+O', click: () => openFileDialog() },
        {
          label: '최근 파일',
          submenu: [
            ...recentItems,
            { type: 'separator' },
            { label: '목록 비우기', click: () => { saveRecents([]); app.clearRecentDocuments(); buildMenu(); } },
          ],
        },
        { type: 'separator' },
        {
          label: '저장',
          accelerator: 'CmdOrCtrl+S',
          click: () => win && win.webContents.send('save-request'),
        },
        {
          label: '웹페이지로 내보내기…',
          accelerator: 'CmdOrCtrl+Shift+E',
          click: () => win && win.webContents.send('request-export'),
        },
        { type: 'separator' },
        process.platform === 'darwin' ? { role: 'close', label: '창 닫기' } : { role: 'quit', label: '종료' },
      ],
    },
    {
      label: '편집',
      submenu: [
        { label: '편집 모드', accelerator: 'CmdOrCtrl+E', click: () => win && win.webContents.send('toggle-edit') },
        { type: 'separator' },
        { role: 'undo', label: '실행 취소' },
        { role: 'redo', label: '실행 복귀' },
        { type: 'separator' },
        { role: 'cut', label: '오려두기' },
        { role: 'copy', label: '복사' },
        { role: 'paste', label: '붙여넣기' },
        { role: 'selectAll', label: '전체 선택' },
        { type: 'separator' },
        { label: '찾기…', accelerator: 'CmdOrCtrl+F', click: () => win && win.webContents.send('show-find') },
      ],
    },
    {
      label: '보기',
      submenu: [
        { label: '목차 보기/숨기기', accelerator: 'CmdOrCtrl+B', click: () => win && win.webContents.send('toggle-toc') },
        { label: '라이트/다크 전환', accelerator: 'CmdOrCtrl+Shift+D', click: () => win && win.webContents.send('toggle-theme') },
        { type: 'separator' },
        { role: 'zoomIn', label: '확대' },
        { role: 'zoomOut', label: '축소' },
        { role: 'resetZoom', label: '실제 크기' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: '전체 화면' },
        ...(app.isPackaged ? [] : [{ role: 'toggleDevTools' }]),
      ],
    },
    ...(process.platform === 'darwin' ? [{ role: 'windowMenu', label: '윈도우' }] : []),
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ---------- 창 ----------
function createWindow() {
  win = new BrowserWindow({
    width: 1080,
    height: 820,
    minWidth: 480,
    minHeight: 360,
    backgroundColor: '#FAF9F5',
    show: false,
    ...(process.platform === 'darwin'
      ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 18, y: 16 } }
      : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });

  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.once('ready-to-show', () => win.show());

  win.webContents.on('found-in-page', (_e, result) => {
    win.webContents.send('find-result', {
      active: result.activeMatchOrdinal,
      total: result.matches,
    });
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  win.on('closed', () => {
    unwatchFile();
    win = null;
    rendererReady = false;
  });
}

// ---------- IPC ----------
ipcMain.on('renderer-ready', () => {
  rendererReady = true;
  if (pendingFile) {
    const f = pendingFile;
    pendingFile = null;
    openFile(f);
  }
});

ipcMain.on('open-file-dialog', () => openFileDialog());
ipcMain.on('open-path', (_e, p) => {
  if (typeof p === 'string' && fs.existsSync(p)) openFile(p);
});
ipcMain.on('open-external', (_e, url) => {
  if (/^https?:/i.test(url)) shell.openExternal(url);
});
ipcMain.on('find', (_e, { text, forward, findNext }) => {
  if (win && text) win.webContents.findInPage(text, { forward, findNext });
});
ipcMain.on('find-stop', () => {
  if (win) win.webContents.stopFindInPage('clearSelection');
});
ipcMain.handle('export-html', (_e, payload) => exportHtmlToFile(payload));

// 편집 모드 저장: 자기 저장이 파일 감시에 걸려 되돌아오지 않도록 감시를 잠깐 멈춘다
ipcMain.handle('save-file', (_e, { path: filePath, content }) => {
  if (typeof content !== 'string' || filePath !== currentFile) return false;
  try {
    unwatchFile();
    fs.writeFileSync(filePath, content, 'utf8');
    watchFile(filePath);
    return true;
  } catch {
    try { watchFile(filePath); } catch {}
    return false;
  }
});

// ---------- 앱 라이프사이클 ----------
const HANDOFF_PATH = () => path.join(app.getPath('userData'), 'handoff.json');

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  // 이미 실행 중인 인스턴스가 있음. macOS가 Apple Event로 넘겨주는 파일 경로를
  // 기다렸다가 기존 인스턴스에 핸드오프 파일로 전달하고 조용히 종료한다.
  const handoff = [];
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    try {
      if (handoff.length) fs.writeFileSync(HANDOFF_PATH(), JSON.stringify(handoff));
    } catch {}
    app.exit(0);
  };
  app.on('open-file', (e, p) => {
    e.preventDefault();
    handoff.push(p);
    setTimeout(finish, 100); // 연속으로 오는 파일이 있으면 잠깐 더 수집
  });
  setTimeout(finish, 2500); // 파일 없이 실행된 경우 그냥 종료
} else {
  app.on('second-instance', (_e, argv) => {
    const f = resolveArgFile(argv);
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
      if (f) openFile(f);
    } else {
      if (f) pendingFile = f;
      if (app.isReady()) createWindow();
    }
    // 두 번째 인스턴스가 Apple Event로 받은 파일을 핸드오프 파일로 남길 수 있으니
    // 최대 4초간 폴링해서 열어준다 (macOS에서 문서 더블클릭 시 argv에 경로가 없음)
    if (!f) {
      let tries = 0;
      const poll = setInterval(() => {
        tries += 1;
        try {
          const files = JSON.parse(fs.readFileSync(HANDOFF_PATH(), 'utf8'));
          fs.unlinkSync(HANDOFF_PATH());
          clearInterval(poll);
          if (files[0]) openFile(files[0]);
          return;
        } catch {}
        if (tries >= 13) clearInterval(poll);
      }, 300);
    }
  });

  // macOS: Finder에서 더블클릭하거나 '다음으로 열기'로 열 때
  app.on('open-file', (e, filePath) => {
    e.preventDefault();
    if (win && rendererReady) {
      if (win.isMinimized()) win.restore();
      win.focus();
      openFile(filePath);
    } else {
      pendingFile = filePath;
      if (app.isReady() && !win) createWindow();
    }
  });

  app.whenReady().then(() => {
    pendingFile = pendingFile || resolveArgFile(process.argv);
    buildMenu();
    createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  // 창을 닫으면 앱을 완전히 종료한다.
  // (백그라운드에 남아 있으면 다음 파일 열기가 좀비 인스턴스에 막히는 문제가 있었음)
  app.on('window-all-closed', () => {
    app.quit();
  });
}
