/**
 * Avatars come from an untrusted comment service. Only use HTTPS music CDN
 * routes. Rebuild identifier-based requests without forwarding arbitrary
 * parameters, credentials or referrers from the comment service.
 */
export function avatarUri(value?: string): string | undefined {
  if (!value || value.length > 1024 || /[\s\\]/.test(value)) return;
  const match = /^(https?):\/\/([a-z0-9.-]+)(\/[^?#]*)(?:\?([^#]*))?/i.exec(value);
  if (!match) return;
  const [, scheme, origin, path, query] = match;
  const host = origin.toLowerCase();
  if (!/^\/[a-z\d._~/%=-]+$/i.test(path) || /%(?![a-f\d]{2})|%(?:2e|2f|5c)|\/\.{1,2}(?:\/|$)/i.test(path)) return;
  const secure = 'https://' + host + path;

  // QQ Music's /g is a lookup endpoint: dropping k or the optional kti
  // returns a generic image or HTTP 400. Size is fixed, t is a cache buster.
  if ((host === 'thirdqq.qlogo.cn' || host === 'y.qlogo.cn') && path === '/g') {
    // Android's query decoder can throw on malformed percent escapes.
    let params: URLSearchParams;
    try { params = new URLSearchParams(query ?? ''); } catch { return; }
    const key = params.get('k');
    const kti = params.get('kti');
    if (params.get('b') !== 'sdk' || !key || !/^[a-z\d_-]{8,128}$/i.test(key)) return;
    if (kti !== null && !/^[a-z\d_-]{1,64}$/i.test(kti)) return;
    return secure + '?b=sdk&k=' + key + (kti ? '&kti=' + kti : '') + '&s=140';
  }
  if (/^pic\d{1,2}\.y\.qq\.com$/.test(host) &&
      /^\/(?:qqmusic|freeme)(?:lite)?\/avatar\/[\w-]+(?:\/\d{1,4})?$/.test(path)) return secure;
  if ((host === 'wx.qlogo.cn' || host === 'thirdwx.qlogo.cn') &&
      /^\/(?:mmhead|mmopen)\/(?:vi_\d+\/)?[\w-]+\/\d{1,3}$/.test(path)) return secure;
  // The same photo paths are served by y.qq.com with a complete TLS chain.
  if ((host === 'y.gtimg.cn' || host === 'y.qq.com') &&
      /^\/music\/photo_new\/[\w-]+\.(?:jpe?g|png|webp)$/i.test(path)) return 'https://y.qq.com' + path;
  if (host === 'y.qq.com' && /^\/music\/common\/upload\/t_user_default\/\d+\.png$/.test(path)) return secure;
  if (/^music-file\d{1,2}\.y\.qq\.com$/.test(host) &&
      /^\/ocs\/[\w-]+\/[\w-]+\.(?:jpe?g|png|gif|webp)$/i.test(path)) return secure + '?imageView2/4/w/140/h/140';

  const netease = /^p\d+\.music\.126\.net$/.test(host);
  if (scheme.toLowerCase() === 'http') {
    return netease && /\.(?:jpe?g|png|webp)$/i.test(path) ? secure + '?param=128y128' : undefined;
  }
  return netease || /^(?:(?:y|thirdqq)\.qlogo\.cn|qpic\.y\.qq\.com|imge?\d*\.kugou\.com|img\d*\.kuwo\.cn)$/.test(host)
    ? secure : undefined;
}
