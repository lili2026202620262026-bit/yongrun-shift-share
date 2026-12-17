'use strict';

(() => {
  const progress = (value, text) => {
    document.getElementById('progress').textContent = text;
    document.querySelector('#load progress').value = value;
  };
  let worker, nextId = 0, failure;
  const pending = new Map();
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => stop('加载超时，请检查网络后重试。'), 120000);
    function stop(message) {
      clearTimeout(timer);
      worker?.terminate();
      failure = new Error(message);
      for (const entry of pending.values()) entry.reject(failure);
      pending.clear();
      reject(failure);
    }
    progress(5, '准备独立演练环境，刷新将重置演练记录…');
    try {
      worker = new Worker('./worker.js');
    } catch {
      stop('无法启动演练组件，请通过网页地址打开并使用新版浏览器。');
      return;
    }
    worker.onerror = () => stop('演练组件运行异常，请重新加载。');
    worker.onmessageerror = () => stop('演练组件通信异常，请重新加载。');
    worker.onmessage = ({data}) => {
      switch (data.type) {
        case 'progress':
          progress(data.value, data.text);
          break;
        case 'ready':
          clearTimeout(timer);
          progress(100, '演练数据已就绪');
          resolve();
          break;
        case 'reply':
          pending.get(data.id)?.resolve(data.reply);
          pending.delete(data.id);
          break;
        case 'error':
          stop(data.message);
          break;
      }
    };
  });
  ready.catch(error => {
    progress(0, error.message);
    document.querySelector('#load button').hidden = false;
  });
  window.demo = {
    local: false,
    ready,
    async send(payload) {
      await ready;
      if (failure) throw failure;
      const raw = JSON.stringify(payload);
      const id = ++nextId;
      return new Promise((resolve, reject) => {
        pending.set(id, {resolve, reject});
        worker.postMessage({id, raw});
      });
    }
  };
})();
