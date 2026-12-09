"use client";

import Link from "next/link";
import { AtlasMark } from "../shared/brand/atlas-mark";
import { useEffect } from "react";
import { usePreferences } from "./preferences-provider";
import { PreferenceControls } from "./preference-controls";

export function PublicHome({ returnTo }: { returnTo: string }) {
  const { locale, messages, theme } = usePreferences();
  const landing = messages.landing;
  const signInQuery = new URLSearchParams({ return_to: returnTo, ui_locales: locale, ui_theme: theme });

  useEffect(() => {
    document.title = messages.metadataTitle;
  }, [messages.metadataTitle]);

  return (
    <div className="public-shell mx-auto flex min-h-screen w-[min(100%,1440px)] flex-col px-[clamp(22px,6.5vw,92px)] font-atlas text-ink max-[420px]:px-5">
      <a className="skip-link z-[5]" href="#public-main">{messages.skipToMainContent}</a>
      <header className="public-site-header flex h-auto min-h-[88px] flex-wrap items-center justify-between gap-5 border-b border-line py-4 max-[420px]:flex-col max-[420px]:items-start max-[420px]:gap-[13px] max-[420px]:py-[18px]">
        <Link className="public-wordmark flex min-w-0 items-center gap-[11px] text-ink no-underline rounded focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-accent focus-visible:outline-offset-[5px]" href="/">
          <AtlasMark className="h-[34px] w-[34px]" />
          <span className="public-brand text-[27px] font-bold tracking-[-.035em]">atlas<span className="text-accent">.</span></span>
          <span className="public-brand-label border-l border-line pl-[13px] text-[12px] font-semibold text-ink-muted max-[420px]:text-[11px]">{landing.productName}</span>
        </Link>
        <div className="max-[420px]:self-end"><PreferenceControls /></div>
      </header>

      <main id="public-main" className="public-home-layout grid w-full max-w-none min-h-0 m-0 grid-cols-[minmax(0,1.15fr)_minmax(280px,.72fr)] items-center gap-[clamp(38px,8vw,112px)] pt-[clamp(56px,8vw,106px)] pb-[clamp(54px,7vw,92px)] focus-visible:rounded-xl focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-accent focus-visible:outline-offset-1 max-[850px]:grid-cols-1 max-[850px]:gap-[34px] max-[850px]:py-[52px] max-[850px]:pb-[44px] max-[420px]:pt-[43px]" tabIndex={-1}>
        <section className="public-home-intro min-w-0 max-w-none m-0 p-0" aria-labelledby="public-home-title">
          <h1 id="public-home-title" className="m-0 max-w-[780px] font-atlas text-[clamp(42px,6.1vw,76px)] font-bold tracking-[-.04em] leading-[1.03] text-balance text-ink max-[850px]:max-w-[700px] max-[850px]:text-[clamp(40px,10vw,64px)] max-[420px]:text-[clamp(38px,11vw,48px)]">{messages.headline}</h1>
          <p className="public-home-summary mt-[22px] max-w-[620px] text-[clamp(16px,1.5vw,19px)] leading-[1.65] text-ink-muted">{messages.intro}</p>
          <h2 className="public-features-title mt-[clamp(35px,5vw,58px)] mb-[18px] text-[14px] font-[690] tracking-[.01em] text-ink max-[850px]:mt-[34px]">{landing.featuresLabel}</h2>
          <ul className="public-feature-list m-0 grid list-none gap-[18px] p-0 max-[850px]:gap-[15px]">
            <li className="grid grid-cols-[36px_minmax(0,1fr)] items-start gap-[13px]">
              <span className="public-feature-mark grid h-[34px] w-[34px] place-items-center rounded-[10px] border border-[color-mix(in_srgb,var(--accent)_25%,var(--line))] bg-accent-soft text-accent" aria-hidden="true"><svg className="h-[18px] w-[18px] fill-none stroke-current [stroke-width:1.7] [stroke-linecap:round] [stroke-linejoin:round]" viewBox="0 0 24 24"><path d="M4 18V6m0 12h16M7 15l4-4 3 2 5-7" /></svg></span>
              <div><h3 className="m-0 text-[14px] font-[680] leading-[1.45] text-ink">{landing.valueTitle}</h3><p className="mt-[3px] mb-0 max-w-[510px] text-[13px] leading-[1.55] text-ink-muted">{landing.valueDescription}</p></div>
            </li>
            <li className="grid grid-cols-[36px_minmax(0,1fr)] items-start gap-[13px]">
              <span className="public-feature-mark grid h-[34px] w-[34px] place-items-center rounded-[10px] border border-[color-mix(in_srgb,var(--accent)_25%,var(--line))] bg-accent-soft text-accent" aria-hidden="true"><svg className="h-[18px] w-[18px] fill-none stroke-current [stroke-width:1.7] [stroke-linecap:round] [stroke-linejoin:round]" viewBox="0 0 24 24"><path d="M5 4v14h15M8 14l3-4 3 2 4-6" /><circle cx="8" cy="7" r="1" /></svg></span>
              <div><h3 className="m-0 text-[14px] font-[680] leading-[1.45] text-ink">{landing.activityTitle}</h3><p className="mt-[3px] mb-0 max-w-[510px] text-[13px] leading-[1.55] text-ink-muted">{landing.activityDescription}</p></div>
            </li>
            <li className="grid grid-cols-[36px_minmax(0,1fr)] items-start gap-[13px]">
              <span className="public-feature-mark grid h-[34px] w-[34px] place-items-center rounded-[10px] border border-[color-mix(in_srgb,var(--accent)_25%,var(--line))] bg-accent-soft text-accent" aria-hidden="true"><svg className="h-[18px] w-[18px] fill-none stroke-current [stroke-width:1.7] [stroke-linecap:round] [stroke-linejoin:round]" viewBox="0 0 24 24"><path d="M12 3v4m0 10v4M3 12h4m10 0h4M5.6 5.6l2.8 2.8m7.2 7.2 2.8 2.8m0-12.8-2.8 2.8m-7.2 7.2-2.8 2.8" /><circle cx="12" cy="12" r="4" /></svg></span>
              <div><h3 className="m-0 text-[14px] font-[680] leading-[1.45] text-ink">{landing.scenarioTitle}</h3><p className="mt-[3px] mb-0 max-w-[510px] text-[13px] leading-[1.55] text-ink-muted">{landing.scenarioDescription}</p></div>
            </li>
          </ul>
        </section>

        <aside className="public-access-card min-w-0 max-w-[560px] rounded-2xl border border-line bg-surface p-[clamp(24px,3vw,38px)] max-[420px]:rounded-[14px] max-[420px]:p-[23px]" aria-labelledby="public-access-title">
          <h2 id="public-access-title" className="m-0 text-[clamp(23px,2.8vw,31px)] font-bold leading-[1.16] tracking-[-.035em] text-balance text-ink">{landing.accessTitle}</h2>
          <p className="public-access-description mt-3 mb-[23px] text-[14px] leading-[1.6] text-ink-muted">{landing.accessDescription}</p>
          <a className="public-sign-in button-link flex min-h-12 w-full justify-between rounded-[9px] px-[17px] text-[14px]" href={`/api/auth/login?${signInQuery.toString()}`}>
            {messages.app.signIn}
            <span className="text-xl leading-none motion-reduce:transition-none motion-reduce:hover:transform-none" aria-hidden="true">→</span>
          </a>
          <p className="public-demo-accounts mt-[18px] mb-0 border-t border-line pt-[15px] text-[12px] leading-[1.65] text-ink-muted [overflow-wrap:anywhere]">{messages.app.demoAccounts}</p>
        </aside>
      </main>

      <footer className="public-footer flex min-h-[66px] items-center justify-between gap-4 border-t border-line py-[18px] text-quiet max-[420px]:items-start max-[420px]:flex-col">
        <p className="m-0 max-w-[710px] leading-[1.5]">{landing.dataDisclosure}</p>
        <span className="shrink-0">{messages.environment}</span>
      </footer>
    </div>
  );
}
