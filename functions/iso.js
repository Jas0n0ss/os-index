/**
 * Cloudflare Pages Function for /iso (iso.html).
 *
 * The product page is rendered in the browser from ?id=…, so link previews
 * (chat apps, social sites) would all show the generic card. This rewrites the
 * <title>, description and Open Graph tags of the static page for the product
 * in ?id=, using data/iso.json from the same deployment. Everything else is
 * served exactly as the static file.
 */

const escapeAttr = (value) => String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

export async function onRequestGet(context) {
    const response = await context.next();
    const url = new URL(context.request.url);
    const SITE = url.origin; // whatever domain this deployment is served on
    const id = url.searchParams.get('id');
    if (!id || !(response.headers.get('content-type') ?? '').includes('text/html')) return response;

    let product;
    try {
        const data = await context.env.ASSETS.fetch(new URL('/data/iso.json', url)).then((res) => res.json());
        product = data.products.find((entry) => entry.id === id);
    } catch {
        return response;
    }
    if (!product) return response;

    const latest = product.versions?.[0];
    const html = await response.clone().text();
    const siteName = html.match(/<meta name="site-name" content="([^"]+)"/)?.[1] ?? url.host;
    const title = `${product.name} ${(['playbook', 'tool'].includes(product.kind)) ? 'download' : 'ISO download'} — ${siteName}`;
    const description = `${product.name}${latest ? ` ${latest.label}` : ''} and the two releases before it: ${product.summary}`;
    const image = `${SITE}/img/og/${encodeURIComponent(product.id)}.png`;
    const canonical = `${SITE}/iso?id=${encodeURIComponent(product.id)}`;

    const setContent = (value) => ({ element(el) { el.setAttribute('content', value); } });
    return new HTMLRewriter()
        .on('title', { element(el) { el.setInnerContent(title); } })
        .on('meta[name="description"]', setContent(description))
        .on('meta[property="og:title"]', setContent(title))
        .on('meta[property="og:description"]', setContent(description))
        .on('meta[property="og:image"]', setContent(image))
        .on('head', { element(el) { el.append(`<link rel="canonical" href="${escapeAttr(canonical)}">`, { html: true }); } })
        .transform(response);
}
