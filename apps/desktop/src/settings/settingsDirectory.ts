import { previewEnhancement } from '../enhancement/preview';

const enhancement = { id:'enhancement', label:'影像增强', icon:'frames', sections:[
  { id:'interpolation',label:'AI 插帧',keywords:'RIFE 补帧 动画 真人 演唱会 帧率 画质 场景切换 重复帧' },
  { id:'rifeModels',label:'模型管理',keywords:'NCNN Vulkan RIFE 下载 导入 卸载' },
  { id:'rifePerformance',label:'性能测试',keywords:'推理 GPU 耗时 推荐配置' },
]} as const;

export const settingsGroups = [
  { label: '收藏与工具', pages: [
    { id: 'data', label: '收藏数据', icon: 'archive', sections: [
      { id: 'backups', label: '存储与备份', keywords: '数据位置 目录 路径 创建 恢复 收藏 封面 模型 整库搬家 迁移包 导出 导入 媒体文件重定位 盘符' },
      { id: 'tags', label: '自定义标签', keywords: '管理 创建 新建 重命名 删除 音乐 影片 版本 多标签默认匹配方式 匹配任一 全部匹配 OR AND' },
      { id: 'archives', label: '实体', keywords: '首页 全部 已出 出手 碟片 碟面 特典与附件 档案 腰封 歌词本 生写真 海报 外盒 照片 品相 详情 显示 隐藏' },
      { id: 'trash', label: '最近删除', keywords: '回收站 还原 恢复 清空 永久删除 30 天' },
      { id: 'logs', label: '诊断日志', keywords: '报错 复制 导出 查看 搜索 错误 警告 log' },
    ] },
    { id: 'exchange', label: '汇率换算', icon: 'swap', sections: [
      { id: 'today', label: '今日汇率与计算器', keywords: '金额 币种 换算' },
      { id: 'ratesApi', label: '汇率 API', keywords: '接口盒子 每天更新 开发者 ID KEY' },
    ] },
  ] },
  { label: '影音播放', pages: [
    { id: 'playback', label: '播放器与光驱', icon: 'disc', sections: [
      { id: 'mediaKeys', label: '播放控制', keywords: 'Windows SMTC 系统媒体控制 媒体键 视频 方向键 左右 快进 快退 跳转间隔 秒 自动连播 连播提示 自动换集 片尾 倒计时 下一集 光盘' },
      { id: 'musicOutput', label: '音乐输出', keywords: '无缝播放 Gapless 响度均衡 ReplayGain WASAPI 独占 音频 输出设备 扬声器 耳机' },
      { id: 'bluray', label: '蓝光读取', keywords: 'KEYDB.cfg FindVUK MakeMKV libaacs 密钥' },
      { id: 'engines', label: '播放器路径', keywords: 'mpv.exe VLC libvlc.dll 内核' },
    ] },
    ...(previewEnhancement ? [enhancement] : []),
    { id: 'subtitles', label: '视频字幕', icon: 'list', sections: [
      { id: 'appearance', label: '字幕外观', keywords: '字号 大小 背景 透明度 位置 预览 原片 外挂 PGS OCR' },
      { id: 'speech', label: '对白听译', keywords: 'AI 字幕 识别 语言 原文 双语 中文 翻译 人声检测 Silero VAD 整句显示 智能渐显 实验性' },
      { id: 'models', label: '听译模型', keywords: 'AI 字幕 下载 卸载 导入 Hugging Face HF-Mirror Whisper Tiny Base Small Medium Large Turbo Anime Qwen3 ASR' },
    ] },
    { id: 'audio', label: '音效均衡器', icon: 'volume', sections: [
      { id: 'equalizer', label: '均衡器 · VLC', keywords: 'EQ 频段 预设 增益' },
    ] },
  ] },
  { label: '资料与服务', pages: [
    { id: 'music', label: '音乐资料', icon: 'audio', sections: [
      { id: 'musicbrainz', label: 'MusicBrainz', keywords: 'CD 识别 Disc ID API' },
      { id: 'discogs', label: 'Discogs', keywords: '版本 发行 Token 令牌' },
      { id: 'netease', label: '网易云音乐', keywords: '账号 登录 服务地址 歌词' },
    ] },
    { id: 'video', label: '影像资料', icon: 'fullscreen', sections: [
      { id: 'tmdb', label: 'TMDB', keywords: '电影 剧集 读取令牌 API' },
      { id: 'bangumi', label: 'Bangumi', keywords: '番剧 动画 令牌 到期' },
    ] },
    { id: 'game', label: '游戏资料', icon: 'gamepad', sections: [
      { id: 'igdb', label: 'IGDB', keywords: 'Twitch Client ID Secret 游戏 封面 凭据 API MADB 实体版' },
      { id: 'gameImages', label: '分级图片', keywords: '默认显示分级图片 内容 18+ R18 鲲 Galgame 图库 截图 封面 隐藏 模糊 磨砂玻璃' },
    ] },
    { id: 'assistant', label: 'AI 助手与翻译', icon: 'chat', sections: [
      { id: 'assistant', label: 'AI 助手与翻译', keywords: '模型 翻译服务 API Key Base URL 光盘菜单 自动识别' },
    ] },
  ] },
  { label: '应用', pages: [
    { id: 'window', label: '窗口与托盘', icon: 'window', sections: [
      { id: 'window', label: '窗口与托盘', keywords: '最小化 关闭 退出 开屏 启动 默认 分区 标签 购入状态' },
    ] },
    { id: 'about', label: '更新与关于', icon: 'rotate', sections: [
      { id: 'app', label: '版本更新', keywords: '检查 下载 安装 忽略 更新通道 正式版 测试版 Beta' },
      { id: 'credits', label: '致谢', keywords: '第三方 项目 字体' },
    ] },
  ] },
] as const;

type Group = typeof settingsGroups[number];
export type SettingsPage = Group['pages'][number];
export type SectionId = SettingsPage['sections'][number]['id'];
export const settingsPages: readonly SettingsPage[] = settingsGroups.flatMap(group => [...group.pages] as SettingsPage[]);

export function findSettings(query: string) {
  const words = query.trim().toLowerCase().split(/\s+/);
  return settingsPages.flatMap(page => page.sections.filter(section => {
    const text = [page.label, section.label, section.keywords].join(' ').toLowerCase();
    return words.every(word => text.includes(word));
  }).map(section => ({ page, section })));
}
