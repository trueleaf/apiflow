import handler from './esa.js';
// 在 Vercel 上复用官网入口的语言跳转
const proxy = (request: Request): Promise<Response> => handler.fetch(request);
export default proxy;
