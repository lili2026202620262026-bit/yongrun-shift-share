'use strict';

// 每个标签页只启动一个工作线程。数据库位于本线程的内存文件系统中。
function progress(value, text) {
  postMessage({type: 'progress', value, text});
}

async function start() {
  progress(8, '正在加载浏览器演练组件…');
  const base = new URL('./runtime/', self.location.href);
  const fetchFile = self.fetch.bind(self);
  const wasm = new URL('pyodide.asm.wasm', base).href;
  // 静态托管没有统一的 Content-Encoding 配置。仅对这一份固定的压缩文件手动解压。
  self.fetch = async (input, init) => {
    if ((input.url || String(input)) !== wasm) return fetchFile(input, init);
    const res = await fetchFile(wasm + '.bin', init);
    if (!res.ok) throw new Error('演练组件加载失败');
    const source = res.body.pipeThrough(new DecompressionStream('gzip'));
    return new Response(source, {headers: {'Content-Type': 'application/wasm'}});
  };
  importScripts(new URL('pyodide.js', base).href);
  progress(20, '正在启动本页的 Python 环境，首次加载请稍候…');
  const [py, bundle] = await Promise.all([
    loadPyodide({indexURL: base.href, packages: ['sqlite3']}),
    fetchFile('./services.zip').then(res => {
      if (!res.ok) throw new Error('演练程序加载失败');
      return res.arrayBuffer();
    })
  ]);
  progress(72, '正在创建本页独立的 SQLite 数据库…');
  py.unpackArchive(bundle, 'zip', {extractDir: '/dispatch'});
  const request = py.runPython([
    "import sys",
    "sys.path.insert(0, '/dispatch')",
    "import api",
    "db_path = '/dispatch/trial.sqlite'",
    "api.init(db_path)",
    "api.request",
  ].join('\n'));
  progress(92, '正在核对演练岗位、排班与工时…');
  self.onmessage = ({data: {id, raw}}) => {
    try {
      const reply = JSON.parse(request('/dispatch/trial.sqlite', raw));
      postMessage({type: 'reply', id, reply});
    } catch (error) {
      console.error(error);
      postMessage({type: 'reply', id, reply: {ok: false, error: '本次演练操作处理失败，请重试'}});
    }
  };
  postMessage({type: 'ready'});
}

start().catch(error => {
  console.error(error);
  postMessage({type: 'error', message: '加载失败，请检查网络并使用新版浏览器重新加载。'});
});
