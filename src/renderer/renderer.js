/* global marked, DOMPurify, hljs */
const $ = (sel) => document.querySelector(sel);

const contentEl = $('#content');
const emptyHintEl = $('#emptyHint');
const fileNameEl = $('#fileName');
const tocEl = $('#toc');
const tocListEl = $('#tocList');
const scrollArea = $('#scrollArea');
const findbar = $('#findbar');
const findInput = $('#findInput');
const findCount = $('#findCount');
const dropOverlay = $('#dropOverlay');

let currentDir = null;
let currentPath = null;
let rawMd = '';
let mode = 'view';
let isDirty = false;

const editorPane = $('#editorPane');
const editor = $('#editor');
const saveStatus = $('#saveStatus');

document.body.classList.add(window.api.platform);
if (window.api.platform !== 'darwin') {
  $('#shortcutHint').textContent = 'md 파일을 끌어다 놓거나 Ctrl+O 로 여세요';
}

/* ===== 테마 ===== */
const savedTheme = localStorage.getItem('theme');
if (savedTheme === 'dark' || (!savedTheme && matchMedia('(prefers-color-scheme: dark)').matches)) {
  document.documentElement.dataset.theme = 'dark';
}

function toggleTheme() {
  const dark = document.documentElement.dataset.theme === 'dark';
  document.documentElement.dataset.theme = dark ? '' : 'dark';
  localStorage.setItem('theme', dark ? 'light' : 'dark');
}

/* ===== 마크다운 렌더링 ===== */
marked.setOptions({ gfm: true, breaks: false });

function render(mdText, filePath, keepScroll = false) {
  const prevScroll = scrollArea.scrollTop;

  currentPath = filePath;
  currentDir = filePath.replace(/[/\\][^/\\]*$/, '');

  const rawHtml = marked.parse(mdText);
  contentEl.innerHTML = DOMPurify.sanitize(rawHtml, {
    ADD_ATTR: ['align'],
  });

  fixRelativeImages();
  decorateHeadings();
  decorateTaskLists();
  highlightCode();
  addCopyButtons();
  buildToc();

  emptyHintEl.hidden = true;
  contentEl.hidden = false;
  $('#exportBtn').hidden = false;
  $('#editBtn').hidden = false;
  fileNameEl.textContent = filePath.split(/[/\\]/).pop();
  document.title = fileNameEl.textContent;

  scrollArea.scrollTop = keepScroll ? prevScroll : 0;
}

/* ===== 편집 모드 ===== */
let previewTimer = null;
let saveTimer = null;

function setMode(next) {
  mode = next;
  const editing = next === 'edit';
  editorPane.hidden = !editing;
  document.body.classList.toggle('editing', editing);
  $('#editBtn').classList.toggle('active', editing);
  if (editing) {
    editor.value = rawMd;
    editor.focus();
  } else {
    flushSave();
    saveStatus.textContent = '';
  }
}

function toggleEdit() {
  if (!currentPath) return;
  setMode(mode === 'view' ? 'edit' : 'view');
}

function markDirty() {
  isDirty = true;
  saveStatus.textContent = '● 수정됨';
  saveStatus.classList.add('dirty');
}

async function saveNow() {
  if (!isDirty || !currentPath) return;
  const ok = await window.api.saveFile(currentPath, editor.value);
  if (ok) {
    isDirty = false;
    saveStatus.textContent = '저장됨';
    saveStatus.classList.remove('dirty');
  } else {
    saveStatus.textContent = '저장 실패';
  }
}

function flushSave() {
  clearTimeout(saveTimer);
  saveNow();
}

editor.addEventListener('input', () => {
  rawMd = editor.value;
  markDirty();
  clearTimeout(previewTimer);
  previewTimer = setTimeout(() => render(rawMd, currentPath, true), 250);
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 800);
});

// 창 포커스를 잃거나 닫힐 때 미저장분 즉시 저장
window.addEventListener('blur', flushSave);
window.addEventListener('beforeunload', flushSave);

/* --- 서식 툴바 --- */
// 실행 취소(⌘Z)가 유지되도록 execCommand로 삽입
function insertText(text) {
  editor.focus();
  document.execCommand('insertText', false, text);
}

function wrapSelection(before, after, placeholder) {
  editor.focus();
  const { selectionStart: s, selectionEnd: e, value } = editor;
  const sel = value.slice(s, e) || placeholder;
  document.execCommand('insertText', false, before + sel + after);
  // 방금 넣은 텍스트 중 본문 부분만 선택해 바로 수정 가능하게
  editor.selectionStart = s + before.length;
  editor.selectionEnd = s + before.length + sel.length;
}

function prefixLines(prefix) {
  editor.focus();
  const { selectionStart: s, selectionEnd: e, value } = editor;
  const lineStart = value.lastIndexOf('\n', s - 1) + 1;
  let lineEnd = value.indexOf('\n', e);
  if (lineEnd === -1) lineEnd = value.length;
  const block = value.slice(lineStart, lineEnd);
  const changed = block
    .split('\n')
    .map((line) => (line.startsWith(prefix) ? line.slice(prefix.length) : prefix + line))
    .join('\n');
  editor.selectionStart = lineStart;
  editor.selectionEnd = lineEnd;
  document.execCommand('insertText', false, changed);
  editor.selectionStart = lineStart;
  editor.selectionEnd = lineStart + changed.length;
}

