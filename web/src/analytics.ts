// Google Analytics for the Phoenix instance at phoenix.nextlab.bot only: Next Lab's own property ("ASU Next Lab",
// Google tag GTM-58JXCX2N), shared with nextlab.asu.edu and the other nextlab.bot sites. Other cities, local copies
// and other hosts never load it. No user data is sent; Enhanced measurement in the property counts page views.
const w = window as unknown as { dataLayer: unknown[] };
if (/(^|\.)nextlab\.bot$/.test(location.hostname)) {
  w.dataLayer = w.dataLayer || [];
  // eslint-disable-next-line prefer-rest-params
  (function gtag(..._: unknown[]) { w.dataLayer.push(arguments); })('js', new Date());
  const s = document.createElement('script');
  s.async = true;
  s.src = 'https://www.googletagmanager.com/gtm.js?id=GTM-58JXCX2N';
  document.head.appendChild(s);
}
export {};
