const unprefixedPages = new Set(['/', '/deployment-guide', '/product-showcase', '/usage-docs']);
// 根据已保存的语言与浏览器首选语言选择官网语言
const resolveLocale = (request: Request): 'zh' | 'en' => {
  const savedLocale = request.headers.get('cookie')?.match(/(?:^|;\s*)NEXT_LOCALE=(zh|en)(?:;|$)/)?.[1];
  if (savedLocale === 'zh' || savedLocale === 'en') {
    return savedLocale;
  }
  const languages = (request.headers.get('accept-language') ?? '')
    .split(',')
    .map((value, index) => {
      const [language, ...parameters] = value.trim().toLowerCase().split(';');
      const qualityValue = parameters.find(parameter => parameter.trim().startsWith('q='));
      const quality = qualityValue ? Number(qualityValue.trim().slice(2)) : 1;
      return {language, quality, index};
    })
    .filter(value => Number.isFinite(value.quality) && value.quality > 0 && value.quality <= 1)
    .sort((left, right) => right.quality - left.quality || left.index - right.index);
  for (const {language} of languages) {
    if (language === 'zh' || language.startsWith('zh-')) {
      return 'zh';
    }
    if (language === 'en' || language.startsWith('en-')) {
      return 'en';
    }
  }
  return 'zh';
};
// 为未带语言前缀的页面返回跳转并为缺失资源返回真实错误状态
const fetch = async (request: Request): Promise<Response> => {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(null, {status: 405, headers: {Allow: 'GET, HEAD'}});
  }
  const url = new URL(request.url);
  if (/^\/\.well-known\/acme-challenge\/[A-Za-z0-9_-]+$/.test(url.pathname)) {
    const options = {method: request.method, redirect: 'manual' as const, cdnProxy: true};
    const upstream = await globalThis.fetch(request.url, options);
    return new Response(upstream.body, {
      status: upstream.status,
      headers: {'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store'},
    });
  }
  const pathname = url.pathname.replace(/\/$/, '') || '/';
  if (!unprefixedPages.has(pathname)) {
    return new Response(request.method === 'HEAD' ? null : 'Not Found', {status: 404});
  }
  const locale = resolveLocale(request);
  return new Response(null, {
    status: 307,
    headers: {
      Location: `/${locale}${pathname === '/' ? '' : pathname}${url.search}`,
      'Cache-Control': 'private, no-store',
      Vary: 'Accept-Language, Cookie',
    },
  });
};
const handler = {fetch};
export default handler;
