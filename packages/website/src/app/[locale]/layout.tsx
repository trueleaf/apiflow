import type { Metadata } from 'next';
import {Geist, Geist_Mono} from 'next/font/google';
import {hasLocale, NextIntlClientProvider} from 'next-intl';
import {getMessages, getTranslations, setRequestLocale} from 'next-intl/server';
import {notFound} from 'next/navigation';
import Script from 'next/script';
import {locales} from '@/i18n';
import '../globals.css';
import Header from "@/components/layout/Header";
import StructuredData from "@/components/seo/StructuredData";
import { ClientWelcome } from '@/components/ClientWelcome';

const geistSans = Geist({variable: '--font-geist-sans', subsets: ['latin']});
const geistMono = Geist_Mono({variable: '--font-geist-mono', subsets: ['latin']});
export const dynamicParams = false;
export const generateStaticParams = () => locales.map(locale => ({locale}));

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'Metadata' });
  const baseUrl = 'https://apiflow.cn';
 
  return {
    metadataBase: new URL(baseUrl),
    title: t('title'),
    description: t('description'),
    keywords: ['API', 'Postman', 'Apifox', 'API测试', 'API文档', 'Mock', '开源'],
    icons: {
      icon: [
        {url: '/favicon.ico', sizes: '48x48'},
        {url: '/favicon-16x16.png', sizes: '16x16', type: 'image/png'},
        {url: '/favicon-32x32.png', sizes: '32x32', type: 'image/png'},
        {url: '/icon-192.png', sizes: '192x192', type: 'image/png'},
        {url: '/icon-512.png', sizes: '512x512', type: 'image/png'},
      ],
      apple: '/apple-touch-icon.png',
      shortcut: '/favicon.ico',
    },
    manifest: '/manifest.json',
    openGraph: {
      title: t('title'),
      description: t('description'),
      url: `${baseUrl}/${locale}`,
      siteName: 'Apiflow',
      locale: locale,
      type: 'website',
      images: [{url: '/og-image.png', width: 1200, height: 630, alt: 'Apiflow'}],
    },
    twitter: {
      card: 'summary_large_image',
      title: t('title'),
      description: t('description'),
      images: ['/og-image.png'],
    },
    alternates: {
      canonical: `${baseUrl}/${locale}`,
      languages: {
        'en': `${baseUrl}/en`,
        'zh': `${baseUrl}/zh`,
      },
    },
  } satisfies Metadata;
}

export default async function LocaleLayout({
  children,
  params
}: {
  children: React.ReactNode;
  params: Promise<{locale: string}>;
}) {
  const {locale} = await params;
  if (!hasLocale(locales, locale)) {
    notFound();
  }
  setRequestLocale(locale);
  const messages = await getMessages();

  return (
    <html lang={locale}>
      <body className={`${geistSans.variable} ${geistMono.variable} antialiased`}>
        <Script src="https://www.googletagmanager.com/gtag/js?id=G-7GB2601HMR" strategy="afterInteractive" />
        <Script
          id="google-analytics"
          strategy="afterInteractive"
          dangerouslySetInnerHTML={{
            __html: `
              window.dataLayer = window.dataLayer || [];
              function gtag(){dataLayer.push(arguments);}
              gtag('js', new Date());
              gtag('config', 'G-7GB2601HMR');
            `,
          }}
        />
        <NextIntlClientProvider messages={messages}>
          <ClientWelcome />
          <StructuredData />
          <Header />
          <main className="min-h-screen">
            {children}
          </main>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
