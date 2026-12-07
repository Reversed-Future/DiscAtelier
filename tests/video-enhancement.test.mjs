import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';

test('enhancement controls preserve mode, quality, accessibility and model gating', async () => {
  const server = await createServer({
    configFile: false, plugins: [react()], logLevel: 'error',
    define: { 'import.meta.env.VITE_RIFE_PREVIEW': JSON.stringify('1') },
    server: { middlewareMode: true, watch: null, hmr: false },
    optimizeDeps: { noDiscovery: true }
  });
  try {
    const { EnhancementControls, EnhancementQuick, sourceLabel } = await server.ssrLoadModule('/apps/desktop/src/enhancement/EnhancementControls.tsx');
    const { rateLabel } = await server.ssrLoadModule('/apps/desktop/src/enhancement/useEnhancement.ts');
    assert.deepEqual([2,3,4,5,6,7].map(rateLabel),['2 倍','3 倍','4 倍','目标 30 FPS','目标 60 FPS','目标 120 FPS']);
    assert.deepEqual([null,24.000384,24000/1001,30000/1001].map(sourceLabel),['—','24','23.976','29.97']);
    const { PerformanceResults } = await server.ssrLoadModule('/apps/desktop/src/enhancement/PerformanceResults.tsx');
    const rows = [1080,900,720].flatMap(height=>[2,3,4,30,60,120].map(target=>({
      source:1080,height,target,average:25,p95:30,samples:target===30?12:48,preload:target===120?4120:1375,coverage:1375
    })));
    const table = renderToStaticMarkup(createElement(PerformanceResults,{rows}));
    assert.equal(table.match(/<tbody>/g)?.length,3);
    assert.match(table, /<th class="enhancement-target" scope="col">目标/);
    assert.equal(table.match(/rowSpan="6"/gi)?.length,3);
    assert.equal(table.match(/无需/g)?.length,9);
    for (const group of table.matchAll(/<tbody>(.*?)<\/tbody>/g)) {
      assert.deepEqual([...group[1].matchAll(/<td class="enhancement-target">([^<]+)/g)].map(m=>m[1]),
        ['2 倍','3 倍','4 倍','30 FPS','60 FPS','120 FPS']);
    }
    assert.equal(table.match(/可能超时/g)?.length,3);
    assert.equal(table.match(/约 1.4 秒/g)?.length,6);
    const { EnhancementSettings } = await server.ssrLoadModule('/apps/desktop/src/enhancement/EnhancementSettings.tsx');
    const perf=renderToStaticMarkup(createElement(EnhancementSettings,{section:'rifePerformance'}));
    assert.match(perf,/1080p 和 2K（2560×1440）/);
    assert.match(perf,/1～2 分钟/);
    const { PerformanceReport } = await server.ssrLoadModule('/apps/desktop/src/enhancement/PerformanceReport.tsx');
    const qhd=[...rows.slice(0,6).map(r=>({...r,height:1440})),...rows].map(r=>({...r,source:1440,average:77}));
    const both=[...rows,...qhd];
    const native=renderToStaticMarkup(createElement(PerformanceResults,{rows:qhd}));
    assert.match(native,/2K · 1440p/);
    assert.equal(native.match(/<tbody>/g)?.length,4);
    assert.doesNotMatch(table,/1440p|540p/);
    assert.doesNotMatch(native,/540p/);
    const report=renderToStaticMarkup(createElement(PerformanceReport,{
      result:{rows:both,runId:1,seconds:72},busy:true,change:()=>{}
    }));
    assert.match(report,/上次测试结果/);
    assert.match(report,/aria-pressed="true">1080p/);
    assert.match(report,/aria-pressed="false">2K/);
    assert.match(report,/benchmark-bodies pane-stack persistent-pages/);
    assert.equal(report.match(/class="benchmark-heading|class="enhancement-results benchmark-heading/g)?.length,1);
    assert.equal(report.match(/class="benchmark-source pane-stack" inert=""/g)?.length,1);
    assert.match(report,/77\.0 ms/);
    assert.equal(report.match(/<td class="enhancement-target">/g)?.length,42);
    const models = renderToStaticMarkup(createElement(EnhancementSettings,{section:'rifeModels'}));
    assert.match(models,/从 GitHub 下载/);
    assert.match(models,/RIFE v4\.6 随应用安装，插帧默认关闭/);
    assert.match(models,/离线恢复内置模型/);
    const summary = (paused, open, phase=paused ? 'paused' : 'playing') => renderToStaticMarkup(createElement(EnhancementQuick, {
      open, video: { sessionId:'preview', source:{ mountPoint:'test' }, paused, phase }
    }));
    assert.match(summary(false, true), /class="enhancement-fps"[^>]*>实时 — FPS/);
    assert.match(summary(true, true), /class="enhancement-fps"[^>]*>实时 0\.0 FPS/);
    assert.match(summary(false,true),/原帧率 — FPS/);
    assert.match(summary(false, false), /class="enhancement-quick" inert="" data-open="false"/);
    assert.match(summary(true, true, 'buffering'), /正在预生成插帧/);
    assert.match(summary(true, true, 'buffering'), /class="enhancement-fps"[^>]*>实时 — FPS/);
    globalThis.window = new EventTarget();
    const { PlayerView } = await server.ssrLoadModule('/apps/desktop/src/playback/PlayerView.tsx');
    const view = (phase, paused) => renderToStaticMarkup(createElement(PlayerView, {
      player:{ active:true, busy:false, confirmation:{title:null}, snapshot:{
        sessionId:'video', source:{mountPoint:'fixture', mediaToken:'local-video', playlist:'local:fixture.mkv'},
        phase, paused, title:'测试', positionSeconds:130, durationSeconds:1500, volume:50, rate:1,
        audioTracks:[], subtitleTracks:[], seekable:true
      }}
    }));
    assert.match(view('buffering',true), /class="player-picture"[^>]*aria-busy="true"><span class="loading-indicator"/);
    for (const [phase,paused] of [['playing',false],['paused',true],['buffering',false]]) {
      assert.match(view(phase,paused), /class="player-picture"[^>]*aria-busy="false"><\/div>/);
    }
    const preferences = { enabled: false, factor: 2, height: 900, mode: 'animation',
      adaptive: true, duplicates: true, cuts: true, hold: true, flash: true };
    const render = (compact, installed, runtime) => renderToStaticMarkup(createElement(
      EnhancementControls, { compact, editor: { data: { preferences, installed, runtime } } }
    ));
    for (const compact of [false, true]) {
      const ready = render(compact, true, true);
      assert.equal(ready.match(/select-control enhancement-select/g)?.length, 3);
      assert.equal(ready.match(/aria-selected="true"/g)?.length, 3);
      assert.match(ready, /动画/);
      assert.match(ready, /均衡 · 900p/);
      assert.match(ready, /2K · 1440p/);
      assert.doesNotMatch(ready, /540p/);
      assert.match(ready, /2 倍/);
      assert.match(ready, /30 FPS.*60 FPS.*120 FPS/);
      assert.equal(ready.match(/--ss-w:36px;--ss-h:20px;[^"]*--ss-r:0px;--ss-thumb-r:0px;[^"]*--ss-fade:220ms/g)?.length,6);
      assert.match(ready, compact ? /更多设置/ : /高级设置/);
      assert.match(ready, /data-open="false" inert=""/);
      const toggle = html => html.match(/<button[^>]+aria-label="AI 插帧"[^>]*>/)?.[0];
      assert.doesNotMatch(toggle(ready), /disabled/);
      assert.match(toggle(render(compact, false, true)), /disabled/);
      assert.match(toggle(render(compact, true, false)), /disabled/);
    }
    preferences.height = 1080;
    for (const rate of [30,60,120]) for (const compact of [true, false]) {
      preferences.factor = rate;
      const fixed = render(compact, true, true);
      assert.ok(fixed.includes('aria-selected="true" class="select-option">'+rate+' FPS'));
      assert.match(fixed, /aria-selected="true" class="select-option">高清 · 1080p/);
    }
  } finally {
    delete globalThis.window;
    await server.close();
  }
});
