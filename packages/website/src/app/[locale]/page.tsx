import HeroSection from "@/components/sections/HeroSection";
import ProductShowcase from "@/components/sections/ProductShowcase";
import ComparisonSection from "@/components/sections/ComparisonSection";
import {setRequestLocale} from 'next-intl/server';

export default async function Home({params}: {params: Promise<{locale: string}>}) {
  const {locale} = await params;
  setRequestLocale(locale);
  return (
    <div className="min-h-screen">
      <HeroSection />
      <ProductShowcase />
      <ComparisonSection />
    </div>
  );
}