function insertBlock(text) {
  editor.focus();
  const { selectionStart: s, value } = editor;
  const needsNewline = s > 0 && value[s - 1] !== '\n';
  insertText((needsNewline ? '\n\n' : '') + text + '\n');
}

const MD_ACTIONS = {
  h: () => prefixLines('## '),
  bold: () => wrapSelection('**', '**', '굵게'),
  italic: () => wrapSelection('*', '*', '기울임'),
  strike: () => wrapSelection('~~', '~~', '취소선'),
  ul: () => prefixLines('- '),
  task: () => prefixLines('- [ ] '),
  quote: () => prefixLines('> '),
  code: () => wrapSelection('`', '`', '코드'),
  codeblock: () => insertBlock('```\n코드\n```'),
  link: () => wrapSelection('[', '](주소)', '링크 텍스트'),
  table: () => insertBlock('| 항목 | 내용 |\n|------|------|\n|      |      |'),
  hr: () => insertBlock('---'),
};

document.querySelectorAll('#editToolbar button').forEach((btn) => {
  btn.addEventListener('click', () => MD_ACTIONS[btn.dataset.md]?.());
});

// 편집기 단축키: ⌘B 굵게, ⌘I 기울임
editor.addEventListener('keydown', (e) => {
  if (!(e.metaKey || e.ctrlKey)) return;
  const k = e.key.toLowerCase();
  if (k === 'b') { e.preventDefault(); MD_ACTIONS.bold(); }
  else if (k === 'i') { e.preventDefault(); MD_ACTIONS.italic(); }
});

/* ===== 웹페이지(HTML)로 내보내기 ===== */
function exportHtml() {
  if (contentEl.hidden) return; // 열린 문서가 없으면 무시
  // 복사 버튼 등 앱 전용 UI를 제거한 본문 사본 생성
  const clone = contentEl.cloneNode(true);
  clone.querySelectorAll('.copy-btn').forEach((b) => b.remove());
  const toc = [...clone.querySelectorAll('h1, h2, h3')].map((h) => ({
    id: h.id,
    text: h.textContent,
    level: Number(h.tagName[1]),
  }));
  window.api.exportHtml({
    title: fileNameEl.textContent.replace(/\.[^.]+$/, ''),
    html: clone.innerHTML,
    toc,
    dark: document.documentElement.dataset.theme === 'dark',
  });
}

function fixRelativeImages() {
  const sep = window.api.platform === 'win32' ? '\\' : '/';
  contentEl.querySelectorAll('img').forEach((img) => {
    const src = img.getAttribute('src') || '';
    if (/^(https?:|data:|file:)/i.test(src) || src.startsWith('/')) return;
    try {
      const decoded = decodeURIComponent(src);
      img.src = 'file://' + encodeURI(currentDir + sep + decoded).replace(/\\/g, '/');
    } catch {}
  });
}

function decorateHeadings() {
  contentEl.querySelectorAll('h1, h2, h3, h4, h5, h6').forEach((h, i) => {
    h.id = 'heading-' + i;
  });
}

function decorateTaskLists() {
  contentEl.querySelectorAll('li').forEach((li) => {
    const cb = li.querySelector(':scope > input[type="checkbox"]');
    if (cb) {
      li.classList.add('task-item');
      cb.disabled = true;
    }
  });
}

function highlightCode() {
  contentEl.querySelectorAll('pre code').forEach((block) => {
    try { hljs.highlightElement(block); } catch {}
  });
}

function addCopyButtons() {
  contentEl.querySelectorAll('pre').forEach((pre) => {
    const btn = document.createElement('button');
    btn.className = 'copy-btn';
    btn.textContent = '복사';
    btn.addEventListener('click', () => {
      const code = pre.querySelector('code');
      navigator.clipboard.writeText(code ? code.textContent : pre.textContent);
      btn.textContent = '복사됨';
      btn.classList.add('copied');
      setTimeout(() => {
        btn.textContent = '복사';
        btn.classList.remove('copied');
      }, 1500);
    });
    pre.appendChild(btn);
  });
}

