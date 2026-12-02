// This function is serialized and runs in the active document's isolated world.
export function collectPageSignals() {
  const generators = Array.from(document.querySelectorAll('meta[name="generator" i]'), node => node.content);
  const assets = Array.from(document.querySelectorAll('script[src], link[rel="stylesheet"][href]'),
    node => node.src || node.href).slice(0, 300);
  return {
    generators: generators.slice(0, 10),
    assets,
    markers: {
      next: Boolean(document.querySelector('script#__NEXT_DATA__, script[src*="/_next/static/"]')),
      nuxt: Boolean(document.querySelector('script#__NUXT_DATA__, script[src*="/_nuxt/"]')),
      angular: document.querySelector('[ng-version]')?.getAttribute('ng-version'),
      astro: Boolean(document.querySelector('astro-island, meta[name="generator" i][content^="Astro" i]')),
      webflow: document.documentElement.hasAttribute('data-wf-site'),
      shopify: Boolean(document.querySelector('link[href*="cdn.shopify.com"], script[src*="cdn.shopify.com"]'))
    }
  };
}

// Read only fixed, public runtime markers and return strings or booleans.
export function collectRuntimeSignals() {
  const version = value => typeof value === 'string' && /^\d[\w.+-]{0,30}$/.test(value) ? value : '';
  const roots = Array.from(document.querySelectorAll('#root, #app, #__next, #__nuxt, [data-reactroot], [data-v-app]')).slice(0, 12);
  const reactRoot = roots.some(node => node.hasAttribute('data-reactroot') ||
    Object.keys(node).some(key => key.startsWith('__reactContainer$')));
  const vueRoot = roots.some(node => node.hasAttribute('data-v-app') || Boolean(node.__vue_app__ || node.__vue__));
  return {
    jquery: version(window.jQuery?.fn?.jquery),
    vue: version(window.Vue?.version) || vueRoot,
    react: version(window.React?.version) || reactRoot,
    drupal: typeof window.drupalSettings === 'object' && window.drupalSettings !== null,
    gtm: typeof window.google_tag_manager === 'object' && window.google_tag_manager !== null
  };
}

const catalog = new Map(Object.entries({
  WordPress: 'CMS', Drupal: 'CMS', Joomla: 'CMS', Wix: 'Site oluşturucu', Webflow: 'Site oluşturucu',
  Squarespace: 'Site oluşturucu', Shopify: 'E-ticaret', WooCommerce: 'E-ticaret',
  'Next.js': 'Web çatısı', Nuxt: 'Web çatısı', Angular: 'Web çatısı', Astro: 'Web çatısı',
  Gatsby: 'Web çatısı', 'SvelteKit': 'Web çatısı',
  React: 'JavaScript', 'Vue.js': 'JavaScript', jQuery: 'JavaScript', Alpine: 'JavaScript',
  'Google Analytics': 'Analiz', 'Google Tag Manager': 'Etiket yöneticisi', Matomo: 'Analiz',
  Plausible: 'Analiz', Hotjar: 'Analiz', 'Meta Pixel': 'Pazarlama',
  nginx: 'Web sunucusu', Apache: 'Web sunucusu', 'Microsoft IIS': 'Web sunucusu', Caddy: 'Web sunucusu',
  Cloudflare: 'CDN', Fastly: 'CDN', CloudFront: 'CDN', Vercel: 'Barındırma', Netlify: 'Barındırma',
  Express: 'Web çatısı', 'ASP.NET': 'Web çatısı', PHP: 'Dil'
}));

const versionPattern = /^(\d[0-9a-z.+-]{0,30})$/i;
function finding(name, value = '') {
  return { name, version: versionPattern.test(value) ? value : '', category: catalog.get(name) };
}

