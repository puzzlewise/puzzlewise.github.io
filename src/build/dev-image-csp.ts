const PRODUCTION_IMG_SRC = "img-src 'self' https://*.unsplash.com";

export function relaxImageCspForDev(html: string): string {
    if (!html.includes(PRODUCTION_IMG_SRC)) {
        throw new Error(`index.html no longer contains "${PRODUCTION_IMG_SRC}"; update the dev CSP relaxation to match`);
    }
    return html.replace(PRODUCTION_IMG_SRC, "img-src 'self' https:");
}
