# Apiflow Marketing Website

## ESA Pages 部署

官网通过 Next.js 静态导出生成 `out/`，包含中英文页面、GIF、JS/CSS、robots.txt 和 sitemap.xml。Pages 项目根目录为 `packages/website`，配置见 `esa.jsonc`。在线应用和数据库不属于此项目。

```powershell
npm ci
npm run build
npm run type-check
npm run lint
npm run esa:dev
```

本地预览需要 Node.js 22.12 或以上，使用构建产物模拟 ESA Pages 的静态文件和无扩展名 HTML 路由，避免 Windows 上 ESA CLI 开发运行时的静态资源限制。`deploy/esa.ts` 仅处理未带语言前缀的页面跳转和缺失资源；已有静态资源由 Pages 直接返回。语言选择优先使用 `NEXT_LOCALE` Cookie，其次使用浏览器的 `Accept-Language`，默认中文。

Pages 项目为 `apiflow-website`，绑定 `apiflow.cn` 和 `www.apiflow.cn`，国内访问通过 ESA Pages，境外访问通过 Vercel 同名项目。`app.apiflow.cn` 继续使用原部署。本站使用 ESA 免费套餐和函数免费模式，免费模式超出函数请求额度会拒绝请求，免费套餐不提供 SLA。当前站点套餐有效期至北京时间 2027-10-13 00:00，未开启自动续费。

完成 ESA CLI 登录并确认账号与 `apiflow.cn` 站点所属账号一致后，可运行 `npm run esa:deploy` 构建并发布。本机迁移前保存的 ESA CLI 登录属于另一个账号，本次上线通过临时阿里云 MCP 完成，没有覆盖已有登录。后续手动发布前需要先在 CLI 中切换到正确账号。新部署先通过临时预览地址验证中英文页面和资源，再发布到生产环境。

Git 导入时设置安装命令 `npm ci`、构建命令 `npm run build`、静态资源目录 `out`。Docker 备用部署继续监听端口 3000，由 Nginx 提供静态站点。不要把旧 DCDN 域名用作 Pages 的分发入口，否则仍可能产生 DCDN 费用。

## 国内与境外分流

域名继续使用阿里云免费 DNS，权威服务器为 `dns11.hichina.com` 和 `dns12.hichina.com`，未迁移域名注册或 DNS 服务。当前配置如下，TTL 均为 600 秒：

| 主机记录 | 解析线路 | 类型 | 记录值 |
| --- | --- | --- | --- |
| `@` | 默认 | CNAME | `apiflow.cn.a1.initaa.com` |
| `www` | 默认 | CNAME | `www.apiflow.cn.a1.initaa.com` |
| `@` | 境外 | A | `216.198.79.1` |
| `www` | 境外 | CNAME | `9e6e5c72ce0f1c22.vercel-dns-017.com` |