/* ===== 목차 ===== */
function buildToc() {
  tocListEl.innerHTML = '';
  const headings = contentEl.querySelectorAll('h1, h2, h3');
  if (!headings.length) {
    const empty = document.createElement('div');
    empty.className = 'toc-empty';
    empty.textContent = '제목이 없습니다';
    tocListEl.appendChild(empty);
    return;
  }
  headings.forEach((h) => {
    const item = document.createElement('a');
    item.className = 'toc-item lv' + h.tagName[1];
    item.textContent = h.textContent;
    item.dataset.target = h.id;
    item.addEventListener('click', () => {
      document.getElementById(h.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    tocListEl.appendChild(item);
  });
}

// 스크롤 시 현재 위치의 목차 항목 강조
let scrollTick = false;
scrollArea.addEventListener('scroll', () => {
  if (scrollTick) return;
  scrollTick = true;
  requestAnimationFrame(() => {
    scrollTick = false;
    updateActiveTocItem();
  });
});

function updateActiveTocItem() {
  if (tocEl.classList.contains('hidden') || contentEl.hidden) return;
  const headings = [...contentEl.querySelectorAll('h1, h2, h3')];
  if (!headings.length) return;
  const top = scrollArea.getBoundingClientRect().top + 60;
  let active = headings[0];
  for (const h of headings) {
    if (h.getBoundingClientRect().top <= top) active = h;
    else break;
  }
  tocListEl.querySelectorAll('.toc-item').forEach((item) => {
    item.classList.toggle('active', item.dataset.target === active.id);
  });
}

/* ===== 링크 처리 ===== */
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href]');
  if (!a || !contentEl.contains(a)) return;
  e.preventDefault();
  const href = a.getAttribute('href');
  if (/^https?:/i.test(href)) {
    window.api.openExternal(href);
  } else if (href.startsWith('#')) {
    // 문서 내 앵커: 같은 텍스트의 제목 찾기
    const name = decodeURIComponent(href.slice(1)).replace(/-/g, ' ').toLowerCase();
    const target = [...contentEl.querySelectorAll('h1,h2,h3,h4,h5,h6')].find(
      (h) => h.textContent.trim().toLowerCase().replace(/\s+/g, ' ') === name
    );
    target?.scrollIntoView({ behavior: 'smooth' });
  } else if (/\.(md|markdown|mdown|mkd|txt)$/i.test(href) && currentDir) {
    const sep = window.api.platform === 'win32' ? '\\' : '/';
    window.api.openPath(currentDir + sep + decodeURIComponent(href));
  }
});

/* ===== 드래그 앤 드롭 ===== */
let dragDepth = 0;

document.addEventListener('dragenter', (e) => {
  e.preventDefault();
  if (++dragDepth === 1) dropOverlay.hidden = false;
});
document.addEventListener('dragleave', (e) => {
  e.preventDefault();
  if (--dragDepth <= 0) { dragDepth = 0; dropOverlay.hidden = true; }
});
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  dropOverlay.hidden = true;
  const file = e.dataTransfer.files[0];
  if (file) {
    const p = window.api.getPathForFile(file);
    if (p) window.api.openPath(p);
  }
});

/* ===== 찾기 ===== */
function showFind() {
  findbar.hidden = false;
  findInput.focus();
  findInput.select();
}

function hideFind() {
  findbar.hidden = true;
  findCount.textContent = '';
  window.api.findStop();
}

findInput.addEventListener('input', () => {
  const text = findInput.value;
  if (text) window.api.find(text, true, false);
  else { findCount.textContent = ''; window.api.findStop(); }
});

findInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && findInput.value) {
    window.api.find(findInput.value, !e.shiftKey, true);
  } else if (e.key === 'Escape') {
    hideFind();
  }
});

$('#findNext').addEventListener('click', () => findInput.value && window.api.find(findInput.value, true, true));
$('#findPrev').addEventListener('click', () => findInput.value && window.api.find(findInput.value, false, true));
$('#findClose').addEventListener('click', hideFind);

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !findbar.hidden) hideFind();
});

window.api.onFindResult(({ active, total }) => {
  findCount.textContent = total ? `${active}/${total}` : '없음';
});

/* ===== 목차 토글 ===== */
function toggleToc() {
  tocEl.classList.toggle('hidden');
  localStorage.setItem('tocVisible', tocEl.classList.contains('hidden') ? '0' : '1');
  updateActiveTocItem();
}

if (localStorage.getItem('tocVisible') === '1') tocEl.classList.remove('hidden');

/* ===== 버튼/IPC 연결 ===== */
$('#tocBtn').addEventListener('click', toggleToc);
$('#themeBtn').addEventListener('click', toggleTheme);
$('#openBtn').addEventListener('click', () => window.api.openFileDialog());
$('#exportBtn').addEventListener('click', exportHtml);
$('#editBtn').addEventListener('click', toggleEdit);

window.api.onFileOpened(({ path, content }) => {
  if (mode === 'edit') setMode('view'); // 다른 파일을 열면 보기 모드로
  rawMd = content;
  isDirty = false;
  saveStatus.textContent = '';
  render(content, path, false);
});

window.api.onFileUpdated(({ path, content }) => {
  // 외부에서 파일이 바뀐 경우. 편집 중 미저장분이 있으면 덮어쓰지 않는다.
  if (mode === 'edit') {
    if (!isDirty && editor.value !== content) editor.value = content;
    if (!isDirty) rawMd = content;
    render(mode === 'edit' && isDirty ? rawMd : content, path, true);
  } else {
    rawMd = content;
    render(content, path, true);
  }
});

window.api.onToggleToc(toggleToc);
window.api.onToggleTheme(toggleTheme);
window.api.onShowFind(showFind);
window.api.onRequestExport(exportHtml);
window.api.onToggleEdit(toggleEdit);
window.api.onSaveRequest(() => { if (mode === 'edit') flushSave(); });

window.api.ready();
