export function cosmeticCss(host) {
  const selectors = [
    'ins.adsbygoogle', '[id^="google_ads_iframe_"]', '[id^="div-gpt-ad-"]',
    'iframe[src*=".doubleclick.net/"]', 'iframe[src*=".googlesyndication.com/"]'
  ];
  const isSite = domain => host === domain || host.endsWith(`.${domain}`);
  if (isSite('youtube.com')) selectors.push(
    'ytd-ad-slot-renderer', 'ytd-promoted-sparkles-web-renderer', 'ytd-in-feed-ad-layout-renderer',
    'ytd-display-ad-renderer', '#player-ads', 'ytm-promoted-sparkles-web-renderer', 'ytm-ad-slot-renderer'
  );
  if (isSite('reddit.com')) selectors.push('shreddit-ad-post', 'shreddit-post[is-promoted="true"]');
  if (isSite('x.com') || isSite('twitter.com')) selectors.push(
    '[data-testid="cellInnerDiv"]:has([data-testid="promotedIndicator"])'
  );
  return `${selectors.join(',\n')} { display: none !important; }`;
}