默认线路作为国内及未匹配地区的入口；境外线路覆盖默认记录。以上 Vercel 地址来自该项目实际返回的推荐值，后续若控制台提示调整，应重新查询该域名的推荐配置。地理分流依据 DNS 解析器位置及 ECS 信息，使用境外 DNS 或 VPN 的国内用户可能进入 Vercel，不能视为严格按浏览器 IP 分流。[阿里云智能解析说明](https://help.aliyun.com/zh/dns/pubz-intelligent-analysis)

Vercel 项目位于 `wildsells-projects`，使用 Hobby 免费版；仅适用于个人非商业项目。当前每月包含 100 GB CDN 流量、100 万次 CDN 请求等额度，团队内其他项目共享额度，超额通常暂停服务，不会自动升级为付费套餐。[Hobby 额度](https://vercel.com/docs/plans/hobby)

两边使用独立的免费证书。ESA 的 DNS 验证托管记录如下，需保留供自动续期使用：

| 主机记录 | 类型 | 记录值 |
| --- | --- | --- |
| `_acme-challenge` | CNAME | `apiflow.cn.183193344162012.dcv.aliyun-esa.com` |
| `_acme-challenge.www` | CNAME | `www.apiflow.cn.183193344162012.dcv.aliyun-esa.com` |

Vercel 使用 HTTP 验证自动续期。`deploy/esa.ts` 将 `/.well-known/acme-challenge/` 下的合法验证请求交给 ESA 回源流程，站点规则 `vercel-acme` 再将其定向到 Vercel，保留请求域名并禁止缓存。该规则引用 ESA 站点内的 `vercel-origin.apiflow.cn` 记录，源站为上述 Vercel CNAME；该辅助记录不需要添加到公网 DNS。普通页面和 GIF 仍由 ESA Pages 的静态资源直接返回，不经 Vercel 回源。不要删除此规则或将验证路径改成页面跳转。[Vercel 证书续期](https://vercel.com/docs/domains/working-with-ssl)

`vercel.json` 将四个无语言前缀的入口交给 `deploy/vercel.ts`，复用 ESA 的语言选择逻辑。构建并部署两边时，应发布同一次构建生成的 `out/`，避免域名分流后资源版本不同；Vercel 可能为运行时脚本附加自身工具条代码。

本次使用 Vercel CLI `63.1.2`，旧版 `54.21.0` 会忽略 `proxy.entrypoint`。本机已关联正确 Vercel 项目；ESA CLI 仍须先切换到站点所属账号。确认登录账号后，可在 `packages/website` 中执行：

```powershell
npx --yes vercel@63.1.2 pull --yes --environment=production --scope wildsells-projects
$websitePath = $env:Path
Remove-Item Env:Path
$env:PATH = $websitePath
npx --yes vercel@63.1.2 build --prod --scope wildsells-projects
npm run type-check
npm run lint
npx --no-install esa-cli deploy ./deploy/esa.ts --assets ./out --name apiflow-website --environment production --no-preview
npx --yes vercel@63.1.2 deploy --prebuilt --prod --scope wildsells-projects
```

Windows 的 PATH 大小写调整仅影响当前终端，用于避免本地构建时的 `spawn cmd.exe ENOENT`。ESA CLI 的直接发布命令复用已构建的 `out/`；双平台发布时不要再运行会重新构建的 `npm run esa:deploy`。本地 `.vercel/` 和 `.env*` 不应提交，临时阿里云 MCP 继续保持默认禁用，仅在明确授权的操作中启动。

A modern, professional marketing website for Apiflow - an API documentation and testing tool that serves as a powerful alternative to Postman and Apifox.

## 🚀 Features

- **Modern Design**: Clean, developer-focused aesthetic with professional appearance
- **Responsive**: Mobile-first design that works perfectly on all devices
- **Performance Optimized**: Fast loading times with Next.js optimization
- **SEO Ready**: Comprehensive SEO optimization with meta tags and structured data
- **Accessibility**: Built with accessibility best practices in mind

## 🛠️ Tech Stack

- **Framework**: Next.js 15.5.2 with App Router
- **Styling**: Tailwind CSS 4.0
- **Language**: TypeScript
- **Icons**: Lucide React
- **Fonts**: Geist Sans & Geist Mono

## 📱 Sections

- **Hero Section**: Compelling value proposition and main CTA
- **Features Comparison**: Detailed comparison with Postman and Apifox
- **Product Showcase**: Interactive demo and feature highlights
- **Pricing**: Transparent pricing plans with feature breakdown
- **About**: Company story, values, and team information
- **Contact**: Multiple contact methods and FAQ section

## 🚀 Getting Started

1. **Install dependencies**:
   ```bash
   npm install
   ```

2. **Run the development server**:
   ```bash
   npm run dev
   ```

3. **Open your browser**:
   Navigate to [http://localhost:3000](http://localhost:3000) to see the website.

## 📁 Project Structure

```
src/
├── app/                    # Next.js App Router
│   ├── globals.css        # Global styles
│   ├── [locale]/          # Chinese and English routes
│   │   ├── layout.tsx     # Root layout with SEO
│   │   ├── page.tsx       # Home page
│   │   └── loading.tsx    # Loading component
│   ├── sitemap.ts         # SEO sitemap
│   └── robots.ts          # SEO robots.txt
├── components/
│   ├── layout/            # Layout components
│   │   ├── Header.tsx     # Navigation header
│   │   └── Footer.tsx     # Site footer
│   ├── sections/          # Page sections
│   │   ├── HeroSection.tsx
│   │   ├── ComparisonSection.tsx
│   │   ├── ProductShowcase.tsx
│   │   ├── PricingSection.tsx
│   │   ├── AboutSection.tsx
│   │   └── ContactSection.tsx
│   └── seo/               # SEO components
│       └── StructuredData.tsx
```

## 🎨 Customization

### Colors
The website uses a blue and purple color scheme. Main colors:
- Primary Blue: `#2563eb` (blue-600)
- Secondary Purple: `#7c3aed` (purple-600)
- Gray scale for text and backgrounds

### Content
All content is easily customizable by editing the respective component files. Key areas to update:
- Company information in `AboutSection.tsx`
- Pricing plans in `PricingSection.tsx`
- Feature comparisons in `ComparisonSection.tsx`
- Contact details in `ContactSection.tsx`

### SEO
Update SEO information in:
- `src/app/[locale]/layout.tsx` - Meta tags and Open Graph
- `src/components/seo/StructuredData.tsx` - Structured data
- `src/app/sitemap.ts` - Sitemap configuration

## 📱 Mobile Responsiveness

The website is built with mobile-first design principles:
- Responsive navigation with mobile menu
- Optimized touch targets for mobile devices
- Flexible grid layouts that adapt to screen size
- Readable typography across all devices

## 🔧 Build & Deploy

1. **Build for production**:
   ```bash
   npm run build
   ```

2. **Preview the static production build locally**:
   ```bash
   npm start
   ```

3. **Deploy**: Publish to ESA Pages using the instructions above, or serve `out/` on another static hosting service.

## 📊 Performance

- Optimized images and fonts
- Minimal JavaScript bundle
- Efficient CSS with Tailwind
- Fast page loads with Next.js optimization
- SEO-friendly structure

## 🤝 Contributing

1. Fork the repository
2. Create a feature branch
3. Make your changes
4. Test responsiveness across devices
5. Submit a pull request

## 📄 License

This project is licensed under the MIT License.
