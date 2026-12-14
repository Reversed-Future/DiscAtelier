(() => {
  'use strict';
  const $ = (selector) => document.querySelector(selector);
  const token = location.hash.slice(1);
  const state = { requestId: '', dataUrl: '', busy: false, sent: false };
  const el = {
    statusText: $('#status-text'),
    empty: $('#empty'),
    result: $('#result'),
    processing: $('#processing'),
    success: $('#success'),
    shoot: $('#shoot'),
    send: $('#send'),
    hint: $('#hint'),
    file: $('#file'),
    note: $('#send-note'),
    toast: $('#toast')
  };

  function toast(text) {
    el.toast.textContent = text;
    el.toast.classList.add('show');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => el.toast.classList.remove('show'), 2600);
  }
  function setStatus(text) {
    el.statusText.textContent = text;
  }
  function setProcessing(on, text = '正在读取照片…') {
    el.processing.hidden = !on;
    if (on) el.processing.querySelector('span:last-child').textContent = text;
  }

  async function connect() {
    if (!/^[a-f0-9]{64}$/.test(token)) {
      setStatus('连接无效');
      toast('请从电脑上的二维码重新打开本页。');
      el.shoot.disabled = true;
      return;
    }
    try {
      const response = await fetch('/api/session', { headers: { Authorization: 'Bearer ' + token }, cache: 'no-store' });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const data = await response.json();
      state.requestId = data.requestId;
      setStatus('已连接电脑');
    } catch {
      setStatus('连接失败');
      toast('连接已结束，请在电脑上重新生成二维码。');
      el.shoot.disabled = true;
    }
  }

  function readPhoto(file) {
    if (!file || !/^image\//.test(file.type)) { toast('请选择一张图片。'); return; }
    setProcessing(true);
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      try {
        const scale = Math.min(1, 2400 / Math.max(image.naturalWidth, image.naturalHeight));
        const canvas = el.result;
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        const context = canvas.getContext('2d');
        context.imageSmoothingEnabled = true;
        context.imageSmoothingQuality = 'high';
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        let dataUrl = canvas.toDataURL('image/jpeg', 0.92);
        if (dataUrl.length > 6.5 * 1024 * 1024) dataUrl = canvas.toDataURL('image/jpeg', 0.8);
        state.dataUrl = dataUrl;
        state.sent = false;
        el.empty.hidden = true;
        el.result.hidden = false;
        el.send.disabled = false;
        el.shoot.textContent = '重新拍摄';
        el.hint.textContent = '照片已就绪。发送到电脑后，在电脑上调整碟沿、旋转和色彩。';
        el.note.textContent = `${canvas.width} × ${canvas.height}`;
        setProcessing(false);
      } catch {
        setProcessing(false);
        toast('照片处理失败，请重试。');
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      setProcessing(false);
      toast('图片读取失败。');
    };
    image.src = url;
  }

  async function send() {
    if (state.busy || state.sent || !state.requestId || !state.dataUrl) return;
    state.busy = true;
    el.send.disabled = true;
    el.note.textContent = '正在发送到电脑…';
    setProcessing(true, '正在发送到电脑…');
    try {
      const response = await fetch('/api/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({ id: state.requestId, payload: { kind: 'disc', image: state.dataUrl } })
      });
      if (!response.ok) {
        let message = '发送失败';
        try { const body = await response.json(); message = body.message || message; } catch {}
        throw new Error(message);
      }
      state.sent = true;
      state.dataUrl = '';
      el.result.width = 1;
      el.result.height = 1;
      el.result.hidden = true;
      el.shoot.hidden = true;
      el.send.hidden = true;
      el.hint.hidden = true;
      el.note.hidden = true;
      el.success.hidden = false;
      setStatus('已发送');
      setProcessing(false);
      toast('已发送到电脑。');
    } catch (error) {
      el.send.disabled = false;
      el.note.textContent = error.message || '发送失败，请重试。';
      setProcessing(false);
      toast(error.message || '发送失败');
    } finally {
      state.busy = false;
    }
  }

  el.shoot.addEventListener('click', () => el.file.click());
  el.file.addEventListener('change', () => {
    const file = el.file.files && el.file.files[0];
    el.file.value = '';
    if (file) readPhoto(file);
  });
  el.send.addEventListener('click', send);
  connect();
})();
