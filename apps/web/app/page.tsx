import { EarlyAccess } from "@/components/landing/early-access";
import { Features } from "@/components/landing/features";
import { LandingBackdrop } from "@/components/landing/backdrop";
import { Hero } from "@/components/landing/hero";
import { HowItWorks } from "@/components/landing/how-it-works";
import { QuestionMarquee } from "@/components/landing/marquee";
import { Security } from "@/components/landing/security";
import { SiteFooter } from "@/components/landing/site-footer";
import { SiteHeader } from "@/components/landing/site-header";
import { StructuredData } from "@/components/landing/structured-data";

export default function LandingPage() {
  return (
    <>
      <StructuredData />
      <SiteHeader />
      <main>
        <Hero />
        <div className="relative isolate">
          <LandingBackdrop />
          <QuestionMarquee />
          <HowItWorks />
          <Features />
          <Security />
          <EarlyAccess />
        </div>
      </main>
      <SiteFooter />
    </>
  );
}