export function identifyHeaders(headers = []) {
  const values = new Map(headers.map(({ name, value }) => [name.toLowerCase(), value ?? '']));
  const server = values.get('server') ?? '';
  const poweredBy = values.get('x-powered-by') ?? '';
  const findings = [];
  for (const [name, pattern, value] of [
    ['nginx', /\bnginx(?:\/([\w.+-]+))?/i, server],
    ['Apache', /\bApache(?:\/([\w.+-]+))?/i, server],
    ['Microsoft IIS', /\bMicrosoft-IIS(?:\/([\w.+-]+))?/i, server],
    ['Caddy', /\bCaddy(?:\/([\w.+-]+))?/i, server],
    ['PHP', /\bPHP(?:\/([\w.+-]+))?/i, poweredBy],
    ['Express', /^Express\b/i, poweredBy], ['ASP.NET', /^ASP\.NET\b/i, poweredBy],
    ['Next.js', /^Next\.js\b/i, poweredBy]
  ]) {
    const match = pattern.exec(value);
    if (match) findings.push(finding(name, match[1]));
  }
  if (values.has('cf-ray') || /\bcloudflare\b/i.test(server)) findings.push(finding('Cloudflare'));
  if (values.has('x-vercel-id') || /\bvercel\b/i.test(server)) findings.push(finding('Vercel'));
  if (values.has('x-nf-request-id') || /\bnetlify\b/i.test(server)) findings.push(finding('Netlify'));
  if (values.has('x-amz-cf-id')) findings.push(finding('CloudFront'));
  if (values.has('fastly-debug-digest') || values.has('fastly-io-info')) findings.push(finding('Fastly'));
  return findings;
}

export function identifyTechnologies({ generators = [], assets = [], markers = {} } = {}, runtime = {}, headers = []) {
  const found = new Map(headers.map(item => [item.name, item]));
  function add(name, version) {
    const result = finding(name, version);
    if (!found.has(name) || result.version) found.set(name, result);
  }

  for (const generator of generators) {
    const match = /^(WordPress|Drupal|Joomla!?|Wix(?:\.com)?|Webflow|Squarespace|Astro|Gatsby)\b\s*([\w.+-]+)?/i.exec(generator.trim());
    if (!match) continue;
    const normalized = match[1].replace(/!|\.com$/gi, '').toLowerCase();
    const name = [...catalog.keys()].find(key => key.toLowerCase() === normalized);
    if (name) add(name, match[2]);
  }

  for (const asset of assets) {
    let url;
    try { url = new URL(asset); } catch { continue; }
    const { hostname, pathname, searchParams } = url;
    const from = domain => hostname === domain || hostname.endsWith(`.${domain}`);
    if (/\/(wp-content|wp-includes)\//i.test(pathname)) add('WordPress');
    if (/\/wp-content\/plugins\/woocommerce\//i.test(pathname)) add('WooCommerce');
    if (/\/_next\/static\//.test(pathname)) add('Next.js');
    if (/\/_nuxt\//.test(pathname)) add('Nuxt');
    if (/\/_app\/immutable\//.test(pathname)) add('SvelteKit');
    if (from('wixstatic.com') || from('wixsite.com')) add('Wix');
    if (from('sqspcdn.com') || from('squarespace-cdn.com')) add('Squarespace');
    if (from('googletagmanager.com') && pathname === '/gtm.js') add('Google Tag Manager');
    if (from('google-analytics.com') || (from('googletagmanager.com') && pathname === '/gtag/js' &&
        /^G-/i.test(searchParams.get('id') ?? ''))) add('Google Analytics');
    if (/\/matomo\.js$/i.test(pathname)) add('Matomo');
    if (from('plausible.io') && pathname.startsWith('/js/')) add('Plausible');
    if (from('hotjar.com')) add('Hotjar');
    if (hostname === 'connect.facebook.net' && /\/fbevents\.js$/i.test(pathname)) add('Meta Pixel');
    const jquery = /\/jquery(?:-(\d+\.\d+(?:\.\d+)?))?(?:\.min)?\.js$/i.exec(pathname);
    if (jquery) add('jQuery', jquery[1]);
    if (/\/alpinejs(?:@|\/)/i.test(pathname)) add('Alpine');
  }

  for (const [name, signal] of Object.entries({
    'Next.js': markers.next, Nuxt: markers.nuxt, Angular: markers.angular,
    Astro: markers.astro, Webflow: markers.webflow, Shopify: markers.shopify,
    jQuery: runtime.jquery, 'Vue.js': runtime.vue, React: runtime.react,
    Drupal: runtime.drupal, 'Google Tag Manager': runtime.gtm
  })) {
    if (signal || (name === 'Angular' && signal === '')) add(name, typeof signal === 'string' ? signal : '');
  }
  return [...found.values()].sort((a, b) => a.category.localeCompare(b.category, 'tr') || a.name.localeCompare(b.name, 'tr'));
}
