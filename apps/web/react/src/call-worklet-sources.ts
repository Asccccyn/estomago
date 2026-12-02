// AudioWorklet 源码：构建期内联成字符串，运行时经 Blob URL 加载进 AudioContext。
// 单独成文件是因为测试不走这里——它们直接在 Node 里导入 worklets/ 下的 .js 文件实例化处理器。
import uplink from './worklets/uplink-processor.js?raw';
import playback from './worklets/playback-processor.js?raw';

export interface WorkletSources {
  uplink: string;
  playback: string;
}

export const workletSources: WorkletSources = { uplink, playback };
